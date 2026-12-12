import { app } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import type { TranscriptInfo } from '../../shared/types';

interface CodexSessionMeta {
  id: string;
  cwd: string;
  timestamp?: string;
  /** False for `codex exec` runs, spawned agent threads and other non-TUI sources. */
  interactive: boolean;
}

interface CodexHistoryEntry {
  session_id?: string;
  text?: string;
}

export function getCodexHome(): string {
  return process.env.CODEX_HOME || path.join(app.getPath('home'), '.codex');
}

export function getCodexSessionsRoot(codexHome = getCodexHome()): string {
  return path.join(codexHome, 'sessions');
}

export function normalizeCwd(cwd: string): string {
  const resolved = path.resolve(cwd);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function truncatePreview(text: string): string {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  return trimmed.length > 200 ? `${trimmed.slice(0, 200)}...` : trimmed;
}

function parseSessionMetaLine(line: string): CodexSessionMeta | null {
  if (!line.includes('"type":"session_meta"')) {
    return null;
  }

  try {
    const entry = JSON.parse(line) as {
      timestamp?: string;
      type?: string;
      payload?: {
        id?: string;
        cwd?: string;
        timestamp?: string;
        source?: unknown;
        originator?: unknown;
        parent_thread_id?: unknown;
      };
    };
    if (entry.type !== 'session_meta') {
      return null;
    }
    const id = entry.payload?.id;
    const cwd = entry.payload?.cwd;
    if (typeof id !== 'string' || typeof cwd !== 'string') {
      return null;
    }
    return {
      id,
      cwd,
      timestamp: entry.payload?.timestamp || entry.timestamp,
      interactive: isInteractiveSession(entry.payload ?? {}),
    };
  } catch {
    return null;
  }
}

/**
 * `session_meta.source` is a string for a session someone types into (Codex
 * 0.177's TUI writes `"vscode"`, older ones `"cli"`), `"exec"` for `codex
 * exec`, `"mcp"` for the MCP server, and an object such as `{ subagent: … }`
 * for a thread an agent spawned. Rollouts written before the field existed
 * have no source and were interactive.
 */
function isInteractiveSession(payload: { source?: unknown; originator?: unknown; parent_thread_id?: unknown }): boolean {
  if (typeof payload.parent_thread_id === 'string' || payload.originator === 'codex_exec') return false;
  const source = payload.source;
  if (source === undefined) return true;
  return typeof source === 'string' && source !== 'exec' && source !== 'mcp';
}

const SESSION_META_CHUNK_BYTES = 64 * 1024;
/**
 * `session_meta` carries Codex's base instructions, so its line is already
 * 19-29 KB and grows between releases. Reading on past one chunk keeps every
 * rollout visible once that line outgrows it.
 */
const SESSION_META_MAX_BYTES = 1024 * 1024;

function readSessionMeta(filePath: string): CodexSessionMeta | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(SESSION_META_CHUNK_BYTES);
    const decoder = new StringDecoder('utf8');
    let carry = '';
    let offset = 0;
    while (offset < SESSION_META_MAX_BYTES) {
      const n = fs.readSync(fd, buf, 0, buf.length, offset);
      if (n === 0) break;
      offset += n;
      const lines = (carry + decoder.write(buf.subarray(0, n))).split('\n');
      carry = lines.pop() ?? '';
      for (const line of lines) {
        const meta = parseSessionMetaLine(line);
        if (meta) {
          return meta;
        }
      }
      // `session_meta` leads the file, so once a whole line has been read
      // there is no reason to read further.
      if (lines.length > 0) break;
    }
    return parseSessionMetaLine(carry + decoder.end());
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
  }
}

function walkJsonlFiles(root: string): string[] {
  const result: string[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return result;
  }

  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      result.push(...walkJsonlFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      result.push(full);
    }
  }
  return result;
}

/**
 * Like {@link walkJsonlFiles}, but skips the `YYYY/MM/DD` folders dated before
 * `cutoff` (`[year, month, day]`). Folders that are not numeric are walked in
 * full, so a layout change costs speed, not results.
 */
function walkJsonlFilesSince(dir: string, cutoff: readonly number[], depth = 0): string[] {
  if (depth >= cutoff.length) return walkJsonlFiles(dir);
  const result: string[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return result;
  }

  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      result.push(full);
    } else if (entry.isDirectory()) {
      const value = /^\d+$/.test(entry.name) ? Number(entry.name) : Number.NaN;
      if (Number.isNaN(value) || value > cutoff[depth]) result.push(...walkJsonlFiles(full));
      else if (value === cutoff[depth]) result.push(...walkJsonlFilesSince(full, cutoff, depth + 1));
    }
  }
  return result;
}

/**
 * Codex files a rollout under the date it started, local or UTC, so a session
 * that started after a given moment is never in a folder dated over a day
 * before it.
 */
const RECENT_ROLLOUT_LOOKBACK_MS = 24 * 60 * 60 * 1000;

/**
 * Returns a lister of the interactive Codex sessions in `cwd` that started no
 * earlier than a day before `sinceMs`, for a watcher that may poll for hours.
 * Each poll reads only the recent date folders, and each rollout's
 * `session_meta` is read once (again only if a file that did not parse yet
 * grows). `codex exec` runs and spawned agent threads are left out: they are
 * never the session a terminal launched.
 */
export function createRecentCodexSessionLister(
  cwd: string,
  sinceMs: number,
  codexHome = getCodexHome(),
): () => TranscriptInfo[] {
  const root = getCodexSessionsRoot(codexHome);
  const targetCwd = normalizeCwd(cwd);
  const from = new Date(sinceMs - RECENT_ROLLOUT_LOOKBACK_MS);
  const cutoff = [from.getFullYear(), from.getMonth() + 1, from.getDate()];
  const cache = new Map<string, { size: number; meta: CodexSessionMeta | null; startedAt: string }>();

  const metaFor = (file: string) => {
    const known = cache.get(file);
    if (known?.meta) return known;
    let stat: fs.Stats;
    try {
      stat = fs.statSync(file);
    } catch {
      return null;
    }
    if (known?.size === stat.size) return known;
    const meta = readSessionMeta(file);
    const entry = { size: stat.size, meta, startedAt: meta?.timestamp || stat.mtime.toISOString() };
    cache.set(file, entry);
    return entry;
  };

  return () => {
    const rows: TranscriptInfo[] = [];
    for (const file of walkJsonlFilesSince(root, cutoff)) {
      const entry = metaFor(file);
      if (!entry?.meta?.interactive || normalizeCwd(entry.meta.cwd) !== targetCwd) continue;
      rows.push({ id: entry.meta.id, mtime: entry.startedAt, preview: '', cliTool: 'codex', sourcePath: file });
    }
    return rows;
  };
}

function readHistoryPreviews(codexHome: string): Map<string, string> {
  const previews = new Map<string, string>();
  const historyPath = path.join(codexHome, 'history.jsonl');
  let contents: string;
  try {
    contents = fs.readFileSync(historyPath, 'utf-8');
  } catch {
    return previews;
  }

  for (const line of contents.split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line) as CodexHistoryEntry;
      if (typeof entry.session_id !== 'string' || typeof entry.text !== 'string') {
        continue;
      }
      if (!previews.has(entry.session_id)) {
        previews.set(entry.session_id, truncatePreview(entry.text));
      }
    } catch {
      continue;
    }
  }

  return previews;
}

export function listCodexTranscripts(cwd: string, limit = 50, codexHome = getCodexHome()): TranscriptInfo[] {
  const root = getCodexSessionsRoot(codexHome);
  const targetCwd = normalizeCwd(cwd);
  const previews = readHistoryPreviews(codexHome);
  const rows: TranscriptInfo[] = [];

  for (const full of walkJsonlFiles(root)) {
    const meta = readSessionMeta(full);
    if (!meta || normalizeCwd(meta.cwd) !== targetCwd) {
      continue;
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }

    rows.push({
      id: meta.id,
      mtime: meta.timestamp || stat.mtime.toISOString(),
      preview: previews.get(meta.id) || '',
      cliTool: 'codex',
      sourcePath: full,
    });
  }

  rows.sort((a, b) => b.mtime.localeCompare(a.mtime));
  return rows.slice(0, limit);
}

export function codexTranscriptExists(cwd: string, sessionId: string, codexHome = getCodexHome()): boolean {
  return listCodexTranscripts(cwd, Number.MAX_SAFE_INTEGER, codexHome).some(row => row.id === sessionId);
}

export function findLatestCodexTranscript(cwd: string, codexHome = getCodexHome()): TranscriptInfo | null {
  return listCodexTranscripts(cwd, 1, codexHome)[0] || null;
}

export interface DiscoveredCodexTranscript {
  /** Codex session UUID from the file's `session_meta` line. */
  sessionId: string;
  /** Absolute path to the rollout JSONL. */
  filePath: string;
  /** Original cwd recorded in `session_meta` (may be a Windows path). */
  cwd: string;
  size: number;
  mtimeMs: number;
}

/**
 * Walk every `*.jsonl` under `~/.codex/sessions/` and resolve each file's
 * session id + cwd via its `session_meta` line. Used by the usage service
 * to backfill historical Codex sessions on startup. Files whose session
 * id can't be parsed are skipped.
 */
export function scanAllCodexTranscripts(codexHome = getCodexHome()): DiscoveredCodexTranscript[] {
  const root = getCodexSessionsRoot(codexHome);
  const out: DiscoveredCodexTranscript[] = [];
  for (const filePath of walkJsonlFiles(root)) {
    const meta = readSessionMeta(filePath);
    if (!meta) continue;
    let stat: fs.Stats;
    try {
      stat = fs.statSync(filePath);
    } catch {
      continue;
    }
    out.push({
      sessionId: meta.id,
      filePath,
      cwd: meta.cwd,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    });
  }
  return out;
}
