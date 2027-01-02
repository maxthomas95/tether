import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {
  SessionDiffFile,
  SessionDiffMode,
  SessionGitDiff,
  SessionHandoffContext,
} from '../../shared/workflows';
import type { EnvironmentType } from '../../shared/types';
import { getEnvironment } from '../db/environment-repo';
import { lastReply } from '../remote-files/last-reply';
import type { Session } from '../session/session-manager';
import { remoteProbeChannels } from '../usage/remote-probe-channels';
import { resolveGitExecutable } from './git-executable';

const COMMIT_RE = /^[0-9a-f]{7,40}$/i;
const GIT_TIMEOUT_MS = 8_000;
const MAX_EXEC_BYTES = 1024 * 1024;
const MAX_FILES = 120;
const MAX_PATCH_PER_FILE = 48 * 1024;
const MAX_TOTAL_PATCH = 450 * 1024;
const MAX_UNTRACKED_PREVIEWS = 15;
const MAX_UNTRACKED_BYTES = 24 * 1024;

function runLocalGit(cwd: string, args: readonly string[]): Promise<string | null> {
  return new Promise(resolve => {
    let git: string;
    try { git = resolveGitExecutable(); } catch { resolve(null); return; }
    const child = execFile(
      git,
      [...args],
      { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_EXEC_BYTES, windowsHide: true, encoding: 'utf8' },
      (error, stdout) => {
        if (error) { resolve(null); return; }
        resolve(stdout);
      },
    );
    child.stdin?.end();
  });
}

function normalizeStatus(xy: string): SessionDiffFile['status'] {
  if (xy === '??') return '?';
  if (xy.includes('U')) return 'U';
  if (xy.includes('R')) return 'R';
  if (xy.includes('C')) return 'C';
  if (xy.includes('A')) return 'A';
  if (xy.includes('D')) return 'D';
  return 'M';
}

function parsePorcelain(raw: string): Map<string, SessionDiffFile['status']> {
  const map = new Map<string, SessionDiffFile['status']>();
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

export function splitUnifiedDiffByFile(unified: string): Map<string, string> {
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
  const root = path.resolve(cwd);
  const abs = path.resolve(root, relPath);
  if (!abs.startsWith(root + path.sep)) return { additions: 0, patch: '', binary: false, truncated: false };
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

function capPatch(raw: string, remaining: number): { patch: string; truncated: boolean } {
  const limit = Math.min(MAX_PATCH_PER_FILE, Math.max(0, remaining));
  if (raw.length <= limit) return { patch: raw, truncated: false };
  return { patch: raw.slice(0, limit), truncated: true };
}

function buildLocalDiffEntry(
  cwd: string,
  filePath: string,
  status: SessionDiffFile['status'],
  stat: { additions: number; deletions: number; binary: boolean } | undefined,
  rawPatch: string,
  patchBudget: number,
  allowUntrackedPreview: boolean,
): { file: SessionDiffFile; consumedBytes: number; truncated: boolean; usedUntracked: boolean } {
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

function assembleLocalDiffFiles(
  cwd: string,
  porcelain: Map<string, SessionDiffFile['status']>,
  numstat: Map<string, { additions: number; deletions: number; binary: boolean }>,
  patches: Map<string, string>,
): { files: SessionDiffFile[]; totalAdditions: number; totalDeletions: number; truncated: boolean } {
  const allPaths = Array.from(new Set([...numstat.keys(), ...porcelain.keys()])).sort((a, b) => a.localeCompare(b));
  const files: SessionDiffFile[] = [];
  let totalAdditions = 0;
  let totalDeletions = 0;
  let patchBudget = MAX_TOTAL_PATCH;
  let untrackedCount = 0;
  let truncated = allPaths.length > MAX_FILES;

  for (const filePath of allPaths.slice(0, MAX_FILES)) {
    const built = buildLocalDiffEntry(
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

function emptyDiff(mode: SessionDiffMode, error?: string): SessionGitDiff {
  return {
    isRepo: false,
    mode,
    branch: null,
    headCommit: null,
    baseCommit: null,
    commitsSinceLaunch: 0,
    totalAdditions: 0,
    totalDeletions: 0,
    files: [],
    truncated: false,
    ...(error ? { error } : {}),
  };
}

/** Fast non-blocking HEAD snapshot captured right when a local session launches. */
export async function captureLocalHeadCommit(workingDir: string): Promise<string | null> {
  if (!workingDir || !fs.existsSync(workingDir)) return null;
  const out = await runLocalGit(workingDir, ['rev-parse', 'HEAD']);
  const sha = out?.trim() ?? '';
  return COMMIT_RE.test(sha) ? sha : null;
}

/** Read local git changes since launch (or working tree only). Pure git side-channel. */
export async function readLocalSessionDiff(
  workingDir: string,
  mode: SessionDiffMode,
  baseCommit: string | null,
): Promise<SessionGitDiff> {
  if (!workingDir || !fs.existsSync(workingDir)) return emptyDiff(mode);
  const inside = await runLocalGit(workingDir, ['rev-parse', '--is-inside-work-tree']);
  if (inside?.trim() !== 'true') return emptyDiff(mode);

  const [headRaw, branchRaw] = await Promise.all([
    runLocalGit(workingDir, ['rev-parse', 'HEAD']),
    runLocalGit(workingDir, ['rev-parse', '--abbrev-ref', 'HEAD']),
  ]);
  const headCommit = headRaw?.trim() || null;
  const branchClean = branchRaw?.trim() || null;
  const branch = branchClean === 'HEAD' && headCommit ? headCommit.slice(0, 7) : branchClean;
  const validBase = mode === 'since-launch' && baseCommit && COMMIT_RE.test(baseCommit) ? baseCommit : null;
  const diffRef = validBase ?? 'HEAD';

  const [countRaw, porcelainRaw, numstatRaw, patchRaw] = await Promise.all([
    validBase && headCommit ? runLocalGit(workingDir, ['rev-list', '--count', `${validBase}..HEAD`]) : Promise.resolve(null),
    runLocalGit(workingDir, ['status', '--porcelain=v1', '-uall']),
    runLocalGit(workingDir, ['diff', '--numstat', diffRef]),
    runLocalGit(workingDir, ['diff', '--unified=3', '--no-color', diffRef]),
  ]);
  const commitsSinceLaunch = countRaw ? Math.max(0, Number.parseInt(countRaw.trim(), 10) || 0) : 0;
  const assembled = assembleLocalDiffFiles(
    workingDir,
    parsePorcelain(porcelainRaw ?? ''),
    parseNumstat(numstatRaw ?? ''),
    splitUnifiedDiffByFile(patchRaw ?? ''),
  );
  return {
    isRepo: true,
    mode,
    branch,
    headCommit,
    baseCommit: validBase,
    commitsSinceLaunch,
    ...assembled,
  };
}

function remoteTargetForSession(session: Pick<Session, 'environmentId' | 'workingDir' | 'remoteProbe'>, envType: 'ssh' | 'coder') {
  if (session.remoteProbe) return session.remoteProbe;
  if (envType !== 'coder') {
    return { environmentId: session.environmentId!, workspace: '', workingDir: session.workingDir };
  }
  const sep = session.workingDir.indexOf('::');
  const workspace = (sep < 0 ? session.workingDir : session.workingDir.slice(0, sep)).trim();
  const workingDir = sep < 0 ? '.' : (session.workingDir.slice(sep + 2) || '.');
  return { environmentId: session.environmentId!, workspace, workingDir };
}

/** Read git diff for any session (local, SSH, or Coder) using its launch-HEAD baseline. */
export async function readSessionGitDiff(
  session: Pick<Session, 'environmentId' | 'workingDir' | 'remoteProbe' | 'launchBaseCommit'>,
  mode: SessionDiffMode,
): Promise<SessionGitDiff> {
  const env = session.environmentId ? getEnvironment(session.environmentId) : undefined;
  const envType = (env?.type ?? 'local') as EnvironmentType;
  if (envType === 'local') {
    return readLocalSessionDiff(session.workingDir, mode, session.launchBaseCommit ?? null);
  }
  const target = remoteTargetForSession(session, envType);
  const lease = remoteProbeChannels.acquire(target);
  try {
    const validBase = mode === 'since-launch' && session.launchBaseCommit && COMMIT_RE.test(session.launchBaseCommit)
      ? session.launchBaseCommit : undefined;
    const reply = await lease.call({
      op: 'git-diff',
      workingDir: target.workingDir,
      ...(target.home ? { home: target.home } : {}),
      mode,
      ...(validBase ? { baseCommit: validBase } : {}),
    });
    return {
      isRepo: reply.isRepo,
      mode,
      branch: reply.branch,
      headCommit: reply.headCommit,
      baseCommit: validBase ?? null,
      commitsSinceLaunch: reply.commitsSinceLaunch,
      totalAdditions: reply.totalAdditions,
      totalDeletions: reply.totalDeletions,
      files: reply.files,
      truncated: reply.truncated,
    };
  } catch {
    return emptyDiff(mode, 'Could not read remote git changes. Check host connectivity and Node.js/Git availability.');
  } finally {
    lease.release();
  }
}

/** Gather opt-in, bounded context for handing a session off to another CLI. */
export async function buildSessionHandoffContext(
  session: Pick<Session, 'id' | 'label' | 'cliTool' | 'environmentId' | 'workingDir' | 'toolSessionId' | 'remoteProbe' | 'launchBaseCommit'>,
): Promise<SessionHandoffContext> {
  const env = session.environmentId ? getEnvironment(session.environmentId) : undefined;
  const environmentType = (env?.type ?? 'local') as EnvironmentType;
  const environmentName = env?.name ?? 'Local';

  const [diff, reply] = await Promise.all([
    readSessionGitDiff(session, 'since-launch').catch(() => emptyDiff('since-launch')),
    lastReply(session).catch(() => null),
  ]);

  const gitStatusShort = diff.files
    .slice(0, 30)
    .map(f => `${f.status.padStart(2, ' ')} ${f.path}`)
    .join('\n');
  const diffStat = diff.files
    .slice(0, 30)
    .map(f => `${f.path} (+${f.additions} -${f.deletions})`)
    .join('\n');

  return {
    sessionId: session.id,
    label: session.label,
    cliTool: session.cliTool,
    environmentId: session.environmentId,
    environmentName,
    environmentType,
    workingDir: session.workingDir,
    isGitRepo: diff.isRepo,
    gitBranch: diff.branch,
    baseCommit: diff.baseCommit,
    commitsSinceLaunch: diff.commitsSinceLaunch,
    gitStatusShort,
    diffStat,
    lastReply: reply,
  };
}
