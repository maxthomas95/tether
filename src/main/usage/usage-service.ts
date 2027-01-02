import * as fs from 'node:fs';
import path from 'node:path';
import { createLogger } from '../logger';
import { transcriptPath, scanAllTranscripts, readTranscriptCwd } from '../claude/transcripts';
import { readSubagentUsage, type SubagentUsageCursors } from '../claude/subagent-usage';
import { scanAllCodexTranscripts } from '../codex/transcripts';
import {
  antigravityTranscriptFilePath,
  parseAntigravityJsonl,
  parseAntigravityUsageText,
  readAntigravitySubagentUsage,
  scanAllAntigravityTranscripts,
  type AntigravitySubagentCursors,
  type DiscoveredAntigravityTranscript,
} from '../antigravity/usage-reader';
import { parseJsonlFile, parseClaudeUsageText, type ClaudeMessageCheckpoint, type ParsedMessage } from './jsonl-parser';
import { parseCodexJsonl, parseCodexUsageText, type CodexTokenUsageCounters, type CodexRequestUsageCheckpoint } from './codex-jsonl-parser';
import { grokUsagePath, readGrokSessionUsage, scanGrokUsageSessions } from '../grok/usage-reader';
import { readCrushSessions } from '../opencode/usage-reader';
import { readNativeOpenCodeUsage } from '../opencode/native-usage-reader';
import { NativeOpenCodeUsageSource, openCodeUsageContext, type OpenCodeUsageContext } from '../opencode/native-usage-source';
import { getDb, scheduleSaveUsageCache, type PersistedSessionUsage } from '../db/database';
import { aggregateByEnvironment } from './env-aggregator';
import { aggregateByCliTool } from './cli-tool-aggregator';
import { calculateMessageCost, getModelPricingBasis, getModelPricingSource } from './model-pricing';
import { getPricesCheckedAt, getPricingHealth } from './pricing-fetcher';
import { mergeUsagePricingBasis } from '../../shared/types';
import type {
  SessionUsage,
  UsageModelBreakdown,
  UsageInfo,
  DailyUsage,
  DailyCliToolUsage,
  SessionDailyUsage,
  CliToolId,
} from '../../shared/types';

import type { RemoteUsageCli, RemoteUsageReply, RemoteUsageSource, RemoteUsageSubagentChunk, RemoteUsageSubagentCursor } from './remote-protocol';

const log = createLogger('usage');

const WATCH_DEBOUNCE_MS = 300;
const WATCH_POLL_INTERVAL_MS = 2_000;
const RESCAN_INTERVAL_MS = 5 * 60 * 1_000;
/** A session's own transcript can stay unchanged for minutes while its subagents work. */
const SUBAGENT_POLL_MS = 15_000;
const USAGE_SCHEMA_VERSION = 2;
const CODEX_USAGE_SCHEMA_VERSION = 3;
/** 3: each message is counted once instead of once per transcript line. */
const CLAUDE_USAGE_SCHEMA_VERSION = 3;

function usageSchemaVersion(cliTool: string | undefined): number {
  if (cliTool === 'codex') return CODEX_USAGE_SCHEMA_VERSION;
  // Summaries saved before other tools were supported have no tool: they are Claude's.
  if (!cliTool || cliTool === 'claude') return CLAUDE_USAGE_SCHEMA_VERSION;
  return USAGE_SCHEMA_VERSION;
}

interface TrackedSession {
  remote?: RemoteUsageSource;
  remoteNeedsReparse?: boolean;
  /** A read from the start of the remote transcript has been requested. */
  remoteRereading?: boolean;
  sessionId: string;
  cliTool: CliToolId;
  workingDir: string;
  filePath: string;
  watching: boolean;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  usage: SessionUsage;
  /**
   * Codex only: model id active at the end of the last parse. Codex publishes
   * the model in `turn_context` lines that precede each `token_count`, so an
   * appended chunk that begins with token_count needs the prior model to
   * cost-attribute correctly.
   */
  lastSeenModel?: string | null;
  codexTokenUsage?: CodexTokenUsageCounters | null;
  codexRequestUsage?: CodexRequestUsageCheckpoint | null;
  claudeLastMessage?: ClaudeMessageCheckpoint | null;
  claudeSubagents?: SubagentUsageCursors;
  antigravityLastResponseKey?: string | null;
  antigravitySubagents?: AntigravitySubagentCursors;
  /** Grok only: the GROK_HOME this session was launched with, when not the default. */
  grokHome?: string;
  remoteSubagents?: Record<string, {
    offset: number;
    identity: string;
    lastMessage?: ClaudeMessageCheckpoint | null;
    lastResponseKey?: string | null;
  }>;
}

interface NativeUsageCandidate {
  snapshot: SessionUsage;
  dbPath: string;
}

function normalizeNativePath(value: string): string {
  return process.platform === 'win32' ? path.normalize(value).toLowerCase() : path.normalize(value);
}

function emptySessionUsage(sessionId: string, cliTool: CliToolId, environmentId?: string): SessionUsage {
  return {
    sessionId,
    cliTool,
    environmentId,
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    cacheCreationTokens: 0,
    cacheReadTokens: 0,
    totalCost: 0,
    models: [],
    daily: [],
    dayTiming: 'event',
    contextUsedTokens: null,
    observedAt: null,
    currentModel: null,
    currentReasoningEffort: null,
    contextWindowTokens: null,
    messageCount: 0,
    firstMessageAt: null,
    lastMessageAt: null,
    parsedByteOffset: 0,
  };
}

export function resetUsageForReparse(existing: SessionUsage): SessionUsage {
  return {
    ...emptySessionUsage(existing.sessionId, existing.cliTool, existing.environmentId),
    workingDir: existing.workingDir,
    dayTiming: existing.cliTool === 'opencode' ? 'snapshot' : 'event',
  };
}

function hydrateUsage(summary: PersistedSessionUsage, cliTool: CliToolId, environmentId?: string): SessionUsage {
  return {
    sessionId: summary.sessionId,
    cliTool,
    costSource: summary.costSource ?? (cliTool === 'opencode' ? 'reported' : undefined),
    usageSource: summary.usageSource ?? (cliTool === 'opencode' ? 'crush' : undefined),
    collectionStatus: summary.usageSource === 'native-opencode' || (summary.cliTool === 'grok' && !summary.observedAt)
      ? 'unavailable'
      : undefined,
    environmentId: summary.environmentId ?? environmentId,
    inputTokens: summary.inputTokens,
    outputTokens: summary.outputTokens,
    reasoningTokens: summary.reasoningTokens ?? 0,
    cacheCreationTokens: summary.cacheCreationTokens,
    cacheReadTokens: summary.cacheReadTokens,
    totalCost: summary.totalCost,
    models: summary.models.map(cloneModelBreakdown),
    daily: summary.daily?.map(cloneDailyUsage) ?? [],
    dayTiming: summary.dayTiming ?? ((summary.daily?.length ?? 0) > 0 ? 'event' : undefined),
    repeatedCounts: summary.repeatedCounts
      || (cliTool === 'claude' && summary.usageSchemaVersion !== CLAUDE_USAGE_SCHEMA_VERSION && summary.messageCount > 0)
      || undefined,
    workingDir: summary.workingDir,
    contextUsedTokens: summary.contextUsedTokens ?? null,
    observedAt: summary.observedAt ?? null,
    currentModel: summary.currentModel ?? null,
    currentReasoningEffort: summary.currentReasoningEffort ?? null,
    contextWindowTokens: summary.contextWindowTokens ?? null,
    messageCount: summary.messageCount,
    firstMessageAt: summary.firstMessageAt,
    lastMessageAt: summary.lastMessageAt,
    parsedByteOffset: summary.parsedByteOffset,
  };
}

function needsUsageReparse(summary: PersistedSessionUsage, filePath: string): boolean {
  return (summary.repeatedCounts || summary.usageSchemaVersion !== usageSchemaVersion(summary.cliTool))
    && summary.cliTool !== 'opencode'
    && !!filePath
    && fs.existsSync(filePath);
}

function needsTrackedUsageReparse(usage: SessionUsage, filePath: string): boolean {
  return (usage.dayTiming === 'legacy' || !!usage.repeatedCounts)
    && usage.cliTool !== 'opencode'
    && !!filePath
    && fs.existsSync(filePath);
}

function markLegacyIfTranscriptUnavailable(usage: SessionUsage, filePath: string): SessionUsage {
  if (usage.dayTiming || usage.daily?.length) return usage;
  if (filePath && fs.existsSync(filePath)) return usage;
  return { ...usage, daily: [], dayTiming: 'legacy' };
}

function cloneModelBreakdown(model: UsageModelBreakdown): UsageModelBreakdown {
  return {
    ...model,
    reasoningTokens: model.reasoningTokens ?? 0,
  };
}

function emptyModelBreakdown(model: string): UsageModelBreakdown {
  return {
    model,
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    cacheCreationTokens: 0,
    cacheReadTokens: 0,
    cost: 0,
  };
}

function messageDate(timestamp: string): string {
  const parsed = new Date(timestamp);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}/.test(timestamp) ? timestamp.slice(0, 10) : new Date().toISOString().slice(0, 10);
}

function cloneDailyUsage(day: SessionDailyUsage): SessionDailyUsage {
  return {
    ...day,
    reasoningTokens: day.reasoningTokens ?? 0,
    models: day.models.map(cloneModelBreakdown),
  };
}

function addMessageToBreakdown(modelMap: Map<string, UsageModelBreakdown>, msg: ParsedMessage): void {
  const mb = modelMap.get(msg.model) || emptyModelBreakdown(msg.model);
  mb.pricingBasis = mergeUsagePricingBasis(mb.pricingBasis, msg.pricingBasis);
  mb.inputTokens += msg.inputTokens;
  mb.outputTokens += msg.outputTokens;
  mb.reasoningTokens = (mb.reasoningTokens ?? 0) + (msg.reasoningTokens ?? 0);
  mb.cacheCreationTokens += msg.cacheCreation5m + msg.cacheCreation1h;
  mb.cacheReadTokens += msg.cacheReadTokens;
  mb.cost += msg.cost;
  modelMap.set(msg.model, mb);
}

export function mergeMessages(existing: SessionUsage, messages: ParsedMessage[], newOffset: number): SessionUsage {
  if (messages.length === 0) return { ...existing, parsedByteOffset: newOffset };

  // Accumulate model breakdowns
  const modelMap = new Map<string, UsageModelBreakdown>();
  for (const m of existing.models) {
    modelMap.set(m.model, cloneModelBreakdown(m));
  }

  const dailyMap = new Map<string, SessionDailyUsage>();
  for (const d of existing.daily ?? []) {
    dailyMap.set(d.date, cloneDailyUsage(d));
  }

  let { inputTokens, outputTokens, cacheCreationTokens, cacheReadTokens, totalCost, messageCount } = existing;
  let reasoningTokens = existing.reasoningTokens ?? 0;
  let firstMessageAt = existing.firstMessageAt;
  let lastMessageAt = existing.lastMessageAt;
  let currentModel = existing.currentModel ?? null;

  for (const msg of messages) {
    inputTokens += msg.inputTokens;
    outputTokens += msg.outputTokens;
    reasoningTokens += msg.reasoningTokens ?? 0;
    cacheCreationTokens += msg.cacheCreation5m + msg.cacheCreation1h;
    cacheReadTokens += msg.cacheReadTokens;
    totalCost += msg.cost;
    if (!msg.continuation) messageCount++;
    currentModel = msg.model;

    if (!firstMessageAt || msg.timestamp < firstMessageAt) {
      firstMessageAt = msg.timestamp;
    }
    if (!lastMessageAt || msg.timestamp > lastMessageAt) {
      lastMessageAt = msg.timestamp;
    }

    addMessageToBreakdown(modelMap, msg);

    const date = messageDate(msg.timestamp);
    const daily = dailyMap.get(date) || {
      date,
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      totalCost: 0,
      messageCount: 0,
      models: [],
    };
    daily.inputTokens += msg.inputTokens;
    daily.outputTokens += msg.outputTokens;
    daily.reasoningTokens = (daily.reasoningTokens ?? 0) + (msg.reasoningTokens ?? 0);
    daily.cacheCreationTokens += msg.cacheCreation5m + msg.cacheCreation1h;
    daily.cacheReadTokens += msg.cacheReadTokens;
    daily.totalCost += msg.cost;
    if (!msg.continuation) daily.messageCount++;
    const dailyModelMap = new Map<string, UsageModelBreakdown>(daily.models.map(m => [m.model, cloneModelBreakdown(m)]));
    addMessageToBreakdown(dailyModelMap, msg);
    daily.models = Array.from(dailyModelMap.values());
    dailyMap.set(date, daily);
  }

  return {
    sessionId: existing.sessionId,
    cliTool: existing.cliTool,
    environmentId: existing.environmentId,
    inputTokens,
    outputTokens,
    reasoningTokens,
    cacheCreationTokens,
    cacheReadTokens,
    totalCost,
    models: Array.from(modelMap.values()),
    daily: Array.from(dailyMap.values()).sort((a, b) => b.date.localeCompare(a.date)),
    currentModel,
    currentReasoningEffort: existing.currentReasoningEffort ?? null,
    contextWindowTokens: existing.contextWindowTokens ?? null,
    repeatedCounts: existing.repeatedCounts,
    messageCount,
    firstMessageAt,
    lastMessageAt,
    parsedByteOffset: newOffset,
  };
}

/** Price the models `isStale` picks from their saved token counts. Codex has one cache-write rate, so the counts are enough. */
function repriceBreakdowns(usage: SessionUsage, isStale: (model: UsageModelBreakdown) => boolean): SessionUsage {
  const reprice = (models: UsageModelBreakdown[]) => models.map(model => isStale(model) ? {
    ...model,
    pricingBasis: getModelPricingBasis(model.model),
    cost: calculateMessageCost(model.model, model.inputTokens, model.outputTokens, model.cacheCreationTokens, 0, model.cacheReadTokens),
  } : model);
  const total = (models: UsageModelBreakdown[]) => models.reduce((sum, model) => sum + model.cost, 0);
  const models = reprice(usage.models);
  const daily = usage.daily?.map(day => {
    const dayModels = reprice(day.models);
    return { ...day, models: dayModels, totalCost: total(dayModels) };
  });
  return { ...usage, models, daily, totalCost: total(models) };
}

// Invalid resume metadata must not create a watcher or abort session startup.
function claudeUsagePath(workingDir: string, sessionId: string): string {
  try {
    return transcriptPath(workingDir, sessionId);
  } catch {
    return '';
  }
}

function isLocalJsonlTool(cliTool: CliToolId): boolean {
  return cliTool === 'claude' || cliTool === 'codex' || cliTool === 'antigravity';
}

function defaultLocalFilePath(cliTool: CliToolId, workingDir: string, sessionId: string, grokHome?: string): string {
  if (cliTool === 'claude') return claudeUsagePath(workingDir, sessionId);
  if (cliTool === 'antigravity') return antigravityTranscriptFilePath(sessionId) ?? '';
  if (cliTool === 'grok') return grokUsagePath(sessionId, grokHome) ?? '';
  return '';
}

function sameNativeMeasurement(a: SessionUsage, b: SessionUsage): boolean {
  const measurement = (usage: SessionUsage) => {
    const { observedAt: _observedAt, collectionStatus: _status, environmentId: _env, workingDir: _cwd, ...values } = usage;
    return JSON.stringify(values);
  };
  return measurement(a) === measurement(b);
}

export class UsageService {
  private tracked = new Map<string, TrackedSession>();
  private callback: ((info: UsageInfo) => void) | null = null;
  private rescanTimer: ReturnType<typeof setInterval> | null = null;
  private subagentTimer: ReturnType<typeof setInterval> | null = null;
  private readonly nativeSource = new NativeOpenCodeUsageSource();
  private readonly nativeContexts = new Map<string, OpenCodeUsageContext>();
  private nativePoll: ReturnType<typeof setInterval> | null = null;
  private nativeRefresh: Promise<void> | null = null;
  private nativeGeneration = 0;
  private nativeRevision = 0;
  private stopped = false;
  /** Claude sessions whose transcript head has no `cwd`, so the lookup is not repeated every rescan. */
  private readonly unresolvedWorkingDirs = new Set<string>();
  private backfillTask: ReturnType<typeof setImmediate> | null = null;

  onUpdate(cb: (info: UsageInfo) => void): void {
    this.callback = cb;
  }

  start(): void {
    this.stopped = false;
    this.nativeGeneration++;
    log.info('Usage service started');
    // Load persisted summaries into memory
    const db = getDb();
    for (const summary of db.usageSummaries) {
      if (!this.tracked.has(summary.sessionId)) {
        const cliTool = (summary.cliTool as CliToolId) || 'claude';
        const filePath = summary.remote ? '' : summary.filePath ?? defaultLocalFilePath(cliTool, summary.workingDir, summary.sessionId);
        const usage = markLegacyIfTranscriptUnavailable(hydrateUsage(summary, cliTool), filePath);
        this.tracked.set(summary.sessionId, {
          sessionId: summary.sessionId,
          cliTool,
          workingDir: summary.workingDir,
          filePath,
          remote: summary.remote,
          remoteNeedsReparse: !!summary.remote && (!!summary.repeatedCounts || summary.usageSchemaVersion !== usageSchemaVersion(cliTool)),
          watching: false,
          debounceTimer: null,
          usage,
          lastSeenModel: summary.remote ? usage.currentModel ?? summary.lastSeenModel ?? null : usage.dayTiming === 'legacy' ? null : usage.currentModel ?? null,
          codexTokenUsage: summary.codexTokenUsage ?? null,
          codexRequestUsage: summary.codexRequestUsage ?? null,
          claudeLastMessage: summary.claudeLastMessage ?? null,
          claudeSubagents: summary.claudeSubagents,
          antigravityLastResponseKey: summary.antigravityLastResponseKey ?? null,
          antigravitySubagents: summary.antigravitySubagents,
          remoteSubagents: summary.remoteSubagents,
        });
        const tracked = this.tracked.get(summary.sessionId);
        if (tracked && needsUsageReparse(summary, filePath)) {
          this.reparseSessionPreservingLegacy(tracked);
        } else if (usage.dayTiming === 'legacy' && usage.dayTiming !== summary.dayTiming) {
          this.persistSession(this.tracked.get(summary.sessionId)!, false);
        }
      }
    }

    this.repriceApproximate();

    // Non-blocking backfill of any sessions we don't know about yet. The
    // event loop keeps the UI responsive while we chew through historical
    // JSONLs. Afterwards, a periodic rescan catches appends to historical
    // files from out-of-band claude runs.
    this.backfillTask = setImmediate(() => {
      this.backfillTask = null;
      if (!this.stopped) this.backfillFromDisk();
    });
    this.rescanTimer = setInterval(() => this.backfillFromDisk(), RESCAN_INTERVAL_MS);
    this.subagentTimer = setInterval(() => {
      for (const session of this.tracked.values()) if (session.watching) this.countSubagents(session);
    }, SUBAGENT_POLL_MS);
  }

  /**
   * Summaries saved before transcripts were read for their `cwd` carry the encoded project folder
   * name ("C--repo-tether") as the working directory. Replace it with the real path, once per run.
   */
  private resolveEncodedWorkingDir(session: TrackedSession, projectDirName: string): boolean {
    if (session.workingDir !== projectDirName || this.unresolvedWorkingDirs.has(session.sessionId)) return false;
    const cwd = readTranscriptCwd(session.filePath);
    if (!cwd) {
      this.unresolvedWorkingDirs.add(session.sessionId);
      return false;
    }
    session.workingDir = cwd;
    session.usage.workingDir = cwd;
    const saved = getDb().usageSummaries.find(summary => summary.sessionId === session.sessionId);
    if (saved) saved.workingDir = cwd;
    return true;
  }

  /**
   * Scan ~/.claude/projects/ for every JSONL transcript, and parse any new
   * files or any appends to files we've already seen. Only token counts,
   * model names, and timestamps are persisted — prompts and responses are
   * parsed transiently then discarded. Safe to call repeatedly.
   *
   * Also scans Crush (OpenCode) SQLite database for historical sessions.
   */
  private backfillFromDisk(): void {
    if (this.stopped) return;
    // 1. Backfill Claude Code transcripts (JSONL)
    let discovered: ReturnType<typeof scanAllTranscripts>;
    try {
      discovered = scanAllTranscripts();
    } catch (err) {
      log.warn('Transcript scan failed', { error: err instanceof Error ? err.message : String(err) });
      discovered = [];
    }

    let newSessions = 0;
    let updatedSessions = 0;
    let relabelled = 0;

    for (const d of discovered) {
      const existing = this.tracked.get(d.sessionId);
      if (!existing) {
        // New-to-us session. Create an in-memory entry and parse in full.
        const session: TrackedSession = {
          sessionId: d.sessionId,
          cliTool: 'claude',
          workingDir: readTranscriptCwd(d.filePath) ?? d.projectDirName,
          filePath: d.filePath,
          watching: false,
          debounceTimer: null,
          usage: emptySessionUsage(d.sessionId, 'claude'),
        };
        this.tracked.set(d.sessionId, session);
        this.parseSession(session);
        newSessions++;
        continue;
      }
      existing.filePath = d.filePath;
      if (this.resolveEncodedWorkingDir(existing, d.projectDirName)) relabelled++;
      if (!existing.watching) this.startWatching(existing);
      if (needsTrackedUsageReparse(existing.usage, existing.filePath)) {
        this.reparseSessionPreservingLegacy(existing);
        updatedSessions++;
        continue;
      }
      // Already known. Re-parse if the file grew; if it shrank, reset the full
      // accumulator first so a replacement/truncation cannot double-count.
      if (d.size < existing.usage.parsedByteOffset) {
        this.reparseSessionPreservingLegacy(existing);
        updatedSessions++;
      } else if (d.size > existing.usage.parsedByteOffset) {
        this.parseSession(existing);
        updatedSessions++;
      }
    }

    // One write for the whole pass: a first run after upgrading can relabel every saved summary.
    if (relabelled > 0) scheduleSaveUsageCache();

    // 1b. Backfill Codex transcripts (JSONL with event_msg/token_count lines).
    let codexDiscovered: ReturnType<typeof scanAllCodexTranscripts> = [];
    try {
      codexDiscovered = scanAllCodexTranscripts();
    } catch (err) {
      log.warn('Codex transcript scan failed', { error: err instanceof Error ? err.message : String(err) });
    }

    for (const d of codexDiscovered) {
      const existing = this.tracked.get(d.sessionId);
      if (!existing) {
        const session: TrackedSession = {
          sessionId: d.sessionId,
          cliTool: 'codex',
          workingDir: d.cwd,
          filePath: d.filePath,
          watching: false,
          debounceTimer: null,
          usage: emptySessionUsage(d.sessionId, 'codex'),
          lastSeenModel: null,
        };
        this.tracked.set(d.sessionId, session);
        this.parseSession(session);
        newSessions++;
        continue;
      }
      existing.workingDir = d.cwd;
      existing.filePath = d.filePath;
      existing.usage.workingDir = d.cwd;
      if (!existing.watching) this.startWatching(existing);
      if (needsTrackedUsageReparse(existing.usage, existing.filePath)) {
        this.reparseSessionPreservingLegacy(existing);
        updatedSessions++;
        continue;
      }
      if (d.size < existing.usage.parsedByteOffset) {
        this.reparseSessionPreservingLegacy(existing);
        updatedSessions++;
      } else if (d.size > existing.usage.parsedByteOffset) {
        this.parseSession(existing);
        updatedSessions++;
      }
    }

    // 1c. Backfill Antigravity CLI transcripts (JSONL in ~/.gemini/antigravity-cli/brain/).
    const antigravity = this.backfillAntigravityTranscripts();
    newSessions += antigravity.newSessions;
    updatedSessions += antigravity.updatedSessions;

    // 2. Backfill Crush/OpenCode sessions from SQLite
    const crushSessions = readCrushSessions();
    for (const cs of crushSessions) {
      const existing = this.tracked.get(cs.id);
      if (!existing) {
        // New-to-us Crush session — load from DB (cost is pre-computed by Crush)
        const modelBreakdown: UsageModelBreakdown = cs.model ? {
          model: cs.model,
          inputTokens: cs.promptTokens,
          outputTokens: cs.completionTokens,
          reasoningTokens: 0,
          cacheCreationTokens: 0,
          cacheReadTokens: 0,
          cost: cs.cost,
        } : {
          model: 'unknown',
          inputTokens: cs.promptTokens,
          outputTokens: cs.completionTokens,
          reasoningTokens: 0,
          cacheCreationTokens: 0,
          cacheReadTokens: 0,
          cost: cs.cost,
        };

        const session: TrackedSession = {
          sessionId: cs.id,
          cliTool: 'opencode',
          workingDir: cs.directory,
          filePath: '',
          watching: false,
          debounceTimer: null,
          usage: {
            sessionId: cs.id,
            cliTool: 'opencode',
            usageSource: 'crush',
            costSource: 'reported',
            collectionStatus: 'available',
            inputTokens: cs.promptTokens,
            outputTokens: cs.completionTokens,
            reasoningTokens: 0,
            cacheCreationTokens: 0,
            cacheReadTokens: 0,
            totalCost: cs.cost,
            models: [modelBreakdown],
            dayTiming: 'snapshot',
            workingDir: cs.directory,
            contextUsedTokens: null,
            observedAt: cs.updatedAt,
            daily: [{
              date: messageDate(cs.updatedAt),
              inputTokens: cs.promptTokens,
              outputTokens: cs.completionTokens,
              reasoningTokens: 0,
              cacheCreationTokens: 0,
              cacheReadTokens: 0,
              totalCost: cs.cost,
              messageCount: cs.messageCount,
              models: [modelBreakdown],
            }],
            currentModel: modelBreakdown.model,
            currentReasoningEffort: null,
            contextWindowTokens: null,
            messageCount: cs.messageCount,
            firstMessageAt: cs.createdAt,
            lastMessageAt: cs.updatedAt,
            parsedByteOffset: 0,
          },
        };
        this.tracked.set(cs.id, session);
        this.persistSession(session);
        newSessions++;
      }
    }

    const grokSessions = scanGrokUsageSessions();
    for (const discoveredGrok of grokSessions) {
      const existing = this.tracked.get(discoveredGrok.sessionId);
      if (!existing) {
        const usage = this.readTrackedGrokUsage(discoveredGrok.sessionId, discoveredGrok.workingDir);
        if (!usage) continue;
        const session: TrackedSession = {
          sessionId: discoveredGrok.sessionId,
          cliTool: 'grok',
          workingDir: discoveredGrok.workingDir,
          filePath: discoveredGrok.filePath,
          watching: false,
          debounceTimer: null,
          usage,
        };
        this.tracked.set(discoveredGrok.sessionId, session);
        this.persistSession(session);
        newSessions++;
        continue;
      }
      if (existing.cliTool !== 'grok' || existing.remote || existing.grokHome) continue;
      existing.filePath = discoveredGrok.filePath;
      existing.workingDir = discoveredGrok.workingDir;
      if (this.refreshGrokSession(existing)) updatedSessions++;
    }

    if (newSessions > 0 || updatedSessions > 0 || relabelled > 0) {
      log.info('Transcript scan complete', {
        total: discovered.length + codexDiscovered.length + antigravity.total + crushSessions.length + grokSessions.length,
        newSessions,
        updatedSessions,
      });
      this.notifyUpdate();
    }
    void this.refreshNativeOpenCode();
  }

  private backfillAntigravityTranscripts(): { total: number; newSessions: number; updatedSessions: number } {
    let discovered: DiscoveredAntigravityTranscript[] = [];
    try {
      discovered = scanAllAntigravityTranscripts();
    } catch (err) {
      log.warn('Antigravity transcript scan failed', { error: err instanceof Error ? err.message : String(err) });
      return { total: 0, newSessions: 0, updatedSessions: 0 };
    }

    let newSessions = 0;
    let updatedSessions = 0;
    for (const item of discovered) {
      const outcome = this.syncDiscoveredAntigravity(item);
      if (outcome === 'new') newSessions++;
      else if (outcome === 'updated') updatedSessions++;
    }
    return { total: discovered.length, newSessions, updatedSessions };
  }

  private syncDiscoveredAntigravity(item: DiscoveredAntigravityTranscript): 'new' | 'updated' | 'unchanged' {
    const existing = this.tracked.get(item.sessionId);
    if (!existing) {
      const session: TrackedSession = {
        sessionId: item.sessionId,
        cliTool: 'antigravity',
        workingDir: item.workingDir,
        filePath: item.filePath,
        watching: false,
        debounceTimer: null,
        usage: emptySessionUsage(item.sessionId, 'antigravity'),
      };
      this.tracked.set(item.sessionId, session);
      this.parseSession(session);
      return 'new';
    }
    if (item.workingDir && !existing.workingDir) {
      existing.workingDir = item.workingDir;
      existing.usage.workingDir = item.workingDir;
    }
    if (existing.filePath !== item.filePath) {
      this.closeWatcher(existing);
      existing.filePath = item.filePath;
    }
    if (!existing.watching) this.startWatching(existing);
    if (needsTrackedUsageReparse(existing.usage, existing.filePath) || item.size < existing.usage.parsedByteOffset) {
      this.reparseSessionPreservingLegacy(existing);
      return 'updated';
    }
    if (item.size > existing.usage.parsedByteOffset) {
      this.parseSession(existing);
      return 'updated';
    }
    return this.countSubagents(existing) ? 'updated' : 'unchanged';
  }

  trackSession(sessionId: string, workingDir: string, cliTool: CliToolId = 'claude', environmentId?: string, context?: OpenCodeUsageContext): void {
    const existing = this.tracked.get(sessionId);
    if (existing) {
      this.refreshExistingTrackedSession(existing, workingDir, cliTool, environmentId, context);
      return;
    }

    // Check for persisted data
    const db = getDb();
    const persisted = db.usageSummaries.find(s => s.sessionId === sessionId);

    // Prefer the authoritative filePath from a scan-discovered summary —
    // its workingDir is the encoded project dir name, which is lossy to
    // recover into a real path. transcriptPath() is correct for fresh
    // Tether sessions where workingDir is the actual cwd.
    //
    // Codex stores transcripts at `~/.codex/sessions/YYYY/MM/DD/rollout-<ts>-<uuid>.jsonl`,
    // so the path can't be derived from sessionId + cwd alone. We fall back
    // to the periodic backfill which discovers the file via session_meta.
    //
    // Grok's path follows from the id and this launch's GROK_HOME, which may
    // differ from the one a saved path was made with.
    const grokHome = cliTool === 'grok' ? context?.env?.GROK_HOME || undefined : undefined;
    const filePath = (cliTool !== 'grok' && persisted?.filePath) || defaultLocalFilePath(cliTool, workingDir, sessionId, grokHome);
    const sessionUsage = persisted ? {
      ...markLegacyIfTranscriptUnavailable(hydrateUsage(persisted, (persisted.cliTool as CliToolId) || cliTool, environmentId), filePath),
      workingDir,
    } : { ...emptySessionUsage(sessionId, cliTool, environmentId), workingDir };
    log.info('Tracking session', { sessionId, cliTool, filePath, environmentId: environmentId ?? null });

    const session: TrackedSession = {
      sessionId,
      cliTool,
      workingDir,
      filePath,
      watching: false,
      debounceTimer: null,
      grokHome,
      usage: sessionUsage,
      lastSeenModel: cliTool === 'codex' && persisted && sessionUsage.dayTiming !== 'legacy'
        ? persisted.currentModel ?? null
        : null,
    };

    this.tracked.set(sessionId, session);
    session.codexTokenUsage = persisted?.codexTokenUsage ?? null;
    session.codexRequestUsage = persisted?.codexRequestUsage ?? null;
    session.claudeLastMessage = persisted?.claudeLastMessage ?? null;
    session.claudeSubagents = persisted?.claudeSubagents;
    session.antigravityLastResponseKey = persisted?.antigravityLastResponseKey ?? null;
    session.antigravitySubagents = persisted?.antigravitySubagents;
    if (persisted && needsUsageReparse(persisted, filePath)) {
      this.reparseSessionPreservingLegacy(session);
    }

    // Initial parse (Claude/Codex/Antigravity parse from JSONL; Crush/OpenCode from SQLite)
    if (isLocalJsonlTool(cliTool)) {
      if (filePath) {
        this.parseSession(session);
        this.startWatching(session);
      }
      // Codex has no predictable path until session_meta is written; the backfill rescan picks it up.
    } else if (cliTool === 'opencode') {
      this.activateOpenCode(session, context);
    } else if (cliTool === 'grok') {
      this.activateGrok(session);
    }
  }

  private refreshExistingTrackedSession(existing: TrackedSession, workingDir: string, cliTool: CliToolId, environmentId?: string, context?: OpenCodeUsageContext): void {
    let changed = false;
    if (workingDir && existing.workingDir !== workingDir) {
      existing.workingDir = workingDir;
      existing.usage.workingDir = workingDir;
      changed = true;
    }
    // Persisted summaries are loaded without watchers. Reattach known local
    // transcript paths when a session is activated after startup.
    if (!existing.watching && existing.filePath && isLocalJsonlTool(existing.cliTool)) {
      this.startWatching(existing);
    }
    // Backfill can discover the conversation before its environment is known.
    if (environmentId && !existing.usage.environmentId) {
      existing.usage.environmentId = environmentId;
      changed = true;
    }
    if (needsTrackedUsageReparse(existing.usage, existing.filePath)) {
      this.reparseSessionPreservingLegacy(existing);
      this.notifyUpdate();
    } else if (changed) {
      this.persistSession(existing);
      this.notifyUpdate();
    }
    if (cliTool === 'opencode' && !existing.remote) this.activateOpenCode(existing, context);
    if (cliTool === 'grok' && !existing.remote) {
      if (context) this.setGrokHome(existing, context.env?.GROK_HOME || undefined);
      this.activateGrok(existing);
    }
  }

  /** Restore a remote cursor without ever opening/watching its path locally. */
  trackRemote(sessionId: string, workingDir: string, cliTool: RemoteUsageCli, environmentId: string, remote: RemoteUsageSource): { offset: number; identity: string } {
    let session = this.tracked.get(sessionId);
    if (!session) {
      const saved = getDb().usageSummaries.find(s => s.sessionId === sessionId && s.remote);
      const usage = saved
        ? markLegacyIfTranscriptUnavailable(hydrateUsage(saved, cliTool, environmentId), '')
        : emptySessionUsage(sessionId, cliTool, environmentId);
      session = { sessionId, cliTool, workingDir, filePath: '', watching: false, debounceTimer: null,
        remote: saved?.remote ?? remote, usage, lastSeenModel: saved?.currentModel ?? saved?.lastSeenModel ?? null,
        codexTokenUsage: saved?.codexTokenUsage ?? null,
        codexRequestUsage: saved?.codexRequestUsage ?? null,
        claudeLastMessage: saved?.claudeLastMessage ?? null,
        antigravityLastResponseKey: saved?.antigravityLastResponseKey ?? null,
        remoteSubagents: saved?.remoteSubagents,
        remoteNeedsReparse: !!saved && (!!saved.repeatedCounts || saved.usageSchemaVersion !== usageSchemaVersion(cliTool)) };
      this.tracked.set(sessionId, session);
    }
    if (session.remoteNeedsReparse) {
      session.remoteRereading = true;
      return { offset: 0, identity: '' };
    }
    return { offset: session.usage.parsedByteOffset, identity: session.remote?.identity ?? '' };
  }

  /** Subagent byte cursors for remote Claude and Antigravity sessions. */
  getRemoteSubagentCursors(sessionId: string): Record<string, RemoteUsageSubagentCursor> {
    const session = this.tracked.get(sessionId);
    if (!session?.remote || session.remoteNeedsReparse || !session.remoteSubagents) return {};
    const out: Record<string, RemoteUsageSubagentCursor> = {};
    for (const [id, cursor] of Object.entries(session.remoteSubagents)) {
      out[id] = { offset: cursor.offset, identity: cursor.identity };
    }
    return out;
  }

  applyRemote(sessionId: string, reply: RemoteUsageReply): void {
    const session = this.tracked.get(sessionId);
    if (!session?.remote || !reply.source || reply.offset === undefined || reply.text === undefined) return;
    // Requested before the rebuild was: it holds only the newest records. The next poll starts over.
    if (session.remoteNeedsReparse && !session.remoteRereading && !reply.reset) return;
    const hasSubagents = (reply.subagents?.length ?? 0) > 0;
    const parentAdvanced = reply.reset || session.remoteNeedsReparse || reply.offset > session.usage.parsedByteOffset;
    if (!parentAdvanced && !hasSubagents) return;
    if (reply.reset || session.remoteNeedsReparse) this.resetTrackedSessionForReparse(session);
    if (parentAdvanced) this.applyRemoteParentChunk(session, reply.text, reply.offset);
    let subagentsRewritten = false;
    if (reply.subagents?.length) {
      subagentsRewritten = this.applyRemoteSubagentChunks(session, reply.subagents);
    }
    session.remoteNeedsReparse = subagentsRewritten;
    session.remoteRereading = false;
    session.remote = reply.source;
    this.persistSession(session);
    this.notifyUpdate();
  }

  private applyRemoteParentChunk(session: TrackedSession, text: string, offset: number): void {
    if (session.cliTool === 'codex') {
      const codexResult = parseCodexUsageText(text, {
        startOffset: 0, priorModel: session.lastSeenModel ?? null,
        priorReasoningEffort: session.usage.currentReasoningEffort,
        priorContextWindowTokens: session.usage.contextWindowTokens,
        priorContextUsedTokens: session.usage.contextUsedTokens,
        priorTokenUsage: session.codexTokenUsage,
        nativeSessionId: session.remote?.nativeSessionId,
        priorRequestUsage: session.codexRequestUsage,
      });
      session.usage = mergeMessages(session.usage, codexResult.messages, offset);
      session.usage.dayTiming = 'event';
      session.usage.workingDir = session.workingDir;
      session.lastSeenModel = codexResult.currentModel;
      session.codexTokenUsage = codexResult.tokenUsage;
      session.codexRequestUsage = codexResult.requestUsage;
      session.usage.currentModel = codexResult.currentModel;
      session.usage.currentReasoningEffort = codexResult.currentReasoningEffort;
      session.usage.contextWindowTokens = codexResult.contextWindowTokens;
      session.usage.contextUsedTokens = codexResult.contextUsedTokens;
      session.usage.observedAt = codexResult.observedAt ?? session.usage.observedAt ?? null;
      return;
    }
    if (session.cliTool === 'antigravity') {
      const priorContextUsed = session.usage.contextUsedTokens ?? null;
      const agyResult = parseAntigravityUsageText(text, session.antigravityLastResponseKey ?? null);
      session.antigravityLastResponseKey = agyResult.lastResponseKey;
      session.usage = mergeMessages(session.usage, agyResult.messages, offset);
      session.usage.dayTiming = 'event';
      session.usage.workingDir = session.workingDir;
      session.usage.contextUsedTokens = agyResult.lastContextUsedTokens ?? priorContextUsed;
      if (agyResult.currentModel) session.usage.currentModel = agyResult.currentModel;
      session.usage.observedAt = agyResult.observedAt ?? session.usage.observedAt ?? null;
      return;
    }
    const claudeResult = parseClaudeUsageText(text, 0, session.claudeLastMessage ?? null);
    session.claudeLastMessage = claudeResult.lastMessage;
    session.usage = mergeMessages(session.usage, claudeResult.messages, offset);
    session.usage.dayTiming = 'event';
    session.usage.workingDir = session.workingDir;
    session.usage.observedAt = claudeResult.messages.at(-1)?.timestamp ?? session.usage.observedAt ?? null;
  }

  private parseRemoteSubagentChunk(
    cliTool: 'claude' | 'antigravity',
    chunk: RemoteUsageSubagentChunk,
    prev: NonNullable<TrackedSession['remoteSubagents']>[string] | undefined,
  ): { cursor: NonNullable<TrackedSession['remoteSubagents']>[string]; messages: ParsedMessage[] } {
    if (cliTool === 'claude') {
      const parsed = parseClaudeUsageText(chunk.text, 0, chunk.reset ? null : prev?.lastMessage ?? null);
      return {
        cursor: { offset: chunk.offset, identity: chunk.identity, lastMessage: parsed.lastMessage },
        messages: parsed.messages,
      };
    }
    const parsed = parseAntigravityUsageText(chunk.text, chunk.reset ? null : prev?.lastResponseKey ?? null);
    return {
      cursor: { offset: chunk.offset, identity: chunk.identity, lastResponseKey: parsed.lastResponseKey },
      messages: parsed.messages,
    };
  }

  private applyRemoteSubagentChunks(session: TrackedSession, chunks: RemoteUsageSubagentChunk[]): boolean {
    if (session.cliTool !== 'claude' && session.cliTool !== 'antigravity') return false;
    const cursors = { ...session.remoteSubagents };
    const messages: ParsedMessage[] = [];
    for (const chunk of chunks) {
      const prev = cursors[chunk.id];
      if (chunk.reset && prev && prev.offset > 0) return true;
      const result = this.parseRemoteSubagentChunk(session.cliTool, chunk, prev);
      cursors[chunk.id] = result.cursor;
      messages.push(...result.messages);
    }
    session.remoteSubagents = cursors;
    if (messages.length > 0) {
      const { currentModel, dayTiming, workingDir, observedAt, parsedByteOffset, contextUsedTokens } = session.usage;
      session.usage = {
        ...mergeMessages(session.usage, messages, parsedByteOffset),
        currentModel, dayTiming, workingDir, observedAt, contextUsedTokens,
      };
    }
    return false;
  }

  /** Store a remote Grok usage snapshot. The JSON stays on the remote host. */
  applyRemoteGrok(
    sessionId: string,
    workingDir: string,
    environmentId: string,
    remote: RemoteUsageSource,
    usage: SessionUsage | null,
  ): void {
    let session = this.tracked.get(sessionId);
    if (!session) {
      const saved = getDb().usageSummaries.find(summary => summary.sessionId === sessionId && summary.remote);
      session = {
        sessionId,
        cliTool: 'grok',
        workingDir,
        filePath: '',
        watching: false,
        debounceTimer: null,
        remote,
        usage: saved
          ? { ...hydrateUsage(saved, 'grok', environmentId), workingDir }
          : { ...emptySessionUsage(sessionId, 'grok', environmentId), workingDir, usageSource: 'grok', collectionStatus: 'unavailable' },
      };
      this.tracked.set(sessionId, session);
    }
    session.remote = remote;
    session.workingDir = workingDir;
    if (!usage) {
      if (session.usage.observedAt) {
        session.usage.collectionStatus = 'unavailable';
        this.notifyUpdate();
        return;
      }
      session.usage.collectionStatus = 'unavailable';
      session.usage.usageSource = 'grok';
      this.notifyUpdate();
      return;
    }
    session.usage = { ...usage, sessionId, environmentId, workingDir };
    this.persistSession(session);
    this.notifyUpdate();
  }

  untrackSession(sessionId: string): void {
    const session = this.tracked.get(sessionId);
    if (!session) return;

    log.info('Untracking session', { sessionId });

    // Final parse/refresh
    if (isLocalJsonlTool(session.cliTool)) {
      if (session.filePath) this.parseSession(session);
    } else if (session.cliTool === 'grok') {
      this.refreshGrokSession(session);
    } else if (session.cliTool === 'opencode') {
      this.refreshCrushSession(session);
      const context = this.nativeContexts.get(sessionId);
      void this.refreshNativeOpenCode().finally(() => {
        // A new launch may have reactivated this ID while the final read ran.
        if (this.nativeContexts.get(sessionId) !== context) return;
        if (this.nativeContexts.delete(sessionId)) this.nativeRevision++;
        if (this.nativeContexts.size === 0 && this.nativePoll) {
          clearInterval(this.nativePoll);
          this.nativePoll = null;
        }
      });
    }

    // Close watcher (Claude / Codex)
    this.closeWatcher(session);

    // Keep data in map for queries — don't delete
  }

  getSessionUsage(sessionId: string): SessionUsage | null {
    return this.tracked.get(sessionId)?.usage ?? null;
  }

  /** Main-process side channels only; remote transcript paths are never local files. */
  getLocalTranscriptPath(sessionId: string): string | null {
    const tracked = this.tracked.get(sessionId);
    return tracked && !tracked.remote && isLocalJsonlTool(tracked.cliTool) && tracked.filePath ? tracked.filePath : null;
  }

  /** The local native OpenCode database that usage already attributed to this session, if any. */
  getLocalOpenCodeDatabase(sessionId: string): string | null {
    const tracked = this.tracked.get(sessionId);
    return tracked && !tracked.remote && tracked.cliTool === 'opencode' && tracked.usage.usageSource === 'native-opencode' && tracked.filePath
      ? tracked.filePath : null;
  }

  getAll(): UsageInfo {
    const sessions: Record<string, SessionUsage> = {};
    const allUsage: SessionUsage[] = [];
    let totalCost = 0;

    for (const [id, tracked] of this.tracked) {
      const usage = { ...tracked.usage, workingDir: tracked.workingDir };
      sessions[id] = usage;
      if (usage.collectionStatus === 'unavailable' && !usage.observedAt) continue;
      allUsage.push(usage);
      totalCost += tracked.usage.totalCost;
    }

    return {
      sessions,
      daily: this.buildDailyRollups(),
      byEnvironment: aggregateByEnvironment(allUsage),
      byCliTool: aggregateByCliTool(allUsage),
      totalCost,
      lastUpdated: new Date().toISOString(),
      pricesCheckedAt: getPricesCheckedAt(),
      pricingHealth: getPricingHealth(),
    };
  }

  /**
   * Per-session usage rows enriched with `workingDir`. Used by the export
   * IPC; not persisted because callers of `getAll()` already have the
   * `workingDir` available via the session list when they need it for UI.
   */
  getEnrichedSessions(): Array<SessionUsage & { workingDir: string }> {
    const out: Array<SessionUsage & { workingDir: string }> = [];
    for (const tracked of this.tracked.values()) {
      if (tracked.usage.collectionStatus === 'unavailable' && !tracked.usage.observedAt) continue;
      out.push({ ...tracked.usage, workingDir: tracked.workingDir });
    }
    return out;
  }

  async refresh(sessionId?: string): Promise<UsageInfo> {
    const refreshOne = (session: TrackedSession): void => {
      if (isLocalJsonlTool(session.cliTool)) {
        if (session.filePath) this.parseSession(session);
      } else if (session.cliTool === 'grok') {
        this.refreshGrokSession(session);
      } else if (session.cliTool === 'opencode') {
        this.refreshCrushSession(session);
      }
    };

    if (sessionId) {
      const session = this.tracked.get(sessionId);
      if (session) refreshOne(session);
    } else {
      for (const session of this.tracked.values()) refreshOne(session);
    }
    if (!sessionId || this.tracked.get(sessionId)?.cliTool === 'opencode') await this.refreshNativeOpenCode();
    return this.getAll();
  }

  private readTrackedGrokUsage(sessionId: string, workingDir: string, grokHome?: string): SessionUsage | null {
    try {
      return readGrokSessionUsage(sessionId, workingDir, grokHome);
    } catch (err) {
      log.warn('Grok usage read failed', { sessionId, error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  }

  /** The conversation was started again, maybe with another GROK_HOME. */
  private setGrokHome(session: TrackedSession, grokHome: string | undefined): void {
    session.grokHome = grokHome;
    const filePath = grokUsagePath(session.sessionId, grokHome) ?? '';
    if (filePath === session.filePath) return;
    this.closeWatcher(session);
    session.filePath = filePath;
  }

  private activateGrok(session: TrackedSession): void {
    if (this.stopped || session.remote) return;
    this.refreshGrokSession(session);
    if (session.filePath) this.startWatching(session);
  }

  private refreshGrokSession(session: TrackedSession): boolean {
    if (session.remote || session.cliTool !== 'grok') return false;
    const usage = this.readTrackedGrokUsage(session.sessionId, session.workingDir, session.grokHome);
    if (!usage) {
      if (session.usage.observedAt) return false;
      const changed = session.usage.collectionStatus !== 'unavailable';
      session.usage.collectionStatus = 'unavailable';
      session.usage.usageSource = 'grok';
      return changed;
    }
    session.usage = { ...usage, environmentId: session.usage.environmentId, workingDir: session.workingDir };
    this.persistSession(session);
    this.notifyUpdate();
    return true;
  }

  private parseSession(session: TrackedSession): boolean {
    if (session.cliTool === 'grok') return this.refreshGrokSession(session);
    if (session.remote || !session.filePath) return false;
    try {
      if (session.cliTool === 'antigravity') return this.parseAntigravitySession(session);
      if (session.cliTool === 'codex') {
        const result = parseCodexJsonl(session.filePath, {
          startOffset: session.usage.parsedByteOffset,
          priorModel: session.lastSeenModel ?? null,
          priorReasoningEffort: session.usage.currentReasoningEffort ?? null,
          priorContextWindowTokens: session.usage.contextWindowTokens ?? null,
          priorContextUsedTokens: session.usage.contextUsedTokens ?? null,
          priorTokenUsage: session.codexTokenUsage ?? null,
          nativeSessionId: session.sessionId,
          priorRequestUsage: session.codexRequestUsage ?? null,
        });
        if (result.messages.length > 0 || result.newByteOffset !== session.usage.parsedByteOffset) {
          session.usage = mergeMessages(session.usage, result.messages, result.newByteOffset);
          session.lastSeenModel = result.currentModel;
          session.codexTokenUsage = result.tokenUsage;
          session.codexRequestUsage = result.requestUsage;
          session.usage.dayTiming = 'event';
          session.usage.workingDir = session.workingDir;
          session.usage.currentModel = result.currentModel ?? session.usage.currentModel ?? null;
          session.usage.currentReasoningEffort = result.currentReasoningEffort;
          session.usage.contextWindowTokens = result.contextWindowTokens;
          session.usage.contextUsedTokens = result.contextUsedTokens;
          session.usage.observedAt = result.observedAt ?? session.usage.observedAt ?? null;
          this.persistSession(session);
          this.notifyUpdate();
          return true;
        } else if (
          (result.currentModel && result.currentModel !== session.lastSeenModel)
          || result.currentReasoningEffort !== session.usage.currentReasoningEffort
          || result.contextWindowTokens !== session.usage.contextWindowTokens
          || result.contextUsedTokens !== session.usage.contextUsedTokens
          || (result.observedAt !== null && result.observedAt !== session.usage.observedAt)
          || result.tokenUsage !== session.codexTokenUsage
          || result.requestUsage !== session.codexRequestUsage
        ) {
          session.lastSeenModel = result.currentModel;
          session.codexTokenUsage = result.tokenUsage;
          session.codexRequestUsage = result.requestUsage;
          session.usage.currentModel = result.currentModel;
          session.usage.currentReasoningEffort = result.currentReasoningEffort;
          session.usage.contextWindowTokens = result.contextWindowTokens;
          session.usage.contextUsedTokens = result.contextUsedTokens;
          session.usage.observedAt = result.observedAt ?? session.usage.observedAt ?? null;
          this.persistSession(session);
          return true;
        }
        return false;
      }

      const result = parseJsonlFile(session.filePath, session.usage.parsedByteOffset, session.claudeLastMessage ?? null);
      if (result.messages.length > 0 || result.newByteOffset !== session.usage.parsedByteOffset) {
        session.claudeLastMessage = result.lastMessage;
        session.usage = mergeMessages(session.usage, result.messages, result.newByteOffset);
        session.usage.dayTiming = 'event';
        session.usage.workingDir = session.workingDir;
        session.usage.observedAt = result.messages[result.messages.length - 1]?.timestamp ?? session.usage.observedAt ?? null;
        if (!this.countSubagents(session)) {
          this.persistSession(session);
          this.notifyUpdate();
        }
        return true;
      }
      this.countSubagents(session);
      return false;
    } catch (err) {
      log.warn('Failed to parse session JSONL', {
        sessionId: session.sessionId,
        cliTool: session.cliTool,
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  private parseAntigravitySession(session: TrackedSession): boolean {
    const result = parseAntigravityJsonl(
      session.filePath,
      session.usage.parsedByteOffset,
      session.antigravityLastResponseKey ?? null,
    );
    if (result.messages.length > 0 || result.newByteOffset !== session.usage.parsedByteOffset) {
      const priorContextUsed = session.usage.contextUsedTokens ?? null;
      session.antigravityLastResponseKey = result.lastResponseKey;
      session.usage = mergeMessages(session.usage, result.messages, result.newByteOffset);
      session.usage.dayTiming = 'event';
      session.usage.workingDir = session.workingDir;
      session.usage.contextUsedTokens = result.lastContextUsedTokens ?? priorContextUsed;
      if (result.currentModel) session.usage.currentModel = result.currentModel;
      session.usage.observedAt = result.observedAt ?? session.usage.observedAt ?? null;
      if (!this.countSubagents(session)) {
        this.persistSession(session);
        this.notifyUpdate();
      }
      return true;
    }
    return this.countSubagents(session);
  }

  /** Add what a local Claude or Antigravity session's subagents used since the last look. They spend on the session's behalf. */
  private countSubagents(session: TrackedSession): boolean {
    if (session.remote || !session.filePath) return false;
    if (session.cliTool === 'claude') {
      return this.applySubagentRead(session, readSubagentUsage(session.filePath, session.claudeSubagents ?? {}), cursors => {
        session.claudeSubagents = cursors;
      });
    }
    if (session.cliTool === 'antigravity') {
      return this.applySubagentRead(session, readAntigravitySubagentUsage(session.sessionId, session.antigravitySubagents ?? {}), cursors => {
        session.antigravitySubagents = cursors;
      });
    }
    return false;
  }

  private applySubagentRead<TCursors>(
    session: TrackedSession,
    read: { messages: ParsedMessage[]; cursors: TCursors; advanced: boolean; rewritten: boolean },
    saveCursors: (cursors: TCursors) => void,
  ): boolean {
    if (read.rewritten) return this.reparseSessionPreservingLegacy(session);
    if (!read.advanced) return false;
    saveCursors(read.cursors);
    if (read.messages.length > 0) {
      const { currentModel, dayTiming, workingDir, observedAt, parsedByteOffset, contextUsedTokens } = session.usage;
      session.usage = {
        ...mergeMessages(session.usage, read.messages, parsedByteOffset),
        // These describe the conversation itself, not its subagents.
        currentModel, dayTiming, workingDir, observedAt, contextUsedTokens,
      };
    }
    this.persistSession(session);
    this.notifyUpdate();
    return true;
  }

  private activateOpenCode(session: TrackedSession, context?: OpenCodeUsageContext): void {
    if (this.stopped) return;
    this.refreshCrushSession(session);
    if (session.usage.usageSource === 'crush') return;
    const previous = this.nativeContexts.get(session.sessionId);
    const next = context
      ? openCodeUsageContext(session.workingDir, context.env)
      : previous ?? openCodeUsageContext(session.workingDir);
    if (JSON.stringify(previous) !== JSON.stringify(next)) {
      this.nativeRevision++;
      if (this.markNativeUnavailable(session.sessionId)) this.notifyUpdate();
    }
    this.nativeContexts.set(session.sessionId, { ...next });
    if (!this.nativePoll) {
      this.nativePoll = setInterval(() => { void this.refreshNativeOpenCode(); }, 10_000);
      this.nativePoll.unref?.();
    }
    void this.refreshNativeOpenCode();
  }

  private refreshNativeOpenCode(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.nativeRefresh) return this.nativeRefresh;
    const generation = this.nativeGeneration;
    const request = this.collectCurrentNativeOpenCode(generation).catch(() => {
      if (generation !== this.nativeGeneration) return;
      log.warn('Native OpenCode usage collection unavailable');
      for (const id of this.nativeContexts.keys()) this.markNativeUnavailable(id);
      this.notifyUpdate();
    }).finally(() => {
      if (this.nativeRefresh === request) this.nativeRefresh = null;
    });
    this.nativeRefresh = request;
    return request;
  }

  private collectCurrentNativeOpenCode(generation: number): Promise<void> {
    const revision = this.nativeRevision;
    return this.collectNativeOpenCode(generation, revision).then(() => {
      if (generation === this.nativeGeneration && revision !== this.nativeRevision) {
        return this.collectCurrentNativeOpenCode(generation);
      }
    });
  }

  private markNativeUnavailable(id: string): boolean {
    const session = this.tracked.get(id);
    if (!session || session.remote || session.cliTool !== 'opencode' || session.usage.usageSource === 'crush') return false;
    const changed = session.usage.collectionStatus !== 'unavailable';
    session.usage.collectionStatus = 'unavailable';
    return changed;
  }

  private async collectNativeOpenCode(generation: number, revision: number): Promise<void> {
    const { expected, sources } = await this.discoverNativeSources();
    if (generation !== this.nativeGeneration || revision !== this.nativeRevision) return;
    const failed = new Set<string>([...expected].filter(([, value]) => value === null).map(([id]) => id));
    const candidates = new Map<string, NativeUsageCandidate[]>();
    for (const [sourceKey, dbPath] of sources) this.readNativeSource(sourceKey, dbPath, expected, candidates, failed);
    let changed = false;
    for (const [id, entries] of candidates) {
      if (entries.length !== 1 || failed.has(id)) {
        // Do not persist an arbitrary source for an ambiguous unowned ID.
        if (!this.tracked.has(id)) {
          this.tracked.set(id, { sessionId: id, cliTool: 'opencode', workingDir: '', filePath: '',
            watching: false, debounceTimer: null, usage: emptySessionUsage(id, 'opencode') });
        }
        failed.add(id);
        continue;
      }
      changed = this.applyNativeSnapshot(entries[0].snapshot, entries[0].dbPath) || changed;
    }
    for (const id of failed) changed = this.markNativeUnavailable(id) || changed;
    if (changed) this.notifyUpdate();
  }

  private async discoverNativeSources(): Promise<{ expected: Map<string, string | null>; sources: Map<string, string> }> {
    const active = [...this.nativeContexts.entries()];
    const paths = await Promise.all([
      this.nativeSource.resolvePath(),
      ...active.map(([, context]) => this.nativeSource.resolvePath(context)),
    ]);
    const expected = new Map<string, string | null>();
    const sources = new Map<string, string>();
    const addSource = (value: string | null) => { if (value) sources.set(normalizeNativePath(value), value); };
    paths.forEach(addSource);
    active.forEach(([id], index) => expected.set(id, paths[index + 1] ? normalizeNativePath(paths[index + 1]!) : null));
    for (const session of this.tracked.values()) {
      if (session.remote || session.usage.usageSource !== 'native-opencode' || !session.filePath) continue;
      addSource(session.filePath);
    }
    return { expected, sources };
  }

  private readNativeSource(sourceKey: string, dbPath: string, expected: Map<string, string | null>, candidates: Map<string, NativeUsageCandidate[]>, failed: Set<string>): void {
    const result = readNativeOpenCodeUsage(dbPath);
    const returned = new Set(result.status === 'available' ? result.sessions.map(session => session.sessionId) : []);
    this.markMissingNativeSessions(sourceKey, expected, returned, failed);
    if (result.status !== 'available') return;
    for (const id of result.unavailableSessionIds) {
      if (!expected.has(id) || expected.get(id) === sourceKey) failed.add(id);
    }
    for (const snapshot of result.sessions) {
      if (expected.has(snapshot.sessionId) && expected.get(snapshot.sessionId) !== sourceKey) continue;
      const entries = candidates.get(snapshot.sessionId) ?? [];
      entries.push({ snapshot, dbPath });
      candidates.set(snapshot.sessionId, entries);
    }
  }

  private markMissingNativeSessions(sourceKey: string, expected: Map<string, string | null>, returned: Set<string>, failed: Set<string>): void {
    for (const [id, source] of expected) {
      if (source === sourceKey && !returned.has(id)) failed.add(id);
    }
    for (const session of this.tracked.values()) {
      if (!expected.has(session.sessionId) && session.usage.usageSource === 'native-opencode'
        && normalizeNativePath(session.filePath) === sourceKey && !returned.has(session.sessionId)) failed.add(session.sessionId);
    }
  }

  private applyNativeSnapshot(snapshot: SessionUsage, dbPath: string): boolean {
    const existing = this.tracked.get(snapshot.sessionId);
    if (existing && (existing.remote || existing.cliTool !== 'opencode' || existing.usage.usageSource === 'crush')) return false;
    const session: TrackedSession = existing ?? {
      sessionId: snapshot.sessionId, cliTool: 'opencode', workingDir: snapshot.workingDir ?? '',
      filePath: dbPath, watching: false, debounceTimer: null, usage: snapshot,
    };
    const next = { ...snapshot, environmentId: existing?.usage.environmentId };
    const needsSave = !existing || session.filePath !== dbPath || !sameNativeMeasurement(session.usage, next);
    const changed = needsSave || session.usage.collectionStatus !== 'available';
    session.usage = next;
    session.filePath = dbPath;
    if (!session.workingDir) session.workingDir = snapshot.workingDir ?? '';
    this.tracked.set(snapshot.sessionId, session);
    if (needsSave) this.persistSession(session);
    return changed;
  }

  /**
   * Refresh a legacy Crush session's usage data from the SQLite database.
   * This is a point-in-time read — Crush computes cost internally.
   */
  private refreshCrushSession(session: TrackedSession): void {
    if (session.remote || session.usage.usageSource === 'native-opencode') return;
    const crushSessions = readCrushSessions();
    const found = crushSessions.find(cs => cs.id === session.sessionId);
    if (!found) return;

    const modelBreakdown: UsageModelBreakdown = found.model ? {
      model: found.model,
      inputTokens: found.promptTokens,
      outputTokens: found.completionTokens,
      reasoningTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      cost: found.cost,
    } : {
      model: 'unknown',
      inputTokens: found.promptTokens,
      outputTokens: found.completionTokens,
      reasoningTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      cost: found.cost,
    };

    session.usage = {
      sessionId: found.id,
      cliTool: 'opencode',
      usageSource: 'crush',
      costSource: 'reported',
      collectionStatus: 'available',
      environmentId: session.usage.environmentId,
      inputTokens: found.promptTokens,
      outputTokens: found.completionTokens,
      reasoningTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      totalCost: found.cost,
      models: [modelBreakdown],
      dayTiming: 'snapshot',
      workingDir: found.directory,
      contextUsedTokens: null,
      observedAt: found.updatedAt,
      daily: [{
        date: messageDate(found.updatedAt),
        inputTokens: found.promptTokens,
        outputTokens: found.completionTokens,
        reasoningTokens: 0,
        cacheCreationTokens: 0,
        cacheReadTokens: 0,
        totalCost: found.cost,
        messageCount: found.messageCount,
        models: [modelBreakdown],
      }],
      currentModel: modelBreakdown.model,
      currentReasoningEffort: null,
      contextWindowTokens: null,
      messageCount: found.messageCount,
      firstMessageAt: found.createdAt,
      lastMessageAt: found.updatedAt,
      parsedByteOffset: 0,
    };

    this.persistSession(session);
    this.notifyUpdate();
  }

  private persistSession(session: TrackedSession, markSchemaComplete = true): void {
    const db = getDb();
    const entry: PersistedSessionUsage = {
      sessionId: session.sessionId,
      cliTool: session.cliTool,
      costSource: session.usage.costSource,
      usageSource: session.usage.usageSource,
      workingDir: session.workingDir,
      filePath: session.filePath,
      remote: session.remote,
      lastSeenModel: session.lastSeenModel,
      environmentId: session.usage.environmentId,
      inputTokens: session.usage.inputTokens,
      outputTokens: session.usage.outputTokens,
      reasoningTokens: session.usage.reasoningTokens ?? 0,
      cacheCreationTokens: session.usage.cacheCreationTokens,
      cacheReadTokens: session.usage.cacheReadTokens,
      totalCost: session.usage.totalCost,
      models: session.usage.models,
      daily: session.usage.daily,
      dayTiming: session.usage.dayTiming,
      contextUsedTokens: session.usage.contextUsedTokens ?? null,
      observedAt: session.usage.observedAt ?? null,
      currentModel: session.usage.currentModel ?? null,
      currentReasoningEffort: session.usage.currentReasoningEffort ?? null,
      contextWindowTokens: session.usage.contextWindowTokens ?? null,
      codexTokenUsage: session.codexTokenUsage ?? null,
      codexRequestUsage: session.codexRequestUsage ?? null,
      claudeLastMessage: session.claudeLastMessage ?? null,
      claudeSubagents: session.claudeSubagents,
      antigravityLastResponseKey: session.antigravityLastResponseKey ?? null,
      antigravitySubagents: session.antigravitySubagents,
      remoteSubagents: session.remoteSubagents,
      repeatedCounts: session.usage.repeatedCounts,
      messageCount: session.usage.messageCount,
      firstMessageAt: session.usage.firstMessageAt,
      lastMessageAt: session.usage.lastMessageAt,
      parsedByteOffset: session.usage.parsedByteOffset,
    };
    if (markSchemaComplete) {
      entry.usageSchemaVersion = usageSchemaVersion(session.cliTool);
    }

    const idx = db.usageSummaries.findIndex(s => s.sessionId === session.sessionId);
    if (idx >= 0) {
      db.usageSummaries[idx] = entry;
    } else {
      db.usageSummaries.push(entry);
    }
    scheduleSaveUsageCache();
  }

  private startWatching(session: TrackedSession): void {
    // fs.watchFile polls stat(), so it handles files that don't exist yet —
    // the listener fires once the file appears and on every subsequent size
    // change. This replaces the old fs.watch + ENOENT-retry loop which gave
    // up after 60s and missed sessions where the user took longer than that
    // to send their first prompt (claude doesn't create the JSONL until then).
    if (session.remote || session.watching || !session.filePath) return;
    session.watching = true;
    fs.watchFile(session.filePath, { interval: WATCH_POLL_INTERVAL_MS, persistent: false }, (curr, prev) => {
      // File vanished or never existed yet — nothing to parse.
      if (curr.size === 0 && curr.mtimeMs === 0) return;
      // Size or mtime change → schedule a parse. An inode change (atomic
      // replace) means the file is effectively new; reset the offset so we
      // re-parse from the top without keeping old token totals.
      if ((prev.ino !== 0 && curr.ino !== prev.ino) || curr.size < session.usage.parsedByteOffset) {
        this.resetTrackedSessionForReparse(session);
      }
      if (curr.size === prev.size && curr.mtimeMs === prev.mtimeMs) return;
      this.debouncedParse(session);
    });
  }

  private debouncedParse(session: TrackedSession): void {
    if (session.debounceTimer) clearTimeout(session.debounceTimer);
    session.debounceTimer = setTimeout(() => {
      session.debounceTimer = null;
      this.parseSession(session);
    }, WATCH_DEBOUNCE_MS);
  }

  private closeWatcher(session: TrackedSession): void {
    if (session.watching) {
      fs.unwatchFile(session.filePath);
      session.watching = false;
    }
    if (session.debounceTimer) {
      clearTimeout(session.debounceTimer);
      session.debounceTimer = null;
    }
  }

  private resetTrackedSessionForReparse(session: TrackedSession): void {
    session.usage = resetUsageForReparse(session.usage);
    session.lastSeenModel = null;
    session.codexTokenUsage = null;
    session.codexRequestUsage = null;
    session.claudeLastMessage = null;
    session.claudeSubagents = undefined;
    session.antigravityLastResponseKey = null;
    session.antigravitySubagents = undefined;
    session.remoteSubagents = undefined;
  }

  /**
   * Saved usage keeps the cost it was recorded with. When a model had no listed
   * price at the time and has one now, work the cost out again.
   */
  repriceApproximate(): void {
    const stale = (model: UsageModelBreakdown) => (
      (model.pricingBasis === 'approximate' && getModelPricingBasis(model.model) === 'exact')
      || (model.pricingBasis === 'unpriced' && getModelPricingSource(model.model) !== 'default')
    );
    let repriced = 0;
    for (const session of this.tracked.values()) {
      if (session.usage.models.some(stale) && this.repriceSession(session, stale)) repriced++;
    }
    if (repriced === 0) return;
    log.info('Repriced usage that had an approximate or unpriced rate', { sessions: repriced });
    this.notifyUpdate();
  }

  private repriceSession(session: TrackedSession, stale: (model: UsageModelBreakdown) => boolean): boolean {
    if (session.cliTool === 'codex') {
      session.usage = repriceBreakdowns(session.usage, stale);
      this.persistSession(session, !session.remoteNeedsReparse);
      return true;
    }
    if (session.cliTool === 'claude') {
      // Saved Claude totals merge the 5-minute and 1-hour cache rates, so only the transcript can be priced.
      if (session.remote) {
        session.remoteNeedsReparse = true;
        return false;
      }
      return Boolean(session.filePath && fs.existsSync(session.filePath) && this.reparseSessionPreservingLegacy(session));
    }
    if (session.cliTool === 'antigravity') {
      if (session.remote) {
        session.remoteNeedsReparse = true;
        return false;
      }
      if (session.filePath && fs.existsSync(session.filePath) && this.reparseSessionPreservingLegacy(session)) return true;
      session.usage = repriceBreakdowns(session.usage, stale);
      this.persistSession(session, true);
      return true;
    }
    if (session.cliTool === 'grok') return this.refreshGrokSession(session);
    return false;
  }

  /** Broadcast updated pricing-health status to listeners after a background or manual check. */
  notifyPricingStatus(): void {
    this.notifyUpdate();
  }

  private reparseSessionPreservingLegacy(session: TrackedSession): boolean {
    const previousUsage = session.usage;
    const previousLastSeenModel = session.lastSeenModel ?? null;
    const previousCodexTokenUsage = session.codexTokenUsage ?? null;
    const previousCodexRequestUsage = session.codexRequestUsage ?? null;
    const previousClaudeMessage = session.claudeLastMessage ?? null;
    const previousClaudeSubagents = session.claudeSubagents;
    const previousAntigravityResponseKey = session.antigravityLastResponseKey ?? null;
    const previousAntigravitySubagents = session.antigravitySubagents;
    this.resetTrackedSessionForReparse(session);
    const parsed = this.parseSession(session);
    if (!parsed) {
      session.usage = { ...previousUsage, dayTiming: 'legacy' };
      session.lastSeenModel = previousUsage.dayTiming === 'legacy' ? null : previousLastSeenModel;
      session.codexTokenUsage = previousCodexTokenUsage;
      session.codexRequestUsage = previousCodexRequestUsage;
      session.claudeLastMessage = previousClaudeMessage;
      session.claudeSubagents = previousClaudeSubagents;
      session.antigravityLastResponseKey = previousAntigravityResponseKey;
      session.antigravitySubagents = previousAntigravitySubagents;
      this.persistSession(session, false);
      return false;
    }
    return true;
  }

  private buildDailyRollups(): DailyUsage[] {
    const dayMap = new Map<string, DailyUsage>();
    // Side-channel map of per-day → per-tool buckets. Stored separately so the
    // existing DailyUsage day object stays clean during accumulation; merged
    // into each day's `byCliTool` in the finalize pass.
    const dayToolMap = new Map<string, Map<CliToolId, DailyCliToolUsage>>();
    const daySessionMap = new Map<string, Set<string>>();
    const dayToolSessionMap = new Map<string, Map<CliToolId, Set<string>>>();

    const addSessionId = (date: string, cliTool: CliToolId, sessionId: string): void => {
      let sessions = daySessionMap.get(date);
      if (!sessions) {
        sessions = new Set();
        daySessionMap.set(date, sessions);
      }
      sessions.add(sessionId);

      let toolSessions = dayToolSessionMap.get(date);
      if (!toolSessions) {
        toolSessions = new Map();
        dayToolSessionMap.set(date, toolSessions);
      }
      let ids = toolSessions.get(cliTool);
      if (!ids) {
        ids = new Set();
        toolSessions.set(cliTool, ids);
      }
      ids.add(sessionId);
    };

    const addUsage = (
      date: string,
      cliTool: CliToolId,
      sessionId: string,
      usage: Pick<SessionUsage, 'inputTokens' | 'outputTokens' | 'reasoningTokens' | 'cacheCreationTokens' | 'cacheReadTokens' | 'totalCost'>,
    ): void => {
      const day = dayMap.get(date) || {
        date,
        inputTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        cacheCreationTokens: 0,
        cacheReadTokens: 0,
        totalCost: 0,
        sessionCount: 0,
      };

      day.inputTokens += usage.inputTokens;
      day.outputTokens += usage.outputTokens;
      day.reasoningTokens = (day.reasoningTokens ?? 0) + (usage.reasoningTokens ?? 0);
      day.cacheCreationTokens += usage.cacheCreationTokens;
      day.cacheReadTokens += usage.cacheReadTokens;
      day.totalCost += usage.totalCost;
      dayMap.set(date, day);

      let toolMap = dayToolMap.get(date);
      if (!toolMap) {
        toolMap = new Map();
        dayToolMap.set(date, toolMap);
      }
      let toolRow = toolMap.get(cliTool);
      if (!toolRow) {
        toolRow = {
          cliTool,
          totalCost: 0,
          inputTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          cacheCreationTokens: 0,
          cacheReadTokens: 0,
          sessionCount: 0,
        };
        toolMap.set(cliTool, toolRow);
      }
      toolRow.totalCost += usage.totalCost;
      toolRow.inputTokens += usage.inputTokens;
      toolRow.outputTokens += usage.outputTokens;
      toolRow.reasoningTokens = (toolRow.reasoningTokens ?? 0) + (usage.reasoningTokens ?? 0);
      toolRow.cacheCreationTokens += usage.cacheCreationTokens;
      toolRow.cacheReadTokens += usage.cacheReadTokens;

      addSessionId(date, cliTool, sessionId);
    };

    for (const tracked of this.tracked.values()) {
      const u = tracked.usage;
      if (u.dayTiming === 'legacy') continue;
      if (u.daily && u.daily.length > 0) {
        for (const d of u.daily) {
          addUsage(d.date, u.cliTool, u.sessionId, d);
        }
        continue;
      }
    }

    // Attach per-tool breakdowns, sorted by cost desc, tie-break on cliTool
    // asc to match the aggregator's stable ordering. Drop all-zero tool rows.
    for (const [date, day] of dayMap) {
      const sessionIds = daySessionMap.get(date);
      if (sessionIds) {
        day.sessionIds = Array.from(sessionIds).sort((a, b) => a.localeCompare(b));
        day.sessionCount = day.sessionIds.length;
      }

      const toolMap = dayToolMap.get(date);
      if (!toolMap) continue;
      const rows = Array.from(toolMap.values()).filter(
        r => r.totalCost > 0 || r.inputTokens > 0 || r.outputTokens > 0
          || (r.reasoningTokens ?? 0) > 0 || r.cacheCreationTokens > 0 || r.cacheReadTokens > 0 || r.sessionCount > 0,
      );
      const toolSessionMap = dayToolSessionMap.get(date);
      for (const row of rows) {
        const ids = toolSessionMap?.get(row.cliTool);
        if (!ids) continue;
        row.sessionIds = Array.from(ids).sort((a, b) => a.localeCompare(b));
        row.sessionCount = row.sessionIds.length;
      }
      rows.sort((a, b) => {
        if (a.totalCost !== b.totalCost) return b.totalCost - a.totalCost;
        return a.cliTool.localeCompare(b.cliTool);
      });
      if (rows.length > 0) day.byCliTool = rows;
    }

    return Array.from(dayMap.values()).sort((a, b) => b.date.localeCompare(a.date));
  }

  private notifyUpdate(): void {
    this.callback?.(this.getAll());
  }

  stop(): void {
    this.stopped = true;
    this.nativeGeneration++;
    if (this.backfillTask) clearImmediate(this.backfillTask);
    this.backfillTask = null;
    if (this.nativePoll) clearInterval(this.nativePoll);
    this.nativePoll = null;
    this.nativeContexts.clear();
    this.nativeRefresh = null;
    if (this.rescanTimer) {
      clearInterval(this.rescanTimer);
      this.rescanTimer = null;
    }
    if (this.subagentTimer) {
      clearInterval(this.subagentTimer);
      this.subagentTimer = null;
    }
    for (const session of this.tracked.values()) {
      this.closeWatcher(session);
    }
    log.info('Usage service stopped');
  }

  dispose(): void {
    this.stop();
    this.tracked.clear();
  }
}

export const usageService = new UsageService();
