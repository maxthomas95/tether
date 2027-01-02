import fs from 'node:fs';
import path from 'node:path';
import type { SessionDailyUsage, SessionUsage, UsageModelBreakdown } from '../../shared/types';
import { calculateMessageCost, getModelPricingBasis } from '../usage/model-pricing';
import { mergeUsagePricingBasis } from '../../shared/types';
import { getGrokHome } from './transcripts';

/**
 * Grok Build 2.x writes token totals beside each conversation:
 *
 *   <grok home>/agent-host/sessions/<uuid>/usage.json
 *   <grok home>/agent-host/sessions/<uuid>/meta.json
 *
 * `grok usage <id>` prints the same JSON. This reader uses the file so usage
 * stays a passive side channel. `inputTokens` includes cache reads; Tether
 * stores the uncached remainder as input, the same split Claude uses.
 *
 * The file has no cost on the signed-in sessions checked with 2.0.31. When
 * `costUsdTicks` is present (10^10 ticks per USD), that amount is kept as
 * CLI-reported. Otherwise Tether prices the tokens from the LiteLLM table.
 */

const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_USAGE_BYTES = 2 * 1024 * 1024;
const MAX_TURNS = 10_000;
const COST_TICKS_PER_USD = 10_000_000_000;

export interface GrokUsageDiscovery {
  sessionId: string;
  workingDir: string;
  filePath: string;
}

interface TokenBucket {
  inputTokens: number;
  outputTokens: number;
  cachedReadTokens: number;
  cacheCreationTokens: number;
  reasoningTokens: number;
  model: string;
  costUsdTicks: number | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function finiteCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function readJson(filePath: string): unknown {
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size > MAX_USAGE_BYTES) throw new Error('Grok usage file is too large');
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function readBucket(value: unknown, fallbackModel: string): TokenBucket | null {
  const record = asRecord(value);
  if (!record) return null;
  const inputTokens = finiteCount(record.inputTokens);
  const outputTokens = finiteCount(record.outputTokens);
  if (inputTokens === null || outputTokens === null) return null;
  const model = typeof record.primaryModelId === 'string' && record.primaryModelId.trim()
    ? record.primaryModelId.trim()
    : fallbackModel;
  return {
    inputTokens,
    outputTokens,
    cachedReadTokens: finiteCount(record.cachedReadTokens) ?? 0,
    cacheCreationTokens: finiteCount(record.cacheCreationTokens) ?? 0,
    reasoningTokens: finiteCount(record.reasoningTokens) ?? 0,
    model,
    costUsdTicks: finiteCount(record.costUsdTicks),
  };
}

/**
 * Grok can report a cost for the whole turn and none per model. Spread the
 * unassigned part over those models by their estimated cost, so the models add
 * up to what Grok reported.
 */
function spreadReportedCost(buckets: TokenBucket[], totalTicks: number | null): TokenBucket[] {
  const unpriced = buckets.filter(bucket => bucket.costUsdTicks === null);
  if (totalTicks === null || unpriced.length === 0) return buckets;
  const assigned = buckets.reduce((sum, bucket) => sum + (bucket.costUsdTicks ?? 0), 0);
  const rest = Math.max(0, totalTicks - assigned);
  const estimated = unpriced.reduce((sum, bucket) => sum + priceBucket(bucket).cost, 0);
  return buckets.map(bucket => {
    if (bucket.costUsdTicks !== null) return bucket;
    const share = estimated > 0 ? priceBucket(bucket).cost / estimated : 1 / unpriced.length;
    return { ...bucket, costUsdTicks: rest * share };
  });
}

/** Prefer the per-model split when Grok records one; otherwise the turn total. */
function readModelBuckets(value: unknown, fallbackModel: string): TokenBucket[] {
  const record = asRecord(value);
  const usage = asRecord(record?.modelUsage);
  if (usage) {
    const buckets = Object.entries(usage).flatMap(([model, bucket]) => {
      const parsed = readBucket(bucket, model);
      return parsed ? [{ ...parsed, model: model.trim() || parsed.model }] : [];
    });
    if (buckets.length > 0) return spreadReportedCost(buckets, finiteCount(record?.costUsdTicks));
  }
  const single = readBucket(value, fallbackModel);
  return single ? [single] : [];
}

function readEffort(sessionDir: string): string | null {
  try {
    const lines = fs.readFileSync(path.join(sessionDir, 'grok-session-effort'), 'utf8')
      .split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const effort = lines.length >= 2 ? lines[1] : lines[0];
    return effort && !effort.includes(' ') ? effort : null;
  } catch {
    return null;
  }
}

/** Cache reads sit inside Grok's input total. Keep the uncached remainder as input. */
export function splitGrokInput(bucket: Pick<TokenBucket, 'inputTokens' | 'cachedReadTokens' | 'cacheCreationTokens'>): {
  inputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
} {
  const cached = bucket.cachedReadTokens + bucket.cacheCreationTokens;
  if (cached <= bucket.inputTokens) {
    return {
      inputTokens: bucket.inputTokens - cached,
      cacheReadTokens: bucket.cachedReadTokens,
      cacheCreationTokens: bucket.cacheCreationTokens,
    };
  }
  return {
    inputTokens: bucket.inputTokens,
    cacheReadTokens: bucket.cachedReadTokens,
    cacheCreationTokens: bucket.cacheCreationTokens,
  };
}

function utcDate(timestamp: string): string {
  const parsed = new Date(timestamp);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString().slice(0, 10) : parsed.toISOString().slice(0, 10);
}

function priceBucket(bucket: TokenBucket): { cost: number; reported: boolean; basis: UsageModelBreakdown['pricingBasis'] } {
  if (bucket.costUsdTicks !== null) {
    return { cost: bucket.costUsdTicks / COST_TICKS_PER_USD, reported: true, basis: undefined };
  }
  const split = splitGrokInput(bucket);
  return {
    cost: calculateMessageCost(bucket.model, split.inputTokens, bucket.outputTokens, split.cacheCreationTokens, 0, split.cacheReadTokens),
    reported: false,
    basis: getModelPricingBasis(bucket.model),
  };
}

function addModel(models: Map<string, UsageModelBreakdown>, bucket: TokenBucket, cost: number, basis: UsageModelBreakdown['pricingBasis']): void {
  const split = splitGrokInput(bucket);
  const current = models.get(bucket.model) ?? {
    model: bucket.model,
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    cacheCreationTokens: 0,
    cacheReadTokens: 0,
    cost: 0,
  };
  current.inputTokens += split.inputTokens;
  current.outputTokens += bucket.outputTokens;
  current.reasoningTokens = (current.reasoningTokens ?? 0) + bucket.reasoningTokens;
  current.cacheCreationTokens += split.cacheCreationTokens;
  current.cacheReadTokens += split.cacheReadTokens;
  current.cost += cost;
  current.pricingBasis = mergeUsagePricingBasis(current.pricingBasis, basis);
  models.set(bucket.model, current);
}

function addDay(
  days: Map<string, SessionDailyUsage>,
  date: string,
  bucket: TokenBucket,
  cost: number,
  basis: UsageModelBreakdown['pricingBasis'],
  countTurn: boolean,
): void {
  const split = splitGrokInput(bucket);
  const day = days.get(date) ?? {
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
  day.inputTokens += split.inputTokens;
  day.outputTokens += bucket.outputTokens;
  day.reasoningTokens = (day.reasoningTokens ?? 0) + bucket.reasoningTokens;
  day.cacheCreationTokens += split.cacheCreationTokens;
  day.cacheReadTokens += split.cacheReadTokens;
  day.totalCost += cost;
  if (countTurn) day.messageCount += 1;
  const models = new Map((day.models ?? []).map(model => [model.model, { ...model }]));
  addModel(models, bucket, cost, basis);
  day.models = [...models.values()];
  days.set(date, day);
}

export function grokUsagePath(sessionId: string, grokHome = getGrokHome()): string | null {
  if (!SESSION_ID_RE.test(sessionId)) return null;
  return path.join(grokHome, 'agent-host', 'sessions', sessionId, 'usage.json');
}

export function grokLastTurnSummaryPath(sessionId: string, grokHome = getGrokHome()): string | null {
  if (!SESSION_ID_RE.test(sessionId)) return null;
  return path.join(grokHome, 'agent-host', 'sessions', sessionId, 'grok-last-turn-summary');
}

function workingDirFromMeta(sessionDir: string): string | null {
  try {
    const meta = asRecord(readJson(path.join(sessionDir, 'meta.json')));
    const cwd = Array.isArray(meta?.workspacePaths) ? meta.workspacePaths[0] : undefined;
    return typeof cwd === 'string' && cwd ? cwd : null;
  } catch {
    return null;
  }
}

/** Local Grok conversations that already have a usage file. */
export function scanGrokUsageSessions(grokHome = getGrokHome()): GrokUsageDiscovery[] {
  const root = path.join(grokHome, 'agent-host', 'sessions');
  let names: string[] = [];
  try {
    names = fs.readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
  } catch {
    return [];
  }
  const found: GrokUsageDiscovery[] = [];
  for (const sessionId of names) {
    if (!SESSION_ID_RE.test(sessionId)) continue;
    const filePath = path.join(root, sessionId, 'usage.json');
    if (!fs.existsSync(filePath)) continue;
    const workingDir = workingDirFromMeta(path.join(root, sessionId));
    if (!workingDir) continue;
    found.push({ sessionId, workingDir, filePath });
  }
  return found;
}

interface TurnRollup {
  models: Map<string, UsageModelBreakdown>;
  days: Map<string, SessionDailyUsage>;
  /** Every amount added so far came from Grok, none from the price table. */
  reported: boolean;
  firstMessageAt: string | null;
  lastMessageAt: string | null;
  messageCount: number;
}

function applyTurn(rollup: TurnRollup, buckets: TokenBucket[], endedAt: string | null): void {
  if (buckets.length === 0) return;
  rollup.messageCount += 1;
  for (const bucket of buckets) {
    const priced = priceBucket(bucket);
    rollup.reported = rollup.reported && priced.reported;
    addModel(rollup.models, bucket, priced.cost, priced.basis);
    if (endedAt) addDay(rollup.days, utcDate(endedAt), bucket, priced.cost, priced.basis, bucket === buckets[0]);
  }
  if (!endedAt) return;
  if (!rollup.firstMessageAt || endedAt < rollup.firstMessageAt) rollup.firstMessageAt = endedAt;
  if (!rollup.lastMessageAt || endedAt > rollup.lastMessageAt) rollup.lastMessageAt = endedAt;
}

function rollupTurns(session: TokenBucket, sessionRecord: unknown, turns: unknown[], updatedAt: string | null): TurnRollup {
  const rollup: TurnRollup = {
    models: new Map(),
    days: new Map(),
    reported: true,
    firstMessageAt: null,
    lastMessageAt: null,
    messageCount: 0,
  };
  if (turns.length === 0) {
    applyTurn(rollup, readModelBuckets(sessionRecord, session.model), updatedAt);
    return rollup;
  }
  for (const turn of turns) {
    const record = asRecord(turn);
    applyTurn(rollup, readModelBuckets(record, session.model), typeof record?.endedAt === 'string' ? record.endedAt : null);
  }
  return rollup;
}

export function parseGrokUsageJson(
  raw: string,
  sessionId: string,
  workingDir: string,
  effort: string | null = null,
): SessionUsage | null {
  let parsedUnknown: unknown;
  try { parsedUnknown = JSON.parse(raw); } catch { return null; }
  const parsed = asRecord(parsedUnknown);
  if (parsed?.sessionId !== sessionId) return null;
  const session = readBucket(parsed.session, 'unknown');
  if (!session) return null;

  const turns = Array.isArray(parsed.turns) ? parsed.turns : [];
  if (turns.length > MAX_TURNS) throw new Error('Grok usage file has too many turns');

  const updatedAt = typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null;
  const rollup = rollupTurns(session, parsed.session, turns, updatedAt);
  const split = splitGrokInput(session);
  const sessionPrice = priceBucket(session);
  const modelList = [...rollup.models.values()];
  // The total and its label describe the same amounts: the ones listed per model.
  const totalCost = modelList.length > 0 ? modelList.reduce((sum, model) => sum + model.cost, 0) : sessionPrice.cost;
  const reported = modelList.length > 0 ? rollup.reported : sessionPrice.reported;

  return {
    sessionId,
    cliTool: 'grok',
    usageSource: 'grok',
    costSource: reported ? 'reported' : 'estimated',
    collectionStatus: 'available',
    workingDir,
    inputTokens: split.inputTokens,
    outputTokens: session.outputTokens,
    reasoningTokens: session.reasoningTokens,
    cacheCreationTokens: split.cacheCreationTokens,
    cacheReadTokens: split.cacheReadTokens,
    totalCost,
    models: modelList.length > 0 ? modelList : [{
      model: session.model,
      pricingBasis: sessionPrice.basis,
      inputTokens: split.inputTokens,
      outputTokens: session.outputTokens,
      reasoningTokens: session.reasoningTokens,
      cacheCreationTokens: split.cacheCreationTokens,
      cacheReadTokens: split.cacheReadTokens,
      cost: sessionPrice.cost,
    }],
    daily: [...rollup.days.values()].sort((a, b) => a.date.localeCompare(b.date)),
    dayTiming: rollup.days.size > 0 ? 'event' : 'snapshot',
    contextUsedTokens: null,
    observedAt: updatedAt ?? rollup.lastMessageAt,
    currentModel: session.model === 'unknown' ? null : session.model,
    currentReasoningEffort: effort,
    contextWindowTokens: null,
    messageCount: finiteCount(asRecord(parsed.session)?.turnCount) ?? rollup.messageCount,
    firstMessageAt: rollup.firstMessageAt,
    lastMessageAt: rollup.lastMessageAt,
    parsedByteOffset: 0,
  };
}

export function readGrokSessionUsage(
  sessionId: string,
  workingDir: string,
  grokHome = getGrokHome(),
): SessionUsage | null {
  const filePath = grokUsagePath(sessionId, grokHome);
  if (!filePath || !fs.existsSync(filePath)) return null;
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size > MAX_USAGE_BYTES) throw new Error('Grok usage file is too large');
  const sessionDir = path.dirname(filePath);
  return parseGrokUsageJson(fs.readFileSync(filePath, 'utf8'), sessionId, workingDir, readEffort(sessionDir));
}
