import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RemoteGitDiffFile, RemoteGitDiffReply, RemoteGitDiffRequest } from '../remote-protocol';
import { homePath } from './common';

const COMMIT_RE = /^[0-9a-f]{7,40}$/i;
const GIT_TIMEOUT_MS = 8_000;
const MAX_EXEC_BYTES = 1024 * 1024;
const MAX_FILES = 120;
const MAX_PATCH_PER_FILE = 48 * 1024;
const MAX_TOTAL_PATCH = 450 * 1024;
const MAX_UNTRACKED_PREVIEWS = 15;
const MAX_UNTRACKED_BYTES = 24 * 1024;

interface ChildProcessLike {
  execFileSync: (
    file: string,
    args: readonly string[],
    options: { cwd: string; timeout: number; maxBuffer: number; encoding: 'utf8'; stdio: ['ignore', 'pipe', 'pipe'] },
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

function resolveGitBinary(): string | null {
  const pathEnv = process.env.PATH || '';
  const names = process.platform === 'win32' ? ['git.exe', 'git'] : ['git'];
  for (const dir of pathEnv.split(path.delimiter)) {
    const trimmed = dir.trim();
    if (!trimmed || !path.isAbsolute(trimmed)) continue;
    for (const name of names) {
      const candidate = path.join(trimmed, name);
      try {
        const st = fs.statSync(candidate);
        if (st.isFile() && (process.platform === 'win32' || (st.mode & 0o111) !== 0)) return candidate;
      } catch { /* next */ }
    }
  }
  return null;
}

function runGit(cp: ChildProcessLike, git: string, cwd: string, args: readonly string[]): string | null {
  try {
    return cp.execFileSync(git, args, {
      cwd,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: MAX_EXEC_BYTES,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    return null;
  }
}

function normalizeStatus(xy: string): RemoteGitDiffFile['status'] {
  if (xy === '??') return '?';
  if (xy.includes('U')) return 'U';
  if (xy.includes('R')) return 'R';
  if (xy.includes('C')) return 'C';
  if (xy.includes('A')) return 'A';
  if (xy.includes('D')) return 'D';
  return 'M';
}

function parsePorcelain(raw: string): Map<string, RemoteGitDiffFile['status']> {
  const map = new Map<string, RemoteGitDiffFile['status']>();
  for (const line of raw.split(/\r?\n/)) {
    if (line.length < 4) continue;
    const xy = line.slice(0, 2);
    let file = line.slice(3).trim();
    const arrow = file.lastIndexOf(' -> ');
    if (arrow >= 0) file = file.slice(arrow + 4);
    if (file.startsWith('"') && file.endsWith('"')) file = file.slice(1, -1);
    if (file) map.set(file, normalizeStatus(xy));
  }
  return map;
}

function parseNumstat(raw: string): Map<string, { additions: number; deletions: number; binary: boolean }> {
  const stats = new Map<string, { additions: number; deletions: number; binary: boolean }>();
  for (const line of raw.split(/\r?\n/)) {
    if (!line) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const file = parts.slice(2).join('\t');
    if (parts[0] === '-' || parts[1] === '-') {
      stats.set(file, { additions: 0, deletions: 0, binary: true });
    } else {
      const additions = Number.parseInt(parts[0], 10) || 0;
      const deletions = Number.parseInt(parts[1], 10) || 0;
      stats.set(file, { additions: Math.max(0, additions), deletions: Math.max(0, deletions), binary: false });
    }
  }
  return stats;
}

function splitPatchesByFile(unified: string): Map<string, string> {
  const patches = new Map<string, string>();
  const sections = unified.split(/^diff --git /m);
  for (const section of sections.slice(1)) {
    const firstNl = section.indexOf('\n');
    const header = firstNl >= 0 ? section.slice(0, firstNl) : section;
    const match = /\sb\/(.+)$/.exec(header.trim());
    if (!match) continue;
    const file = match[1].replace(/^"|"$/g, '');
    patches.set(file, 'diff --git ' + section.trimEnd());
  }
  return patches;
}

function buildUntrackedPreview(cwd: string, relPath: string): { additions: number; patch: string; binary: boolean; truncated: boolean } {
  const abs = path.resolve(cwd, relPath);
  if (!abs.startsWith(path.resolve(cwd) + path.sep)) return { additions: 0, patch: '', binary: false, truncated: false };
  try {
    const st = fs.statSync(abs);
    if (!st.isFile()) return { additions: 0, patch: '', binary: false, truncated: false };
    const readSize = Math.min(st.size, MAX_UNTRACKED_BYTES);
    const buf = Buffer.alloc(readSize);
    const fd = fs.openSync(abs, 'r');
    let got = 0;
    try { got = fs.readSync(fd, buf, 0, readSize, 0); } finally { fs.closeSync(fd); }
    const slice = buf.subarray(0, got);
    if (slice.includes(0)) return { additions: 0, patch: 'Binary file (untracked)', binary: true, truncated: false };
    const lines = slice.toString('utf8').split(/\r?\n/);
    const patch = `@@ -0,0 +1,${lines.length} @@\n` + lines.map(l => '+' + l).join('\n');
    return { additions: lines.length, patch, binary: false, truncated: st.size > MAX_UNTRACKED_BYTES };
  } catch {
    return { additions: 0, patch: '', binary: false, truncated: false };
  }
}

function emptyReply(isRepo: boolean, branch: string | null = null, headCommit: string | null = null): RemoteGitDiffReply {
  return {
    op: 'git-diff',
    status: 'ready',
    isRepo,
    branch,
    headCommit,
    commitsSinceLaunch: 0,
    totalAdditions: 0,
    totalDeletions: 0,
    files: [],
    truncated: false,
  };
}

function capPatch(raw: string, remaining: number): { patch: string; truncated: boolean } {
  const limit = Math.min(MAX_PATCH_PER_FILE, Math.max(0, remaining));
  if (raw.length <= limit) return { patch: raw, truncated: false };
  return { patch: raw.slice(0, limit), truncated: true };
}

function buildRemoteDiffEntry(
  cwd: string,
  filePath: string,
  status: RemoteGitDiffFile['status'],
  stat: { additions: number; deletions: number; binary: boolean } | undefined,
  rawPatch: string,
  patchBudget: number,
  allowUntrackedPreview: boolean,
): { file: RemoteGitDiffFile; consumedBytes: number; truncated: boolean; usedUntracked: boolean } {
  if (status === '?' && !stat) {
    const preview = allowUntrackedPreview
      ? buildUntrackedPreview(cwd, filePath)
      : { additions: 0, patch: '', binary: false, truncated: true };
    const capped = capPatch(preview.patch, patchBudget);
    const truncated = preview.truncated || capped.truncated;
    return {
      usedUntracked: true,
      consumedBytes: capped.patch.length,
      truncated,
      file: {
        path: filePath, status, additions: preview.additions, deletions: 0,
        binary: preview.binary, patch: capped.patch,
        ...(truncated ? { truncated: true } : {}),
      },
    };
  }
  const capped = capPatch(rawPatch, patchBudget);
  return {
    usedUntracked: false,
    consumedBytes: capped.patch.length,
    truncated: capped.truncated,
    file: {
      path: filePath,
      status,
      additions: stat?.additions ?? 0,
      deletions: stat?.deletions ?? 0,
      binary: stat?.binary ?? false,
      patch: capped.patch,
      ...(capped.truncated ? { truncated: true } : {}),
    },
  };
}

function assembleDiffFiles(
  cwd: string,
  porcelain: Map<string, RemoteGitDiffFile['status']>,
  numstat: Map<string, { additions: number; deletions: number; binary: boolean }>,
  patches: Map<string, string>,
): { files: RemoteGitDiffFile[]; totalAdditions: number; totalDeletions: number; truncated: boolean } {
  const allPaths = Array.from(new Set([...numstat.keys(), ...porcelain.keys()])).sort((a, b) => a.localeCompare(b));
  const files: RemoteGitDiffFile[] = [];
  let totalAdditions = 0;
  let totalDeletions = 0;
  let patchBudget = MAX_TOTAL_PATCH;
  let untrackedCount = 0;
  let truncated = allPaths.length > MAX_FILES;

  for (const filePath of allPaths.slice(0, MAX_FILES)) {
    const built = buildRemoteDiffEntry(
      cwd,
      filePath,
      porcelain.get(filePath) ?? 'M',
      numstat.get(filePath),
      patches.get(filePath) ?? '',
      patchBudget,
      untrackedCount < MAX_UNTRACKED_PREVIEWS,
    );
    if (built.usedUntracked) untrackedCount++;
    patchBudget -= built.consumedBytes;
    totalAdditions += built.file.additions;
    totalDeletions += built.file.deletions;
    truncated = truncated || built.truncated;
    files.push(built.file);
  }
  return { files, totalAdditions, totalDeletions, truncated };
}

export function handleGitDiff(req: RemoteGitDiffRequest): RemoteGitDiffReply {
  const cp = loadChildProcess();
  const git = resolveGitBinary();
  if (!cp || !git) return emptyReply(false);
  const userHome = req.home || os.homedir();
  const cwd = homePath(userHome, req.workingDir, userHome);
  if (!fs.existsSync(cwd)) return emptyReply(false);

  const inside = runGit(cp, git, cwd, ['rev-parse', '--is-inside-work-tree']);
  if (!inside || inside.trim() !== 'true') return emptyReply(false);

  const head = runGit(cp, git, cwd, ['rev-parse', 'HEAD'])?.trim() || null;
  const branchRaw = runGit(cp, git, cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])?.trim() || null;
  const branch = branchRaw === 'HEAD' && head ? head.slice(0, 7) : branchRaw;
  if (req.mode === 'head') return emptyReply(true, branch, head);

  const base = req.mode === 'since-launch' && typeof req.baseCommit === 'string' && COMMIT_RE.test(req.baseCommit)
    ? req.baseCommit : null;
  const diffRef = base ?? 'HEAD';
  let commitsSinceLaunch = 0;
  if (base && head) {
    const countRaw = runGit(cp, git, cwd, ['rev-list', '--count', `${base}..HEAD`]);
    commitsSinceLaunch = countRaw ? Math.max(0, Number.parseInt(countRaw.trim(), 10) || 0) : 0;
  }

  const porcelain = parsePorcelain(runGit(cp, git, cwd, ['status', '--porcelain=v1', '-uall']) ?? '');
  const numstat = parseNumstat(runGit(cp, git, cwd, ['diff', '--numstat', diffRef]) ?? '');
  const patches = splitPatchesByFile(runGit(cp, git, cwd, ['diff', '--unified=3', '--no-color', diffRef]) ?? '');
  const assembled = assembleDiffFiles(cwd, porcelain, numstat, patches);

  return {
    op: 'git-diff',
    status: 'ready',
    isRepo: true,
    branch,
    headCommit: head,
    commitsSinceLaunch,
    ...assembled,
  };
}
