export type RemoteUsageCli = 'claude' | 'codex' | 'antigravity';

export interface RemoteUsageSource {
  /** Distinguishes local data and identical native ids on different hosts/users. */
  scope: string;
  nativeSessionId: string;
  path: string;
  identity: string;
}

export interface RemoteUsageCursor {
  offset: number;
  identity: string;
}

export interface RemoteUsageSubagentCursor {
  offset: number;
  identity: string;
}

export interface RemoteUsageSubagentChunk {
  id: string;
  identity: string;
  offset: number;
  reset: boolean;
  text: string;
  more: boolean;
}

export interface RemoteUsageRequest {
  /** Correlates a reply with its request on the resident probe's shared stream. */
  id?: number;
  cli: RemoteUsageCli;
  marker: string;
  nativeSessionId?: string;
  workingDir: string;
  home?: string;
  claudeHome?: string;
  codexHome?: string;
  antigravityHome?: string;
  /** Session launch timestamp (ms) for Antigravity fallback discovery when sharing `agy server`. */
  startedAtMs?: number;
  /** Conversation IDs already claimed by other live panes on the same target. */
  excludeIds?: string[];
  source?: RemoteUsageSource;
  cursor?: RemoteUsageCursor;
  /** Optional per-subagent byte cursors; when present, the probe includes sanitized subagent usage chunks. */
  subagentCursors?: Record<string, RemoteUsageSubagentCursor>;
}

export interface RemoteUsageReply {
  id?: number;
  status: 'ready' | 'pending';
  source?: RemoteUsageSource;
  /** Sanitized JSONL: only model, timestamp, numeric usage and native thread identity. */
  text?: string;
  offset?: number;
  reset?: boolean;
  more?: boolean;
  /** Sanitized usage deltas from child/subagent transcripts under this session. */
  subagents?: RemoteUsageSubagentChunk[];
}

export function remoteUsageKey(environmentId: string, workspace: string, cli: RemoteUsageCli, source: RemoteUsageSource): string {
  // JSON encoding is unambiguous even when names contain delimiters.
  return `remote:${JSON.stringify([environmentId, workspace, cli, source.scope, source.nativeSessionId])}`;
}

/** Where a session's remote reader runs. Sessions sharing a target share one resident process. */
export interface RemoteProbeTarget {
  environmentId: string;
  /** Coder workspace; empty for SSH, where the environment already names the host. */
  workspace: string;
  workingDir: string;
  home?: string;
  claudeHome?: string;
  /** The session's own CODEX_HOME, where the Codex runs it starts write. */
  codexHome?: string;
  antigravityHome?: string;
}

/**
 * Subagent requests go to the same reader program as usage, in a separate
 * resident process of their own (a second `sudo -i` on an elevated host). They carry `op`,
 * which usage requests never do, so the two cannot be confused.
 */
export interface RemoteSubagentRequest {
  id?: number;
  op: 'subagents' | 'subagent-transcript';
  cli: 'claude';
  /** Claude's own session id; names the folder that holds the subagents. */
  sessionId: string;
  workingDir: string;
  home?: string;
  claudeHome?: string;
  /** Project folder from the last reply, so the reader need not glob again. */
  project?: string;
  /** False skips the search across all project folders (after repeated misses); the direct and hinted folders are still tried. */
  scan?: boolean;
  /** `subagents`: what this side already holds per agent id. */
  known?: Record<string, { offset: number; metaMtimeMs: number; /** The task prompt is already held, so no more prompt text is needed. */ prompt?: boolean }>;
  /** `subagent-transcript`: which agent, and the byte offset to continue from. */
  agentId?: string;
  offset?: number;
}

export interface RemoteSubagentFile {
  id: string;
  size: number;
  mtimeMs: number;
  birthMs: number;
  /** Offset after the complete lines in `text`; where the next request continues. */
  offset: number;
  /** The file shrank below the requested offset, so `text` starts again at 0. */
  reset?: boolean;
  /**
   * Slimmed JSONL: one line per complete line appended since the requested
   * offset, keeping only the fields the summary parser reads. No message
   * content, tool inputs or tool results. `offset` still counts raw file bytes.
   */
  text: string;
  /** 0 when the meta file is missing. */
  metaMtimeMs: number;
  /** meta.json text; present only when it differs from what the caller holds. */
  meta?: string;
}

export interface RemoteSubagentListReply {
  id?: number;
  op: 'subagents';
  status: 'ready';
  found: boolean;
  project?: string;
  /** Newest first, at most `REMOTE_SUBAGENT_MAX_AGENTS`. */
  agents: RemoteSubagentFile[];
  /** Agent files in the folder, which can exceed `agents.length`. */
  total: number;
  /** Bytes were left unread this round (response cap); ask again soon. */
  more: boolean;
  /** The remote clock, so file ages are not skewed by a clock that differs from ours. */
  now: number;
}

export interface RemoteSubagentTranscriptReply {
  id?: number;
  op: 'subagent-transcript';
  status: 'ready';
  found: boolean;
  project?: string;
  /** Complete raw lines from the requested offset; the viewer's only source of full text. */
  text: string;
  offset: number;
  size: number;
  reset?: boolean;
  more: boolean;
}

export type RemoteSubagentReply = RemoteSubagentListReply | RemoteSubagentTranscriptReply;

export const REMOTE_SUBAGENT_MAX_AGENTS = 50;
/** Largest text payload (characters) accepted in one reply, however the remote was asked. */
export const REMOTE_SUBAGENT_MAX_REPLY_TEXT = 8 * 1024 * 1024;
const AGENT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/**
 * The remote is trusted to read files, not to be well formed. Everything that
 * reaches the parsers is checked here: shapes, ranges and total size.
 */
export function validateSubagentReply(raw: unknown): RemoteSubagentReply {
  const bad = () => new Error('Invalid remote subagent reply');
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || r.status !== 'ready' || typeof r.found !== 'boolean') throw bad();
  const project = r.project === undefined ? undefined : r.project;
  if (project !== undefined && (typeof project !== 'string' || project.length > 512)) throw bad();
  const id = r.id === undefined ? undefined : r.id;
  if (id !== undefined && typeof id !== 'number') throw bad();

  if (r.op === 'subagent-transcript') {
    if (typeof r.text !== 'string' || r.text.length > REMOTE_SUBAGENT_MAX_REPLY_TEXT
      || !isCount(r.offset) || !isCount(r.size) || typeof r.more !== 'boolean') throw bad();
    return { id, op: 'subagent-transcript', status: 'ready', found: r.found, project, text: r.text,
      offset: r.offset, size: r.size, more: r.more, ...(r.reset === true ? { reset: true } : {}) };
  }
  if (r.op !== 'subagents' || !Array.isArray(r.agents) || r.agents.length > REMOTE_SUBAGENT_MAX_AGENTS
    || !isCount(r.total) || typeof r.more !== 'boolean' || !isTime(r.now)) throw bad();

  let payload = 0;
  const seen = new Set<string>();
  const agents = r.agents.map((entry: unknown): RemoteSubagentFile => {
    const a = entry as Record<string, unknown> | null;
    if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !AGENT_ID_RE.test(a.id) || seen.has(a.id)
      || !isCount(a.size) || !isTime(a.mtimeMs) || !isTime(a.birthMs) || !isCount(a.offset) || a.offset > a.size
      || typeof a.text !== 'string' || !isTime(a.metaMtimeMs)
      || (a.meta !== undefined && typeof a.meta !== 'string')) throw bad();
    seen.add(a.id);
    payload += a.text.length + (typeof a.meta === 'string' ? a.meta.length : 0);
    if (payload > REMOTE_SUBAGENT_MAX_REPLY_TEXT) throw bad();
    return { id: a.id, size: a.size, mtimeMs: a.mtimeMs, birthMs: a.birthMs, offset: a.offset, text: a.text,
      metaMtimeMs: a.metaMtimeMs, ...(a.reset === true ? { reset: true } : {}),
      ...(typeof a.meta === 'string' ? { meta: a.meta } : {}) };
  });
  return { id, op: 'subagents', status: 'ready', found: r.found, project, agents, total: r.total, more: r.more, now: r.now };
}

/**
 * `codex exec` runs a remote Claude session started, read by the same reader.
 * `marker` is the session's TETHER_USAGE_SESSION_ID: the reader lists only runs
 * whose process carries it. A run, once listed, is asked for again by the path
 * the reader returned, which it re-checks against the rollout's own header.
 */
export interface RemoteCodexExecRequest {
  id?: number;
  op: 'codex-execs' | 'codex-exec-transcript';
  cli: 'codex';
  marker: string;
  workingDir: string;
  home?: string;
  codexHome?: string;
  /** `codex-execs`: the threads this side holds, by thread id. */
  known?: Record<string, {
    path: string;
    offset: number;
    /** The prompt is already held. */
    prompt?: boolean;
    /** Its size when its writer was first seen gone: read no further unless this session writes it again. */
    end?: number;
  }>;
  /** `codex-exec-transcript`: which thread, where its rollout is, and the byte offset to continue from. */
  threadId?: string;
  path?: string;
  offset?: number;
  /** Read no further than this byte: where a finished run stopped. */
  end?: number;
}

export interface RemoteCodexExecThread {
  id: string;
  /** `exec` is a run (one row); `subagent` is a Codex subagent inside the run named by `runId`. */
  kind: 'exec' | 'subagent';
  /** The thread that started this subagent, which may itself be a subagent. */
  parentId?: string;
  /** The exec run at the top of the subagent's chain. */
  runId?: string;
  /** The subagent is the run's reviewer (`codex exec review`), which does the run's work. */
  review?: boolean;
  path: string;
  /** A process carrying the session's marker holds the rollout open right now. */
  live: boolean;
  size: number;
  mtimeMs: number;
  offset: number;
  reset?: boolean;
  /** Slimmed JSONL, only what foldCodexExecText reads; `offset` counts raw bytes. */
  text: string;
}

export interface RemoteCodexExecListReply {
  id?: number;
  op: 'codex-execs';
  status: 'ready';
  /** The newest runs first, at most 50 runs and `REMOTE_CODEX_EXEC_MAX_THREADS` threads. */
  threads: RemoteCodexExecThread[];
  more: boolean;
  now: number;
}

export interface RemoteCodexExecTranscriptReply {
  id?: number;
  op: 'codex-exec-transcript';
  status: 'ready';
  found: boolean;
  text: string;
  offset: number;
  size: number;
  reset?: boolean;
  more: boolean;
}

export type RemoteCodexExecReply = RemoteCodexExecListReply | RemoteCodexExecTranscriptReply;

export interface RemoteAntigravitySubagentRequest {
  id?: number;
  op: 'antigravity-subagents' | 'antigravity-subagent-transcript';
  cli: 'antigravity';
  sessionId: string;
  workingDir: string;
  home?: string;
  antigravityHome?: string;
  agentId?: string;
  offset?: number;
}

export interface RemoteAntigravitySubagentItem {
  id: string;
  agentType: string;
  description: string;
  model?: string;
  depth: number;
  parentId?: string;
  state: 'running' | 'done';
  startedAt: string;
  lastActivityAt: string;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

export interface RemoteAntigravitySubagentListReply {
  id?: number;
  op: 'antigravity-subagents';
  status: 'ready';
  found: boolean;
  sqliteAvailable: boolean;
  agents: RemoteAntigravitySubagentItem[];
  total: number;
  now: number;
}

export interface RemoteAntigravitySubagentTranscriptReply {
  id?: number;
  op: 'antigravity-subagent-transcript';
  status: 'ready';
  found: boolean;
  text: string;
  offset: number;
  size: number;
  reset?: boolean;
  more: boolean;
}

export type RemoteAntigravitySubagentReply = RemoteAntigravitySubagentListReply | RemoteAntigravitySubagentTranscriptReply;

export interface RemoteHealthRequest {
  id?: number;
  op: 'health';
  workingDir?: string;
  home?: string;
}

export interface RemoteHealthCliInfo {
  id: string;
  binary: string;
  found: boolean;
  path?: string;
  version?: string;
}

export interface RemoteHealthReply {
  id?: number;
  op: 'health';
  status: 'ready';
  platform: string;
  arch: string;
  nodeVersion: string;
  sqliteAvailable: boolean;
  user: string;
  home: string;
  gitVersion: string | null;
  clis: RemoteHealthCliInfo[];
}

export interface RemoteGitDiffRequest {
  id?: number;
  op: 'git-diff';
  workingDir: string;
  home?: string;
  mode: 'head' | 'since-launch' | 'working';
  baseCommit?: string;
}

export interface RemoteGitDiffFile {
  path: string;
  status: 'A' | 'M' | 'D' | 'R' | 'C' | '?' | 'U';
  additions: number;
  deletions: number;
  binary: boolean;
  patch: string;
  truncated?: boolean;
}

export interface RemoteGitDiffReply {
  id?: number;
  op: 'git-diff';
  status: 'ready';
  isRepo: boolean;
  branch: string | null;
  headCommit: string | null;
  commitsSinceLaunch: number;
  totalAdditions: number;
  totalDeletions: number;
  files: RemoteGitDiffFile[];
  truncated: boolean;
}

/** Everything the resident reader answers besides usage (requests that carry an `op`). */
export type RemoteChildRequest =
  | RemoteSubagentRequest
  | RemoteCodexExecRequest
  | RemoteAntigravitySubagentRequest
  | RemoteHealthRequest
  | RemoteGitDiffRequest;

export type RemoteChildReply =
  | RemoteSubagentReply
  | RemoteCodexExecReply
  | RemoteAntigravitySubagentReply
  | RemoteHealthReply
  | RemoteGitDiffReply;

export const REMOTE_CODEX_EXEC_MAX_THREADS = 200;
const THREAD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{7,127}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isThreadId = (v: unknown): v is string => typeof v === 'string' && THREAD_ID_RE.test(v);
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);
const isBoundedString = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

export function validateUsageSubagentChunks(raw: unknown): RemoteUsageSubagentChunk[] {
  const bad = () => new Error('Invalid remote usage subagent chunk');
  if (!Array.isArray(raw) || raw.length > REMOTE_SUBAGENT_MAX_AGENTS) throw bad();
  let totalText = 0;
  const seen = new Set<string>();
  return raw.map((entry: unknown): RemoteUsageSubagentChunk => {
    const c = entry as Record<string, unknown> | null;
    if (!c || typeof c !== 'object' || !isBoundedString(c.id, 256) || !c.id || seen.has(c.id)
      || !isBoundedString(c.identity, 256) || !isCount(c.offset)
      || typeof c.reset !== 'boolean' || typeof c.text !== 'string' || typeof c.more !== 'boolean') {
      throw bad();
    }
    seen.add(c.id);
    totalText += c.text.length;
    if (totalText > REMOTE_SUBAGENT_MAX_REPLY_TEXT) throw bad();
    return { id: c.id, identity: c.identity, offset: c.offset, reset: c.reset, text: c.text, more: c.more };
  });
}

function validateAntigravityTokens(raw: unknown): RemoteAntigravitySubagentItem['tokens'] {
  const t = raw as Record<string, unknown> | null;
  if (!t || typeof t !== 'object' || !isCount(t.input) || !isCount(t.output) || !isCount(t.cacheRead) || !isCount(t.cacheWrite)) {
    throw new Error('Invalid remote Antigravity subagent tokens');
  }
  return { input: t.input, output: t.output, cacheRead: t.cacheRead, cacheWrite: t.cacheWrite };
}

function validateAntigravitySubagentItem(entry: unknown, seen: Set<string>): RemoteAntigravitySubagentItem {
  const bad = () => new Error('Invalid remote Antigravity subagent reply');
  const a = entry as Record<string, unknown> | null;
  if (!a || typeof a !== 'object' || !isUuid(a.id) || seen.has(a.id)
    || !isBoundedString(a.agentType, 128) || !isBoundedString(a.description, 400)
    || (a.model !== undefined && !isBoundedString(a.model, 200))
    || !isCount(a.depth) || a.depth > 8
    || (a.parentId !== undefined && !isUuid(a.parentId))
    || (a.state !== 'running' && a.state !== 'done')
    || !isBoundedString(a.startedAt, 64) || !isBoundedString(a.lastActivityAt, 64)) {
    throw bad();
  }
  seen.add(a.id);
  return {
    id: a.id,
    agentType: a.agentType,
    description: a.description,
    ...(a.model ? { model: a.model } : {}),
    depth: a.depth,
    ...(a.parentId ? { parentId: a.parentId } : {}),
    state: a.state,
    startedAt: a.startedAt,
    lastActivityAt: a.lastActivityAt,
    tokens: validateAntigravityTokens(a.tokens),
  };
}

export function validateAntigravitySubagentReply(raw: unknown): RemoteAntigravitySubagentReply {
  const bad = () => new Error('Invalid remote Antigravity subagent reply');
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || r.status !== 'ready' || typeof r.found !== 'boolean') throw bad();
  const id = r.id === undefined ? undefined : r.id;
  if (id !== undefined && typeof id !== 'number') throw bad();

  if (r.op === 'antigravity-subagent-transcript') {
    if (typeof r.text !== 'string' || r.text.length > REMOTE_SUBAGENT_MAX_REPLY_TEXT
      || !isCount(r.offset) || !isCount(r.size) || typeof r.more !== 'boolean') throw bad();
    return {
      id, op: 'antigravity-subagent-transcript', status: 'ready', found: r.found,
      text: r.text, offset: r.offset, size: r.size, more: r.more,
      ...(r.reset === true ? { reset: true } : {}),
    };
  }
  if (r.op !== 'antigravity-subagents' || typeof r.sqliteAvailable !== 'boolean'
    || !Array.isArray(r.agents) || r.agents.length > 64 || !isCount(r.total) || !isTime(r.now)) throw bad();

  const seen = new Set<string>();
  const agents = r.agents.map(entry => validateAntigravitySubagentItem(entry, seen));
  return { id, op: 'antigravity-subagents', status: 'ready', found: r.found, sqliteAvailable: r.sqliteAvailable, agents, total: r.total, now: r.now };
}

export function validateHealthReply(raw: unknown): RemoteHealthReply {
  const bad = () => new Error('Invalid remote health reply');
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || r.op !== 'health' || r.status !== 'ready'
    || !isBoundedString(r.platform, 64) || !isBoundedString(r.arch, 64)
    || !isBoundedString(r.nodeVersion, 64) || typeof r.sqliteAvailable !== 'boolean'
    || !isBoundedString(r.user, 128) || !isBoundedString(r.home, 1024)
    || (r.gitVersion !== null && !isBoundedString(r.gitVersion, 128))
    || !Array.isArray(r.clis) || r.clis.length > 16) throw bad();
  const id = r.id === undefined ? undefined : r.id;
  if (id !== undefined && typeof id !== 'number') throw bad();
  const clis = r.clis.map((entry: unknown): RemoteHealthCliInfo => {
    const c = entry as Record<string, unknown> | null;
    if (!c || typeof c !== 'object' || !isBoundedString(c.id, 32) || !isBoundedString(c.binary, 32)
      || typeof c.found !== 'boolean'
      || (c.path !== undefined && !isBoundedString(c.path, 1024))
      || (c.version !== undefined && !isBoundedString(c.version, 128))) throw bad();
    return {
      id: c.id,
      binary: c.binary,
      found: c.found,
      ...(c.path ? { path: c.path } : {}),
      ...(c.version ? { version: c.version } : {}),
    };
  });
  return {
    id, op: 'health', status: 'ready', platform: r.platform, arch: r.arch,
    nodeVersion: r.nodeVersion, sqliteAvailable: r.sqliteAvailable,
    user: r.user, home: r.home, gitVersion: r.gitVersion, clis,
  };
}

export function validateCodexExecReply(raw: unknown): RemoteCodexExecReply {
  const bad = () => new Error('Invalid remote codex exec reply');
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || r.status !== 'ready') throw bad();
  const id = r.id === undefined ? undefined : r.id;
  if (id !== undefined && typeof id !== 'number') throw bad();

  if (r.op === 'codex-exec-transcript') {
    if (typeof r.found !== 'boolean' || typeof r.text !== 'string' || r.text.length > REMOTE_SUBAGENT_MAX_REPLY_TEXT
      || !isCount(r.offset) || !isCount(r.size) || typeof r.more !== 'boolean') throw bad();
    return { id, op: 'codex-exec-transcript', status: 'ready', found: r.found, text: r.text,
      offset: r.offset, size: r.size, more: r.more, ...(r.reset === true ? { reset: true } : {}) };
  }
  if (r.op !== 'codex-execs' || !Array.isArray(r.threads) || r.threads.length > REMOTE_CODEX_EXEC_MAX_THREADS
    || typeof r.more !== 'boolean' || !isTime(r.now)) throw bad();

  let payload = 0;
  const seen = new Set<string>();
  const threads = r.threads.map((entry: unknown): RemoteCodexExecThread => {
    const t = entry as Record<string, unknown> | null;
    if (!t || typeof t !== 'object' || !isThreadId(t.id) || seen.has(t.id)
      || (t.kind !== 'exec' && t.kind !== 'subagent')
      || (t.kind === 'subagent' && (!isThreadId(t.parentId) || !isThreadId(t.runId)))
      || typeof t.path !== 'string' || !t.path.startsWith('/') || t.path.length > 4096
      || typeof t.live !== 'boolean' || !isCount(t.size) || !isTime(t.mtimeMs)
      || !isCount(t.offset) || t.offset > t.size || typeof t.text !== 'string') throw bad();
    seen.add(t.id);
    payload += t.text.length;
    if (payload > REMOTE_SUBAGENT_MAX_REPLY_TEXT) throw bad();
    return { id: t.id, kind: t.kind, ...(t.kind === 'subagent' ? { parentId: t.parentId as string, runId: t.runId as string } : {}),
      ...(t.review === true ? { review: true } : {}), path: t.path, live: t.live, size: t.size, mtimeMs: t.mtimeMs,
      offset: t.offset, text: t.text, ...(t.reset === true ? { reset: true } : {}) };
  });
  return { id, op: 'codex-execs', status: 'ready', threads, more: r.more, now: r.now };
}

const GIT_STATUS_SET = new Set(['A', 'M', 'D', 'R', 'C', '?', 'U']);
const MAX_GIT_DIFF_FILES = 150;
const MAX_GIT_DIFF_PAYLOAD = 1024 * 1024;

function validateGitDiffFile(entry: unknown, payload: { bytes: number }): RemoteGitDiffFile {
  const bad = () => new Error('Invalid remote git-diff reply');
  const f = entry as Record<string, unknown> | null;
  if (!f || typeof f !== 'object' || !isBoundedString(f.path, 1024) || !f.path
    || typeof f.status !== 'string' || !GIT_STATUS_SET.has(f.status)
    || !isCount(f.additions) || !isCount(f.deletions)
    || typeof f.binary !== 'boolean' || typeof f.patch !== 'string') throw bad();
  payload.bytes += f.patch.length;
  if (payload.bytes > MAX_GIT_DIFF_PAYLOAD) throw bad();
  return {
    path: f.path,
    status: f.status as RemoteGitDiffFile['status'],
    additions: f.additions,
    deletions: f.deletions,
    binary: f.binary,
    patch: f.patch,
    ...(f.truncated === true ? { truncated: true } : {}),
  };
}

export function validateGitDiffReply(raw: unknown): RemoteGitDiffReply {
  const bad = () => new Error('Invalid remote git-diff reply');
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || r.op !== 'git-diff' || r.status !== 'ready'
    || typeof r.isRepo !== 'boolean'
    || (r.branch !== null && !isBoundedString(r.branch, 256))
    || (r.headCommit !== null && !isBoundedString(r.headCommit, 64))
    || !isCount(r.commitsSinceLaunch) || !isCount(r.totalAdditions) || !isCount(r.totalDeletions)
    || !Array.isArray(r.files) || r.files.length > MAX_GIT_DIFF_FILES
    || typeof r.truncated !== 'boolean') throw bad();
  const id = r.id === undefined ? undefined : r.id;
  if (id !== undefined && typeof id !== 'number') throw bad();
  const payload = { bytes: 0 };
  const files = r.files.map(entry => validateGitDiffFile(entry, payload));
  return {
    id, op: 'git-diff', status: 'ready', isRepo: r.isRepo,
    branch: r.branch, headCommit: r.headCommit,
    commitsSinceLaunch: r.commitsSinceLaunch,
    totalAdditions: r.totalAdditions, totalDeletions: r.totalDeletions,
    files, truncated: r.truncated,
  };
}

/** Validate any reply that names an `op`. */
export function validateChildReply(raw: unknown): RemoteChildReply {
  const op = (raw as { op?: unknown } | null)?.op;
  if (op === 'codex-execs' || op === 'codex-exec-transcript') return validateCodexExecReply(raw);
  if (op === 'antigravity-subagents' || op === 'antigravity-subagent-transcript') return validateAntigravitySubagentReply(raw);
  if (op === 'health') return validateHealthReply(raw);
  if (op === 'git-diff') return validateGitDiffReply(raw);
  return validateSubagentReply(raw);
}
