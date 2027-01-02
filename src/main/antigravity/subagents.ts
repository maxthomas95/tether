import fs from 'node:fs';
import path from 'node:path';
import type {
  ChildAgentInfo,
  ChildAgentList,
  ChildAgentTokens,
  ChildAgentTranscript,
  ChildTranscriptEntry,
} from '../../shared/child-agents';
import { EMPTY_CHILD_AGENT_LIST } from '../../shared/child-agents';
import { getAntigravityHome } from './transcripts';
import { antigravityTranscriptFilePath } from './usage-reader';

const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DEPTH = 4;
const MAX_LISTED = 64;
const MAX_TRANSCRIPT_BYTES = 4 * 1024 * 1024;
const MAX_ENTRIES = 500;
const MAX_RESULT_CHARS = 200_000;
const MAX_SUMMARY_CHARS = 180;

interface SummaryRow {
  conversation_id?: unknown;
  title?: unknown;
  preview?: unknown;
  last_modified_time?: unknown;
  status?: unknown;
  agent_name?: unknown;
  not_fully_idle?: unknown;
  killed?: unknown;
}

interface RawStep {
  step_index?: unknown;
  type?: unknown;
  source?: unknown;
  status?: unknown;
  created_at?: unknown;
  content?: unknown;
  model?: unknown;
  input_tokens?: unknown;
  cache_read_tokens?: unknown;
  output_tokens?: unknown;
  response_id?: unknown;
  tool_calls?: unknown;
}

interface RawToolCall {
  name?: unknown;
  args?: unknown;
}

function parseIso(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return new Date(0).toISOString();
  const normalized = raw.includes('T') ? raw : raw.replace(' ', 'T');
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? new Date(0).toISOString() : new Date(ms).toISOString();
}

function nonNegativeInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function truncateText(text: string, max: number): { value: string; truncated: boolean } {
  if (text.length <= max) return { value: text, truncated: false };
  return { value: text.slice(0, max), truncated: true };
}

function summarizeToolArgs(args: unknown): string {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return '';
  const obj = args as Record<string, unknown>;
  const preferredKeys = ['Path', 'path', 'CommandLine', 'command', 'Query', 'query', 'Pattern', 'pattern', 'Prompt', 'prompt', 'Role', 'Url', 'url'];
  for (const key of preferredKeys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) {
      const compact = val.replace(/\s+/g, ' ').trim();
      return compact.length > MAX_SUMMARY_CHARS ? `${compact.slice(0, MAX_SUMMARY_CHARS)}…` : compact;
    }
  }
  return '';
}

function isRunningRow(row: SummaryRow): boolean {
  if (row.killed === 1 || row.killed === true) return false;
  if (row.not_fully_idle === 1 || row.not_fully_idle === true) return true;
  return typeof row.status === 'string' && row.status.toUpperCase().includes('RUNNING');
}

function parseStepLine(rawLine: string): RawStep | null {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as RawStep;
  } catch {
    return null;
  }
}

function readBoundedText(filePath: string | null, fromTail: boolean): { text: string; truncated: boolean } | null {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    const readLen = Math.min(stat.size, MAX_TRANSCRIPT_BYTES);
    const offset = fromTail ? Math.max(0, stat.size - readLen) : 0;
    const buf = Buffer.alloc(readLen);
    const fd = fs.openSync(filePath, 'r');
    try {
      const n = fs.readSync(fd, buf, 0, readLen, offset);
      return { text: buf.subarray(0, n).toString('utf8'), truncated: offset > 0 || stat.size > readLen };
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function stepDedupKey(step: RawStep): string | null {
  const responseId = nonEmptyString(step.response_id);
  if (responseId) return `r:${responseId}`;
  if (typeof step.step_index === 'number') return `s:${step.step_index}`;
  return null;
}

function accumulatePlannerStep(
  step: RawStep,
  seenResponses: Set<string>,
  tokens: ChildAgentTokens,
): string | undefined {
  if (step.type !== 'PLANNER_RESPONSE') return undefined;
  const model = nonEmptyString(step.model);
  const key = stepDedupKey(step);
  if (key && seenResponses.has(key)) return model;
  if (key) seenResponses.add(key);
  tokens.input += nonNegativeInt(step.input_tokens);
  tokens.output += nonNegativeInt(step.output_tokens);
  tokens.cacheRead += nonNegativeInt(step.cache_read_tokens);
  return model;
}

function summarizeChildTranscriptMeta(filePath: string | null): {
  tokens: ChildAgentTokens;
  model?: string;
  startedAt?: string;
  lastActivityAt?: string;
} {
  const tokens: ChildAgentTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const file = readBoundedText(filePath, false);
  if (!file) return { tokens };

  const seenResponses = new Set<string>();
  let model: string | undefined;
  let startedAt: string | undefined;
  let lastActivityAt: string | undefined;

  for (const line of file.text.split('\n')) {
    const step = parseStepLine(line);
    if (!step) continue;
    const at = nonEmptyString(step.created_at);
    if (at) {
      startedAt ??= at;
      lastActivityAt = at;
    }
    model = accumulatePlannerStep(step, seenResponses, tokens) ?? model;
  }

  return { tokens, model, startedAt, lastActivityAt };
}

function openSummariesDb(home: string): import('node:sqlite').DatabaseSync | null {
  const file = path.join(home, 'conversation_summaries.db');
  if (!fs.existsSync(file)) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
    return new DatabaseSync(file, { readOnly: true });
  } catch {
    return null;
  }
}

/**
 * List child conversations spawned by an Antigravity session using its
 * read-only `conversation_parents` and `conversation_summaries` tables.
 */
export function listAntigravitySubagents(parentSessionId: string, home = getAntigravityHome()): ChildAgentList {
  if (!SESSION_ID_RE.test(parentSessionId)) return EMPTY_CHILD_AGENT_LIST;
  const db = openSummariesDb(home);
  if (!db) return EMPTY_CHILD_AGENT_LIST;

  try {
    const childQuery = db.prepare('SELECT conversation_id FROM conversation_parents WHERE parent_id = ?');
    const summaryQuery = db.prepare(`
      SELECT conversation_id, title, preview, last_modified_time, status, agent_name, not_fully_idle, killed
      FROM conversation_summaries
      WHERE conversation_id = ?
    `);

    const visited = new Set<string>([parentSessionId]);
    const collected: ChildAgentInfo[] = [];

    const walk = (parentId: string, depth: number) => {
      if (depth > MAX_DEPTH) return;
      const rows = childQuery.all(parentId) as Array<{ conversation_id?: unknown }>;
      const children: ChildAgentInfo[] = [];

      for (const row of rows) {
        const childId = row.conversation_id;
        if (typeof childId !== 'string' || !SESSION_ID_RE.test(childId) || visited.has(childId)) continue;
        visited.add(childId);

        const summary = (summaryQuery.get(childId) as SummaryRow | undefined) ?? {};
        const filePath = antigravityTranscriptFilePath(childId, home);
        const meta = summarizeChildTranscriptMeta(filePath);
        const modifiedIso = parseIso(summary.last_modified_time);
        const agentType = typeof summary.agent_name === 'string' && summary.agent_name.trim()
          ? summary.agent_name.trim()
          : 'subagent';
        const description = (typeof summary.title === 'string' && summary.title.trim())
          || (typeof summary.preview === 'string' && summary.preview.trim())
          || '';

        children.push({
          source: 'antigravity-subagent',
          id: childId,
          agentType,
          description: description.slice(0, MAX_SUMMARY_CHARS),
          model: meta.model,
          background: false,
          depth,
          parentId: parentId === parentSessionId ? undefined : parentId,
          state: isRunningRow(summary) ? 'running' : 'done',
          startedAt: meta.startedAt ?? modifiedIso,
          lastActivityAt: meta.lastActivityAt ?? modifiedIso,
          tokens: meta.tokens,
        });
      }

      children.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
      for (const child of children) {
        collected.push(child);
        walk(child.id, depth + 1);
      }
    };

    walk(parentSessionId, 1);
    return {
      agents: collected.slice(0, MAX_LISTED),
      total: collected.length,
    };
  } catch {
    return EMPTY_CHILD_AGENT_LIST;
  } finally {
    try { db.close(); } catch { /* already closed */ }
  }
}

function appendPlannerEntries(step: RawStep, entries: ChildTranscriptEntry[]): string | null {
  let text: string | null = null;
  if (typeof step.content === 'string' && step.content.trim()) {
    text = step.content.trim();
    entries.push({ kind: 'text', text });
  }
  if (Array.isArray(step.tool_calls)) {
    for (const rawTool of step.tool_calls as RawToolCall[]) {
      if (!rawTool || typeof rawTool !== 'object' || typeof rawTool.name !== 'string') continue;
      entries.push({
        kind: 'tool',
        name: rawTool.name,
        summary: summarizeToolArgs(rawTool.args),
      });
    }
  }
  return text;
}

function extractTranscriptEntries(text: string): {
  prompt: string | null;
  entries: ChildTranscriptEntry[];
  lastAssistantTextIndex: number;
} {
  let prompt: string | null = null;
  const entries: ChildTranscriptEntry[] = [];
  let lastAssistantTextIndex = -1;

  for (const rawLine of text.split('\n')) {
    const step = parseStepLine(rawLine);
    if (!step) continue;
    if (prompt === null && step.type === 'USER_INPUT' && typeof step.content === 'string' && step.content.trim()) {
      prompt = step.content.trim();
      continue;
    }
    if (step.type === 'PLANNER_RESPONSE') {
      const beforeCount = entries.length;
      if (appendPlannerEntries(step, entries) !== null) lastAssistantTextIndex = beforeCount;
    }
  }
  return { prompt, entries, lastAssistantTextIndex };
}

/** Build a bounded child-agent transcript digest from raw Antigravity JSONL text. */
export function parseAntigravityChildTranscriptText(
  agent: ChildAgentInfo,
  text: string,
  initialTruncated: boolean,
): ChildAgentTranscript {
  const { prompt, entries, lastAssistantTextIndex } = extractTranscriptEntries(text);
  let truncated = initialTruncated;

  let result: string | null = null;
  let resultTruncated: boolean | undefined;
  if (agent.state === 'done' && lastAssistantTextIndex >= 0) {
    const finalEntry = entries[lastAssistantTextIndex];
    if (finalEntry?.kind === 'text') {
      const capped = truncateText(finalEntry.text, MAX_RESULT_CHARS);
      result = capped.value;
      resultTruncated = capped.truncated || undefined;
      entries.splice(lastAssistantTextIndex, 1);
    }
  }

  const trimmedEntries = entries.length > MAX_ENTRIES ? entries.slice(-MAX_ENTRIES) : entries;
  if (entries.length > MAX_ENTRIES) truncated = true;

  return {
    agent,
    prompt,
    entries: trimmedEntries,
    result,
    resultTruncated,
    truncated,
  };
}

/** Read a bounded digest of an Antigravity child conversation for the docked viewer. */
export function readAntigravityChildTranscript(
  agent: ChildAgentInfo,
  home = getAntigravityHome(),
): ChildAgentTranscript | null {
  const file = readBoundedText(antigravityTranscriptFilePath(agent.id, home), true);
  if (!file) return null;
  return parseAntigravityChildTranscriptText(agent, file.text, file.truncated);
}
