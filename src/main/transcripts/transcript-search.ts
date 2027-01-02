import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliToolId, SessionUsage } from '../../shared/types';
import type {
  TranscriptPreview,
  TranscriptPreviewEntry,
  TranscriptSearchHit,
  TranscriptSearchResult,
} from '../../shared/workflows';
import { antigravityTranscriptFilePath } from '../antigravity/usage-reader';
import { antigravityTranscriptExists, getAntigravityHome } from '../antigravity/transcripts';
import {
  readTranscriptCwd,
  scanAllTranscripts,
  transcriptPath,
  type DiscoveredTranscript,
} from '../claude/transcripts';
import {
  scanAllCodexTranscripts,
  type DiscoveredCodexTranscript,
} from '../codex/transcripts';
import { usageService } from '../usage/usage-service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_PREFIX_TOKEN_RE = /^[\p{L}\p{N}_-]{2,}$/u;
const MAX_FILES_PER_CLI = 60;
const MAX_READ_BYTES = 512 * 1024;
const SEARCH_BUDGET_MS = 1_200;
const MAX_TOTAL_HITS = 30;
const MAX_SNIPPET_CHARS = 150;
const MAX_PREVIEW_ENTRIES = 40;
const MAX_PREVIEW_ENTRY_CHARS = 2_000;
const MAX_PREVIEW_FILE_BYTES = 4 * 1024 * 1024;

export interface TranscriptSearchDeps {
  antigravityHome?: string;
  scanClaude?: () => DiscoveredTranscript[];
  scanCodex?: () => DiscoveredCodexTranscript[];
  getSessionUsage?: (sessionId: string) => SessionUsage | null;
  now?: () => number;
  budgetMs?: number;
  maxFilesPerCli?: number;
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function truncateText(text: string, maxChars: number): string {
  const clean = normalizeWhitespace(text);
  return clean.length > maxChars ? `${clean.slice(0, maxChars - 1)}…` : clean;
}

function clipPreviewText(text: string): { text: string; truncated: boolean } {
  const trimmed = text.trim();
  if (trimmed.length <= MAX_PREVIEW_ENTRY_CHARS) {
    return { text: trimmed, truncated: false };
  }
  return {
    text: `${trimmed.slice(0, MAX_PREVIEW_ENTRY_CHARS - 1)}…`,
    truncated: true,
  };
}

function readBoundedUtf8(filePath: string, maxBytes: number): { text: string; truncated: boolean } | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return null;
    const toRead = Math.min(stat.size, maxBytes);
    if (toRead <= 0) return { text: '', truncated: false };
    const buffer = Buffer.alloc(toRead);
    const bytesRead = fs.readSync(fd, buffer, 0, toRead, 0);
    return {
      text: buffer.subarray(0, bytesRead).toString('utf8'),
      truncated: stat.size > toRead,
    };
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch { /* already closed */ }
    }
  }
}

export function buildFtsMatchQuery(rawQuery: string): string {
  const tokens = rawQuery
    .trim()
    .split(/\s+/)
    .map(token => token.replaceAll('"', '').trim())
    .filter(Boolean);
  if (tokens.length === 0) return '';
  return tokens
    .map((token, index) => {
      const quoted = `"${token}"`;
      const isLast = index === tokens.length - 1;
      return isLast && SAFE_PREFIX_TOKEN_RE.test(token) ? `${quoted}*` : quoted;
    })
    .join(' ');
}

function parseAntigravityIso(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return new Date(0).toISOString();
  const parsed = Date.parse(value.replace(' ', 'T'));
  return Number.isNaN(parsed) ? new Date(0).toISOString() : new Date(parsed).toISOString();
}

function firstWorkspaceDir(workspaceUris: unknown): string {
  if (typeof workspaceUris !== 'string') return '';
  try {
    const parsed: unknown = JSON.parse(workspaceUris);
    if (!Array.isArray(parsed)) return '';
    for (const uri of parsed) {
      if (typeof uri !== 'string') continue;
      try { return fileURLToPath(uri); } catch { /* ignore non-file URI */ }
    }
  } catch {
    return '';
  }
  return '';
}

function makeCenteredSnippet(texts: readonly string[], terms: readonly string[]): string {
  for (const raw of texts) {
    const clean = normalizeWhitespace(raw);
    if (!clean) continue;
    const lower = clean.toLowerCase();
    const matchIndex = terms.length > 0
      ? terms.map(term => lower.indexOf(term)).find(idx => idx >= 0) ?? -1
      : 0;
    if (matchIndex < 0) continue;
    if (clean.length <= MAX_SNIPPET_CHARS) return clean;
    const start = Math.max(0, matchIndex - 45);
    const end = Math.min(clean.length, start + MAX_SNIPPET_CHARS);
    const prefix = start > 0 ? '…' : '';
    const suffix = end < clean.length ? '…' : '';
    return `${prefix}${clean.slice(start, end).trim()}${suffix}`;
  }
  const fallback = texts.find(t => normalizeWhitespace(t).length > 0) ?? '';
  return truncateText(fallback, MAX_SNIPPET_CHARS);
}

function openAntigravityDb(home: string): import('node:sqlite').DatabaseSync | null {
  const dbPath = path.join(home, 'conversation_summaries.db');
  if (!fs.existsSync(dbPath)) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
    return new DatabaseSync(dbPath, { readOnly: true });
  } catch {
    return null;
  }
}

function searchAntigravity(query: string, home: string): TranscriptSearchHit[] {
  const db = openAntigravityDb(home);
  if (!db) return [];
  try {
    const ftsQuery = buildFtsMatchQuery(query);
    const rows = ftsQuery
      ? (db.prepare(`
          SELECT f.conversation_id, s.title, s.preview, s.workspace_uris, s.last_modified_time,
                 snippet(conversations_fts, -1, '', '', '…', 22) AS snip
          FROM conversations_fts f
          JOIN conversation_summaries s ON s.conversation_id = f.conversation_id
          WHERE conversations_fts MATCH ? AND s.parent_conversation_id = '' AND s.step_count > 0
          ORDER BY bm25(conversations_fts) ASC, s.last_modified_time DESC
          LIMIT 40
        `).all(ftsQuery) as Array<Record<string, unknown>>)
      : (db.prepare(`
          SELECT conversation_id, title, preview, workspace_uris, last_modified_time, preview AS snip
          FROM conversation_summaries
          WHERE parent_conversation_id = '' AND step_count > 0
          ORDER BY last_modified_time DESC
          LIMIT 20
        `).all() as Array<Record<string, unknown>>);

    const seen = new Set<string>();
    const hits: TranscriptSearchHit[] = [];
    for (const row of rows) {
      const id = row.conversation_id;
      if (typeof id !== 'string' || !UUID_RE.test(id) || seen.has(id)) continue;
      if (!antigravityTranscriptExists(id, home)) continue;
      seen.add(id);
      const title = truncateText(String(row.title || row.preview || 'Antigravity conversation'), 100);
      const snippet = truncateText(String(row.snip || row.preview || row.title || ''), MAX_SNIPPET_CHARS);
      hits.push({
        cliTool: 'antigravity',
        sessionId: id,
        workingDir: firstWorkspaceDir(row.workspace_uris),
        title,
        snippet,
        updatedAt: parseAntigravityIso(row.last_modified_time),
        source: 'fts5',
      });
    }
    return hits;
  } catch {
    return [];
  } finally {
    try { db.close(); } catch { /* already closed */ }
  }
}

function extractClaudeTextContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    const typed = block as { type?: unknown; text?: unknown };
    if (typed.type === 'text' && typeof typed.text === 'string') {
      parts.push(typed.text);
    }
  }
  return parts.join('\n');
}

function parseClaudeLine(line: string): { cwd?: string; entry?: TranscriptPreviewEntry } | null {
  if (!line.startsWith('{')) return null;
  let parsed: {
    type?: unknown;
    cwd?: unknown;
    timestamp?: unknown;
    message?: { role?: unknown; content?: unknown };
  };
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  const cwd = typeof parsed.cwd === 'string' && parsed.cwd.trim() ? parsed.cwd.trim() : undefined;
  if (parsed.type !== 'user' && parsed.type !== 'assistant') {
    return cwd ? { cwd } : null;
  }
  const extracted = extractClaudeTextContent(parsed.message?.content).trim();
  if (!extracted) return cwd ? { cwd } : null;
  return {
    cwd,
    entry: {
      role: parsed.type,
      text: extracted,
      timestamp: typeof parsed.timestamp === 'string' ? parsed.timestamp : undefined,
    },
  };
}

function parseClaudeEntries(text: string): {
  cwd: string;
  title: string;
  entries: TranscriptPreviewEntry[];
} {
  let cwd = '';
  let title = '';
  const entries: TranscriptPreviewEntry[] = [];
  for (const line of text.split('\n')) {
    const parsed = parseClaudeLine(line);
    if (!parsed) continue;
    if (!cwd && parsed.cwd) cwd = parsed.cwd;
    if (!parsed.entry) continue;
    if (!title && parsed.entry.role === 'user') title = truncateText(parsed.entry.text, 100);
    entries.push(parsed.entry);
  }
  return { cwd, title, entries };
}

function matchesAllTerms(haystack: string, terms: readonly string[]): boolean {
  if (terms.length === 0) return true;
  const lower = haystack.toLowerCase();
  return terms.every(term => lower.includes(term));
}

function scanClaudeFile(file: DiscoveredTranscript, terms: readonly string[]): TranscriptSearchHit | null {
  const read = readBoundedUtf8(file.filePath, terms.length === 0 ? 32 * 1024 : MAX_READ_BYTES);
  if (!read || !matchesAllTerms(read.text, terms)) return null;
  const parsed = parseClaudeEntries(read.text);
  const workingDir = parsed.cwd || readTranscriptCwd(file.filePath) || '';
  const texts = parsed.entries.map(entry => entry.text);
  if (!matchesAllTerms(`${workingDir}\n${parsed.title}\n${texts.join('\n')}`, terms)) return null;
  if (texts.length === 0 && !parsed.title) return null;
  return {
    cliTool: 'claude',
    sessionId: file.sessionId,
    workingDir,
    title: parsed.title || 'Claude session',
    snippet: makeCenteredSnippet(texts.length > 0 ? texts : [parsed.title], terms),
    updatedAt: new Date(file.mtimeMs).toISOString(),
    source: 'scan',
  };
}

function searchClaude(
  terms: readonly string[],
  files: readonly DiscoveredTranscript[],
  deadlineMs: number,
  now: () => number,
  maxFiles: number,
): { hits: TranscriptSearchHit[]; truncated: boolean } {
  const sorted = [...files].sort((a, b) => b.mtimeMs - a.mtimeMs);
  const limit = terms.length === 0 ? Math.min(12, maxFiles) : maxFiles;
  let truncated = sorted.length > limit;
  const hits: TranscriptSearchHit[] = [];

  for (const file of sorted.slice(0, limit)) {
    if (now() > deadlineMs) {
      truncated = true;
      break;
    }
    const hit = scanClaudeFile(file, terms);
    if (hit) hits.push(hit);
  }

  return { hits, truncated };
}

function extractCodexMessageContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    const typed = item as { type?: unknown; text?: unknown };
    if ((typed.type === 'input_text' || typed.type === 'output_text' || typed.type === 'text')
      && typeof typed.text === 'string') {
      parts.push(typed.text);
    }
  }
  return parts.join('\n');
}

function parseCodexEventPayload(
  payload: { type?: unknown; message?: unknown },
  timestamp?: string,
): TranscriptPreviewEntry | null {
  if (typeof payload.message !== 'string' || !payload.message.trim()) return null;
  if (payload.type === 'user_message') return { role: 'user', text: payload.message.trim(), timestamp };
  if (payload.type === 'agent_message') return { role: 'assistant', text: payload.message.trim(), timestamp };
  return null;
}

function parseCodexLine(line: string): TranscriptPreviewEntry | null {
  if (!line.startsWith('{')) return null;
  let parsed: {
    type?: unknown;
    timestamp?: unknown;
    payload?: { type?: unknown; role?: unknown; message?: unknown; content?: unknown };
  };
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  const timestamp = typeof parsed.timestamp === 'string' ? parsed.timestamp : undefined;
  const payload = parsed.payload;
  if (!payload) return null;

  if (parsed.type === 'event_msg') return parseCodexEventPayload(payload, timestamp);
  if (parsed.type !== 'response_item' || payload.type !== 'message') return null;
  if (payload.role !== 'user' && payload.role !== 'assistant') return null;
  const text = extractCodexMessageContent(payload.content).trim();
  return text ? { role: payload.role, text, timestamp } : null;
}

function parseCodexEntries(text: string): { title: string; entries: TranscriptPreviewEntry[] } {
  const entries: TranscriptPreviewEntry[] = [];
  let title = '';
  for (const line of text.split('\n')) {
    const entry = parseCodexLine(line);
    if (!entry) continue;
    const prev = entries[entries.length - 1];
    if (prev && prev.role === entry.role && prev.text === entry.text) continue;
    if (!title && entry.role === 'user') title = truncateText(entry.text, 100);
    entries.push(entry);
  }
  return { title, entries };
}

function scanCodexFile(file: DiscoveredCodexTranscript, terms: readonly string[]): TranscriptSearchHit | null {
  const read = readBoundedUtf8(file.filePath, terms.length === 0 ? 64 * 1024 : MAX_READ_BYTES);
  if (!read || !matchesAllTerms(read.text, terms)) return null;
  const parsed = parseCodexEntries(read.text);
  const texts = parsed.entries.map(entry => entry.text);
  if (!matchesAllTerms(`${file.cwd}\n${parsed.title}\n${texts.join('\n')}`, terms)) return null;
  if (texts.length === 0 && !parsed.title) return null;
  return {
    cliTool: 'codex',
    sessionId: file.sessionId,
    workingDir: file.cwd,
    title: parsed.title || 'Codex session',
    snippet: makeCenteredSnippet(texts.length > 0 ? texts : [parsed.title], terms),
    updatedAt: new Date(file.mtimeMs).toISOString(),
    source: 'scan',
  };
}

function searchCodex(
  terms: readonly string[],
  files: readonly DiscoveredCodexTranscript[],
  deadlineMs: number,
  now: () => number,
  maxFiles: number,
): { hits: TranscriptSearchHit[]; truncated: boolean } {
  const sorted = [...files].sort((a, b) => b.mtimeMs - a.mtimeMs);
  const limit = terms.length === 0 ? Math.min(12, maxFiles) : maxFiles;
  let truncated = sorted.length > limit;
  const hits: TranscriptSearchHit[] = [];

  for (const file of sorted.slice(0, limit)) {
    if (now() > deadlineMs) {
      truncated = true;
      break;
    }
    const hit = scanCodexFile(file, terms);
    if (hit) hits.push(hit);
  }

  return { hits, truncated };
}

function enrichWithUsage(
  hit: TranscriptSearchHit,
  getUsage: (sessionId: string) => SessionUsage | null,
): TranscriptSearchHit {
  const usage = getUsage(hit.sessionId);
  if (!usage) return hit;
  return {
    ...hit,
    model: usage.currentModel || usage.models[0]?.model || undefined,
    totalCost: usage.totalCost,
    messageCount: usage.messageCount,
  };
}

export async function searchTranscripts(
  query: string,
  cliFilter: CliToolId | 'all' = 'all',
  deps: TranscriptSearchDeps = {},
): Promise<TranscriptSearchResult> {
  const now = deps.now ?? Date.now;
  const startedAt = now();
  const budgetMs = deps.budgetMs ?? SEARCH_BUDGET_MS;
  const maxFiles = deps.maxFilesPerCli ?? MAX_FILES_PER_CLI;
  const deadlineMs = startedAt + budgetMs;
  const getUsage = deps.getSessionUsage ?? (id => usageService.getSessionUsage(id));

  const trimmed = query.trim();
  const terms = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
  const hits: TranscriptSearchHit[] = [];
  let truncated = false;

  if (cliFilter === 'all' || cliFilter === 'antigravity') {
    hits.push(...searchAntigravity(trimmed, deps.antigravityHome ?? getAntigravityHome()));
  }

  if (cliFilter === 'all' || cliFilter === 'claude') {
    const claudeFiles = (deps.scanClaude ?? scanAllTranscripts)();
    const res = searchClaude(terms, claudeFiles, deadlineMs, now, maxFiles);
    hits.push(...res.hits);
    truncated = truncated || res.truncated;
  }

  if (cliFilter === 'all' || cliFilter === 'codex') {
    const codexFiles = (deps.scanCodex ?? scanAllCodexTranscripts)();
    const res = searchCodex(terms, codexFiles, deadlineMs, now, maxFiles);
    hits.push(...res.hits);
    truncated = truncated || res.truncated;
  }

  hits.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const limited = hits.slice(0, MAX_TOTAL_HITS).map(hit => enrichWithUsage(hit, getUsage));

  return {
    hits: limited,
    elapsedMs: Math.max(0, now() - startedAt),
    truncated: truncated || hits.length > MAX_TOTAL_HITS,
  };
}

function capPreviewEntries(
  rawEntries: readonly TranscriptPreviewEntry[],
  fileTruncated: boolean,
): { entries: TranscriptPreviewEntry[]; truncated: boolean } {
  let truncated = fileTruncated || rawEntries.length > MAX_PREVIEW_ENTRIES;
  const sliced = rawEntries.slice(-MAX_PREVIEW_ENTRIES);
  const entries = sliced.map(entry => {
    const clipped = clipPreviewText(entry.text);
    if (clipped.truncated) truncated = true;
    return { ...entry, text: clipped.text };
  });
  return { entries, truncated };
}

function lookupAntigravitySummaryMeta(
  sessionId: string,
  workingDir: string,
  home: string,
): { title: string; workingDir: string } {
  const fallback = { title: 'Antigravity conversation', workingDir };
  const db = openAntigravityDb(home);
  if (!db) return fallback;
  try {
    const row = db.prepare(
      'SELECT title, preview, workspace_uris FROM conversation_summaries WHERE conversation_id = ?',
    ).get(sessionId) as Record<string, unknown> | undefined;
    if (!row) return fallback;
    return {
      title: truncateText(String(row.title || row.preview || fallback.title), 120),
      workingDir: workingDir || firstWorkspaceDir(row.workspace_uris),
    };
  } catch {
    return fallback;
  } finally {
    try { db.close(); } catch { /* already closed */ }
  }
}

function parseAntigravityPreviewLine(line: string): TranscriptPreviewEntry | null {
  if (!line.startsWith('{')) return null;
  let step: { type?: unknown; content?: unknown; created_at?: unknown };
  try {
    step = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof step.content !== 'string' || !step.content.trim()) return null;
  const timestamp = typeof step.created_at === 'string' ? step.created_at : undefined;
  if (step.type === 'USER_INPUT') return { role: 'user', text: step.content, timestamp };
  if (step.type === 'PLANNER_RESPONSE') return { role: 'assistant', text: step.content, timestamp };
  return null;
}

function readAntigravityPreview(sessionId: string, workingDir: string, home: string): TranscriptPreview | null {
  if (!UUID_RE.test(sessionId)) return null;
  const meta = lookupAntigravitySummaryMeta(sessionId, workingDir, home);
  const logPath = antigravityTranscriptFilePath(sessionId, home);
  if (!logPath) return null;
  const read = readBoundedUtf8(logPath, MAX_PREVIEW_FILE_BYTES);
  if (!read) return null;

  const rawEntries: TranscriptPreviewEntry[] = [];
  for (const line of read.text.split('\n')) {
    const entry = parseAntigravityPreviewLine(line);
    if (entry) rawEntries.push(entry);
  }

  const { entries, truncated } = capPreviewEntries(rawEntries, read.truncated);
  return {
    cliTool: 'antigravity',
    sessionId,
    workingDir: meta.workingDir,
    title: meta.title,
    entries,
    truncated,
  };
}

function resolveClaudeFile(workingDir: string, sessionId: string, scanClaude: () => DiscoveredTranscript[]): string | null {
  if (!UUID_RE.test(sessionId)) return null;
  if (workingDir) {
    try {
      const candidate = transcriptPath(workingDir, sessionId);
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // Fall back to scanning known transcripts by id
    }
  }
  return scanClaude().find(item => item.sessionId === sessionId)?.filePath ?? null;
}

export async function readTranscriptPreview(
  cliTool: CliToolId,
  workingDir: string,
  sessionId: string,
  deps: TranscriptSearchDeps = {},
): Promise<TranscriptPreview | null> {
  if (cliTool === 'antigravity') {
    return readAntigravityPreview(sessionId, workingDir, deps.antigravityHome ?? getAntigravityHome());
  }

  if (cliTool === 'claude') {
    const filePath = resolveClaudeFile(workingDir, sessionId, deps.scanClaude ?? scanAllTranscripts);
    if (!filePath) return null;
    const read = readBoundedUtf8(filePath, MAX_PREVIEW_FILE_BYTES);
    if (!read) return null;
    const parsed = parseClaudeEntries(read.text);
    const { entries, truncated } = capPreviewEntries(parsed.entries, read.truncated);
    return {
      cliTool: 'claude',
      sessionId,
      workingDir: workingDir || parsed.cwd,
      title: parsed.title || 'Claude session',
      entries,
      truncated,
    };
  }

  if (cliTool === 'codex') {
    const file = (deps.scanCodex ?? scanAllCodexTranscripts)().find(item => item.sessionId === sessionId);
    if (!file) return null;
    const read = readBoundedUtf8(file.filePath, MAX_PREVIEW_FILE_BYTES);
    if (!read) return null;
    const parsed = parseCodexEntries(read.text);
    const { entries, truncated } = capPreviewEntries(parsed.entries, read.truncated);
    return {
      cliTool: 'codex',
      sessionId,
      workingDir: workingDir || file.cwd,
      title: parsed.title || 'Codex session',
      entries,
      truncated,
    };
  }

  return null;
}
