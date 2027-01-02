import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { calculateKnownModelCost } from '../usage/model-pricing';
import type { ParsedMessage } from '../usage/jsonl-parser';
import { getAntigravityHome } from './transcripts';

const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_READ_BYTES = 16 * 1024 * 1024;
const MAX_CHILD_DEPTH = 4;

export interface AntigravityParseResult {
  messages: ParsedMessage[];
  newByteOffset: number;
  lastResponseKey: string | null;
  lastContextUsedTokens: number | null;
  currentModel: string | null;
  observedAt: string | null;
}

export interface DiscoveredAntigravityTranscript {
  sessionId: string;
  workingDir: string;
  filePath: string;
  size: number;
}

export interface AntigravitySubagentCursor {
  offset: number;
  lastResponseKey: string | null;
}

export type AntigravitySubagentCursors = Record<string, AntigravitySubagentCursor>;

export interface AntigravitySubagentUsageRead {
  messages: ParsedMessage[];
  cursors: AntigravitySubagentCursors;
  advanced: boolean;
  rewritten: boolean;
}

interface RawStep {
  step_index?: unknown;
  type?: unknown;
  model?: unknown;
  input_tokens?: unknown;
  cache_read_tokens?: unknown;
  output_tokens?: unknown;
  response_id?: unknown;
  created_at?: unknown;
}

function nonNegativeInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

/**
 * Resolve the JSONL transcript log for an Antigravity conversation.
 * Prefers `transcript_full.jsonl` (which includes `response_id` for dedup)
 * and falls back to `transcript.jsonl` when only the compact log exists.
 */
export function antigravityTranscriptFilePath(sessionId: string, home = getAntigravityHome()): string | null {
  if (!SESSION_ID_RE.test(sessionId)) return null;
  const logsDir = path.join(home, 'brain', sessionId, '.system_generated', 'logs');
  const full = path.join(logsDir, 'transcript_full.jsonl');
  if (fs.existsSync(full)) return full;
  const compact = path.join(logsDir, 'transcript.jsonl');
  if (fs.existsSync(compact)) return compact;
  return full;
}

function stepResponseKey(entry: RawStep): string | null {
  if (typeof entry.response_id === 'string' && entry.response_id.trim()) return `resp:${entry.response_id.trim()}`;
  if (typeof entry.step_index === 'number' && Number.isFinite(entry.step_index)) return `step:${entry.step_index}`;
  return null;
}

function parseStepLine(line: string, seen: Set<string>): {
  message: ParsedMessage;
  responseKey: string | null;
  contextUsed: number;
} | null {
  let entry: RawStep;
  try {
    entry = JSON.parse(line) as RawStep;
  } catch {
    return null;
  }
  if (!entry || entry.type !== 'PLANNER_RESPONSE') return null;
  if (typeof entry.model !== 'string' || !entry.model.trim()) return null;

  const hasTokenField = typeof entry.input_tokens === 'number'
    || typeof entry.output_tokens === 'number'
    || typeof entry.cache_read_tokens === 'number';
  if (!hasTokenField) return null;

  const responseKey = stepResponseKey(entry);
  if (responseKey && seen.has(responseKey)) return null;
  if (responseKey) seen.add(responseKey);

  // Verified on Antigravity CLI 1.6.7: `input_tokens` is uncached input and
  // `cache_read_tokens` is non-overlapping cached input from prior steps.
  const inputTokens = nonNegativeInt(entry.input_tokens);
  const cacheReadTokens = nonNegativeInt(entry.cache_read_tokens);
  const outputTokens = nonNegativeInt(entry.output_tokens);
  const model = entry.model.trim();
  const timestamp = typeof entry.created_at === 'string' && entry.created_at.trim()
    ? entry.created_at.trim()
    : new Date().toISOString();

  const { cost, pricingBasis } = calculateKnownModelCost(model, inputTokens, outputTokens, 0, 0, cacheReadTokens);

  return {
    responseKey,
    contextUsed: inputTokens + cacheReadTokens,
    message: {
      model,
      pricingBasis,
      inputTokens,
      outputTokens,
      cacheCreation5m: 0,
      cacheCreation1h: 0,
      cacheReadTokens,
      timestamp,
      cost,
    },
  };
}

/**
 * Parse complete newline-delimited `PLANNER_RESPONSE` JSONL records (used by
 * both local incremental reads and sanitized remote probe chunks).
 */
export function parseAntigravityUsageText(
  text: string,
  priorResponseKey: string | null = null,
): Omit<AntigravityParseResult, 'newByteOffset'> {
  const seen = new Set<string>(priorResponseKey ? [priorResponseKey] : []);
  const messages: ParsedMessage[] = [];
  let lastResponseKey = priorResponseKey;
  let lastContextUsedTokens: number | null = null;
  let currentModel: string | null = null;
  let observedAt: string | null = null;

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const parsed = parseStepLine(line, seen);
    if (!parsed) continue;
    messages.push(parsed.message);
    if (parsed.responseKey) lastResponseKey = parsed.responseKey;
    lastContextUsedTokens = parsed.contextUsed;
    currentModel = parsed.message.model;
    observedAt = parsed.message.timestamp;
  }

  return { messages, lastResponseKey, lastContextUsedTokens, currentModel, observedAt };
}

/**
 * Incrementally read `PLANNER_RESPONSE` usage records from an Antigravity
 * transcript JSONL starting at `startOffset`. Stops before any trailing partial
 * line so active writes never corrupt the cursor.
 */
export function parseAntigravityJsonl(
  filePath: string,
  startOffset: number,
  priorResponseKey: string | null = null,
): AntigravityParseResult {
  const empty: AntigravityParseResult = {
    messages: [],
    newByteOffset: startOffset,
    lastResponseKey: priorResponseKey,
    lastContextUsedTokens: null,
    currentModel: null,
    observedAt: null,
  };

  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size <= startOffset) return empty;

    const toRead = Math.min(stat.size - startOffset, MAX_READ_BYTES);
    const buffer = Buffer.alloc(toRead);
    const bytesRead = fs.readSync(fd, buffer, 0, toRead, startOffset);
    if (bytesRead <= 0) return empty;

    const lastNewline = buffer.lastIndexOf(0x0a, bytesRead - 1);
    if (lastNewline < 0) return empty;

    const complete = buffer.subarray(0, lastNewline).toString('utf8');
    const newByteOffset = startOffset + lastNewline + 1;
    return { ...parseAntigravityUsageText(complete, priorResponseKey), newByteOffset };
  } catch {
    return empty;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch { /* already closed */ }
    }
  }
}

function firstWorkspaceDir(workspaceUris: unknown): string {
  if (typeof workspaceUris !== 'string') return '';
  try {
    const parsed: unknown = JSON.parse(workspaceUris);
    if (!Array.isArray(parsed)) return '';
    for (const uri of parsed) {
      if (typeof uri !== 'string') continue;
      try { return fileURLToPath(uri); } catch { /* skip non-file URI */ }
    }
  } catch {
    return '';
  }
  return '';
}

function openSummariesReadOnly(home: string): import('node:sqlite').DatabaseSync | null {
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

/** Discover top-level local Antigravity conversations that have a JSONL log on disk. */
export function scanAllAntigravityTranscripts(home = getAntigravityHome()): DiscoveredAntigravityTranscript[] {
  const db = openSummariesReadOnly(home);
  if (!db) return [];
  try {
    const rows = db.prepare(`
      SELECT conversation_id, workspace_uris
      FROM conversation_summaries
      WHERE parent_conversation_id = '' AND step_count > 0
    `).all() as Array<{ conversation_id?: unknown; workspace_uris?: unknown }>;

    const found: DiscoveredAntigravityTranscript[] = [];
    for (const row of rows) {
      const id = row.conversation_id;
      if (typeof id !== 'string' || !SESSION_ID_RE.test(id)) continue;
      const filePath = antigravityTranscriptFilePath(id, home);
      if (!filePath) continue;
      try {
        const stat = fs.statSync(filePath);
        if (!stat.isFile()) continue;
        found.push({
          sessionId: id,
          workingDir: firstWorkspaceDir(row.workspace_uris),
          filePath,
          size: stat.size,
        });
      } catch {
        // Conversation summary exists without a readable JSONL log yet.
      }
    }
    return found;
  } catch {
    return [];
  } finally {
    try { db.close(); } catch { /* already closed */ }
  }
}

/** Collect all descendant conversation IDs of `parentSessionId` from `conversation_parents`. */
export function findAntigravityDescendantIds(parentSessionId: string, home = getAntigravityHome()): string[] {
  if (!SESSION_ID_RE.test(parentSessionId)) return [];
  const db = openSummariesReadOnly(home);
  if (!db) return [];
  try {
    const query = db.prepare('SELECT conversation_id FROM conversation_parents WHERE parent_id = ?');
    const seen = new Set<string>([parentSessionId]);
    const found: string[] = [];
    let frontier = [parentSessionId];

    for (let depth = 0; depth < MAX_CHILD_DEPTH && frontier.length > 0; depth++) {
      const nextFrontier: string[] = [];
      for (const parent of frontier) {
        const rows = query.all(parent) as Array<{ conversation_id?: unknown }>;
        for (const row of rows) {
          const childId = row.conversation_id;
          if (typeof childId !== 'string' || !SESSION_ID_RE.test(childId) || seen.has(childId)) continue;
          seen.add(childId);
          found.push(childId);
          nextFrontier.push(childId);
        }
      }
      frontier = nextFrontier;
    }
    return found;
  } catch {
    return [];
  } finally {
    try { db.close(); } catch { /* already closed */ }
  }
}

/** Read incremental usage added by an Antigravity session's child conversations. */
export function readAntigravitySubagentUsage(
  parentSessionId: string,
  cursors: AntigravitySubagentCursors,
  home = getAntigravityHome(),
): AntigravitySubagentUsageRead {
  const childIds = findAntigravityDescendantIds(parentSessionId, home);
  if (childIds.length === 0) return { messages: [], cursors, advanced: false, rewritten: false };

  const next: AntigravitySubagentCursors = { ...cursors };
  const messages: ParsedMessage[] = [];
  let advanced = false;

  for (const childId of childIds) {
    const file = antigravityTranscriptFilePath(childId, home);
    if (!file) continue;
    const cursor = cursors[childId] ?? { offset: 0, lastResponseKey: null };
    let size: number;
    try {
      size = fs.statSync(file).size;
    } catch {
      continue;
    }
    if (size < cursor.offset) return { messages: [], cursors, advanced: false, rewritten: true };
    if (size === cursor.offset) continue;
    const result = parseAntigravityJsonl(file, cursor.offset, cursor.lastResponseKey);
    if (result.newByteOffset === cursor.offset) continue;
    next[childId] = { offset: result.newByteOffset, lastResponseKey: result.lastResponseKey };
    messages.push(...result.messages);
    advanced = true;
  }

  return { messages, cursors: next, advanced, rewritten: false };
}
