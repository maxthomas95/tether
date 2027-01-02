import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RemoteHealthCliInfo, RemoteHealthReply, RemoteHealthRequest } from '../remote-protocol';
import { loadNodeSqlite } from './common';

const HEALTH_CLIS: ReadonlyArray<{ id: string; binary: string }> = [
  { id: 'claude', binary: 'claude' },
  { id: 'codex', binary: 'codex' },
  { id: 'grok', binary: 'grok' },
  { id: 'antigravity', binary: 'agy' },
  { id: 'opencode', binary: 'opencode' },
  { id: 'copilot', binary: 'copilot' },
];

const VERSION_TIMEOUT_MS = 3_000;
const VERSION_MAX_BYTES = 64 * 1024;

interface ChildProcessLike {
  execFileSync: (
    file: string,
    args: readonly string[],
    options: { timeout: number; maxBuffer: number; encoding: 'utf8'; stdio: ['ignore', 'pipe', 'pipe'] },
  ) => string;
}

function loadChildProcess(): ChildProcessLike | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('child_process') as ChildProcessLike;
  } catch {
    return null;
  }
}

function resolveOnPath(binary: string): string | null {
  const pathEnv = process.env.PATH || '';
  for (const dir of pathEnv.split(path.delimiter)) {
    const trimmed = dir.trim();
    if (!trimmed || !path.isAbsolute(trimmed)) continue;
    const candidate = path.join(trimmed, binary);
    try {
      const st = fs.statSync(candidate);
      if (st.isFile() && (process.platform === 'win32' || (st.mode & 0o111) !== 0)) {
        return candidate;
      }
    } catch { /* try next directory */ }
  }
  return null;
}

function stripAnsiAndFirstLine(raw: string): string | undefined {
  // Strip CSI escape sequences and pick the first non-empty line.
  const clean = raw.replaceAll(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').trim();
  const first = clean.split(/\r?\n/).map(l => l.trim()).find(Boolean);
  return first ? first.slice(0, 120) : undefined;
}

function readVersion(cp: ChildProcessLike | null, absBinary: string): string | undefined {
  if (!cp) return undefined;
  try {
    const out = cp.execFileSync(absBinary, ['--version'], {
      timeout: VERSION_TIMEOUT_MS,
      maxBuffer: VERSION_MAX_BYTES,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return stripAnsiAndFirstLine(out);
  } catch {
    return undefined;
  }
}

function safeUser(): string {
  try {
    return os.userInfo().username.slice(0, 128);
  } catch {
    return '';
  }
}

export function handleHealth(req: RemoteHealthRequest): RemoteHealthReply {
  const cp = loadChildProcess();
  const sqliteAvailable = loadNodeSqlite() !== null;
  const gitPath = resolveOnPath('git');
  const gitVersion = gitPath ? (readVersion(cp, gitPath) ?? 'installed') : null;
  const clis: RemoteHealthCliInfo[] = HEALTH_CLIS.map(({ id, binary }) => {
    const resolved = resolveOnPath(binary);
    if (!resolved) return { id, binary, found: false };
    const version = readVersion(cp, resolved);
    return {
      id,
      binary,
      found: true,
      path: resolved.slice(0, 1024),
      ...(version ? { version } : {}),
    };
  });

  return {
    op: 'health',
    status: 'ready',
    platform: process.platform.slice(0, 64),
    arch: process.arch.slice(0, 64),
    nodeVersion: process.version.slice(0, 64),
    sqliteAvailable,
    user: safeUser(),
    home: (req.home || os.homedir()).slice(0, 1024),
    gitVersion,
    clis,
  };
}
