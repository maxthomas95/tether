import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { RemoteUsageCli } from '../remote-protocol';

export const MAX_CHUNK = 1024 * 1024;
export const MAX_LINE = 16 * MAX_CHUNK;
export const SUB_WINDOW = 2 * 1024 * 1024;
export const SUB_READ = 8 * 1024 * 1024;
export const SUB_LINE = 4 * 1024 * 1024;
export const SUB_OUT = 1024 * 1024;
export const SUB_VIEW = 1024 * 1024;
export const SUB_META = 16 * 1024;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ProbeRequestBase {
  id?: number;
  op?: string;
  cli?: RemoteUsageCli;
  workingDir?: string;
  home?: string;
  claudeHome?: string;
  codexHome?: string;
  antigravityHome?: string;
}

export interface ProbeContext {
  userHome: string;
  cwd: string;
  home: string;
  root: string;
  realRoot: string;
  scope: string;
}

export function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function count(v: unknown): number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0;
}

export function clip(v: unknown, max: number): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v.slice(0, max) : undefined;
}

export function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function validIso(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

export function numberFields(obj: Record<string, unknown> | undefined, fields: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  if (!obj) return out;
  for (const name of fields) {
    const value = obj[name];
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) out[name] = value;
  }
  return out;
}

export function homePath(userHome: string, value: string | undefined, fallback: string, base = process.cwd()): string {
  const p = value || fallback;
  if (p === '~') return path.resolve(base, userHome);
  if (p.startsWith('~/')) return path.resolve(base, path.join(userHome, p.slice(2)));
  return path.resolve(base, p);
}

function cliHomeAndRoot(req: ProbeRequestBase, userHome: string, cwd: string): { home: string; root: string } {
  if (req.cli === 'claude') {
    const home = homePath(userHome, req.claudeHome || process.env.CLAUDE_CONFIG_DIR, path.join(userHome, '.claude'), cwd);
    return { home, root: path.join(home, 'projects') };
  }
  if (req.cli === 'antigravity') {
    const home = homePath(userHome, req.antigravityHome || process.env.ANTIGRAVITY_HOME, path.join(userHome, '.gemini', 'antigravity-cli'), cwd);
    return { home, root: path.join(home, 'brain') };
  }
  const home = homePath(userHome, req.codexHome || process.env.CODEX_HOME, path.join(userHome, '.codex'), cwd);
  return { home, root: path.join(home, 'sessions') };
}

export function buildContext(req: ProbeRequestBase): ProbeContext {
  const userHome = req.home || os.homedir();
  const cwd = homePath(userHome, req.workingDir, userHome);
  const { home, root } = cliHomeAndRoot(req, userHome, cwd);
  let realRoot = root;
  // /proc names open files by their resolved path, so a symlinked home must match too.
  try { realRoot = fs.realpathSync(root); } catch { /* root may not exist yet */ }
  const identity = typeof process.getuid === 'function' ? process.getuid() : os.userInfo().username;
  const scope = JSON.stringify([identity, home]);
  return { userHome, cwd, home, root, realRoot, scope };
}

export function within(base: string, file: string): boolean {
  const rel = path.relative(base, file);
  return rel !== '' && !rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel);
}

export function inside(ctx: ProbeContext, file: string): boolean {
  return file.endsWith('.jsonl') && (within(ctx.root, file) || within(ctx.realRoot, file));
}

export function firstLine(file: string | number): string {
  const fd = typeof file === 'number' ? file : fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    let length = Math.min(65536, size);
    while (true) {
      const buf = Buffer.alloc(length);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      const end = buf.subarray(0, n).indexOf(10);
      if (end >= 0) return buf.subarray(0, end).toString('utf8');
      if (n < length || length >= size) return '';
      if (length >= MAX_LINE) throw new Error('header-too-large');
      length = Math.min(length * 2, MAX_LINE, size);
    }
  } finally {
    if (typeof file !== 'number') fs.closeSync(fd);
  }
}

export function codexMeta(file: string | number): Record<string, unknown> | null {
  try {
    const entry = JSON.parse(firstLine(file)) as Record<string, unknown>;
    const payload = isObj(entry.payload) ? entry.payload : null;
    return entry.type === 'session_meta' && payload && typeof payload.id === 'string' ? payload : null;
  } catch {
    return null;
  }
}

/**
 * Complete lines from offset, at most about `want` bytes. Oversized lines up to
 * `SUB_LINE` are read once; lines beyond `SUB_LINE` are skipped so one huge line
 * never stalls the reader. Partial lines at EOF wait for their newline.
 */
export function readLines(fd: number, size: number, offset: number, want: number): { buf: Buffer; next: number; eof: boolean } {
  const slice = (n: number): Buffer => {
    const buf = Buffer.alloc(n);
    const got = fs.readSync(fd, buf, 0, n, offset);
    return buf.subarray(0, got);
  };
  let buf = slice(Math.min(want, size - offset));
  let end = buf.lastIndexOf(10) + 1;
  if (!end && offset + buf.length < size) {
    buf = slice(Math.min(SUB_LINE, size - offset));
    end = buf.lastIndexOf(10) + 1;
    if (!end && offset + buf.length < size) {
      return { buf: Buffer.alloc(0), next: offset + buf.length, eof: false };
    }
  }
  return { buf: buf.subarray(0, end), next: offset + end, eof: offset + buf.length >= size };
}

/** Non-blocking open restricted to regular files inside `realRoot`. */
export function openRegular(realRoot: string, file: string): number | undefined {
  let fd: number;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
  } catch {
    return undefined;
  }
  try {
    const opened = process.platform === 'linux' ? fs.readlinkSync('/proc/self/fd/' + fd) : fs.realpathSync(file);
    if (fs.fstatSync(fd).isFile() && within(realRoot, opened)) return fd;
  } catch { /* closed below */ }
  fs.closeSync(fd);
  return undefined;
}

export interface SqliteStatement {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
}

export interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  close(): void;
}

interface SqliteModule {
  DatabaseSync: new (file: string, options: { readOnly: boolean }) => SqliteDatabase;
}

export function loadNodeSqlite(): SqliteModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('node:sqlite') as SqliteModule;
  } catch {
    return null;
  }
}

export function openAntigravityDb(antigravityHome: string): { db: SqliteDatabase | null; sqliteAvailable: boolean } {
  const sqlite = loadNodeSqlite();
  if (!sqlite) return { db: null, sqliteAvailable: false };
  const file = path.join(antigravityHome, 'conversation_summaries.db');
  if (!fs.existsSync(file)) return { db: null, sqliteAvailable: true };
  try {
    return { db: new sqlite.DatabaseSync(file, { readOnly: true }), sqliteAvailable: true };
  } catch {
    return { db: null, sqliteAvailable: true };
  }
}

export function antigravityTranscriptPath(brainRoot: string, id: string): string | null {
  if (!UUID_RE.test(id)) return null;
  const logsDir = path.join(brainRoot, id, '.system_generated', 'logs');
  const full = path.join(logsDir, 'transcript_full.jsonl');
  if (fs.existsSync(full)) return full;
  const compact = path.join(logsDir, 'transcript.jsonl');
  if (fs.existsSync(compact)) return compact;
  return null;
}

export function fileUriToPosixPath(uri: string): string | null {
  if (!uri.startsWith('file://')) return null;
  const raw = uri.slice('file://'.length);
  const slashIdx = raw.indexOf('/');
  if (slashIdx < 0) return null;
  // file:///path -> host is empty; file://localhost/path -> host is localhost.
  const host = raw.slice(0, slashIdx);
  if (host && host !== 'localhost') return null;
  try {
    let decoded = decodeURIComponent(raw.slice(slashIdx));
    if (process.platform === 'win32' && /^\/[A-Za-z]:\//.test(decoded)) decoded = decoded.slice(1);
    return decoded;
  } catch {
    return null;
  }
}
