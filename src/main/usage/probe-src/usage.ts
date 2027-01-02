import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  RemoteUsageCli,
  RemoteUsageReply,
  RemoteUsageRequest,
  RemoteUsageSource,
  RemoteUsageSubagentChunk,
  RemoteUsageSubagentCursor,
} from '../remote-protocol';
import {
  MAX_CHUNK,
  MAX_LINE,
  UUID_RE,
  antigravityTranscriptPath,
  buildContext,
  clip,
  codexMeta,
  count,
  fileUriToPosixPath,
  firstLine,
  inside,
  isObj,
  numberFields,
  openAntigravityDb,
  openRegular,
  validIso,
  within,
  type ProbeContext,
} from './common';

const CLAUDE_SUBAGENT_FILE_RE = /^agent-[A-Za-z0-9_-]{1,64}\.jsonl$/;
const SUBAGENT_USAGE_MAX_FILES = 50;
const SUBAGENT_USAGE_BUDGET = MAX_CHUNK;
const CLAUDE_SUBAGENT_DEPTH = 2;
const ANTIGRAVITY_CHILD_DEPTH = 4;

function codexCounters(value: unknown): Record<string, number> | null {
  if (!isObj(value)) return null;
  const fields = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'output_tokens', 'reasoning_output_tokens', 'total_tokens'];
  // Reject malformed counters rather than turning them into measured zeros.
  for (const name of fields) {
    const v = value[name];
    if (v !== undefined && (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0)) return null;
  }
  return numberFields(value, fields);
}

function sanitizeClaude(entry: Record<string, unknown>, timestamp: string | undefined): Record<string, unknown> | null {
  if (entry.type !== 'assistant' || !isObj(entry.message) || !isObj(entry.message.usage)) return null;
  const u = entry.message.usage;
  const usage: Record<string, unknown> = numberFields(u, ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens']);
  if (isObj(u.cache_creation)) {
    usage.cache_creation = numberFields(u.cache_creation, ['ephemeral_5m_input_tokens', 'ephemeral_1h_input_tokens']);
  }
  return {
    type: 'assistant',
    timestamp,
    message: { id: clip(entry.message.id, 200), model: clip(entry.message.model, 200), usage },
  };
}

function sanitizeCodex(entry: Record<string, unknown>, nativeSessionId: string, timestamp: string | undefined): Record<string, unknown> | null {
  const payload = isObj(entry.payload) ? entry.payload : null;
  if (!payload) return null;
  if (entry.type === 'turn_context') {
    const collab = isObj(payload.collaboration_mode) && isObj(payload.collaboration_mode.settings)
      ? payload.collaboration_mode.settings : null;
    const effort = payload.effort ?? collab?.reasoning_effort;
    return {
      type: 'turn_context',
      timestamp,
      payload: {
        model: clip(payload.model, 200),
        effort: clip(effort, 200),
        ...numberFields(payload, ['model_context_window']),
      },
    };
  }
  if (entry.type === 'event_msg' && payload.type === 'task_started') {
    return { type: 'event_msg', timestamp, payload: { type: 'task_started', ...numberFields(payload, ['model_context_window']) } };
  }
  if (entry.type === 'event_msg' && payload.type === 'token_count' && isObj(payload.info)) {
    const info = payload.info;
    return {
      type: 'event_msg',
      timestamp,
      payload: {
        type: 'token_count',
        info: {
          last_token_usage: codexCounters(info.last_token_usage),
          total_token_usage: codexCounters(info.total_token_usage),
          ...numberFields(info, ['model_context_window']),
        },
      },
    };
  }
  if (entry.type === 'token_usage_record') {
    // Parent request records copied into a fork's history are not its spend.
    if (payload.thread_id !== nativeSessionId) return null;
    return {
      type: 'token_usage_record',
      timestamp,
      payload: {
        thread_id: nativeSessionId,
        usage: codexCounters(payload.usage),
        thread_token_usage: codexCounters(payload.thread_token_usage),
      },
    };
  }
  return null;
}

function sanitizeAntigravity(entry: Record<string, unknown>): Record<string, unknown> | null {
  if (entry.type !== 'PLANNER_RESPONSE') return null;
  const model = clip(entry.model, 200);
  if (!model) return null;
  const hasTokens = typeof entry.input_tokens === 'number'
    || typeof entry.output_tokens === 'number'
    || typeof entry.cache_read_tokens === 'number';
  if (!hasTokens) return null;
  const out: Record<string, unknown> = {
    type: 'PLANNER_RESPONSE',
    model,
    created_at: validIso(entry.created_at),
    ...numberFields(entry, ['input_tokens', 'cache_read_tokens', 'output_tokens']),
  };
  if (typeof entry.step_index === 'number' && Number.isSafeInteger(entry.step_index) && entry.step_index >= 0) {
    out.step_index = entry.step_index;
  }
  const responseId = clip(entry.response_id, 128);
  if (responseId) out.response_id = responseId;
  return out;
}

export function sanitizeEntry(cli: RemoteUsageCli, entry: Record<string, unknown>, nativeSessionId: string): Record<string, unknown> | null {
  if (cli === 'antigravity') return sanitizeAntigravity(entry);
  const timestamp = validIso(entry.timestamp);
  if (cli === 'claude') return sanitizeClaude(entry, timestamp);
  return sanitizeCodex(entry, nativeSessionId, timestamp);
}

// Claude appends a hash we cannot recompute to project names over 200 chars,
// so fall back to the one transcript carrying this session id.
function findClaudeTranscript(root: string, name: string): string | null {
  let dirs: string[];
  try { dirs = fs.readdirSync(root); } catch { return null; }
  const found = dirs.map(dir => path.join(root, dir, name)).filter(f => {
    try { return fs.statSync(f).isFile(); } catch { return false; }
  });
  return found.length === 1 ? found[0] : null;
}

function forMarkedProcFds(marker: string, visit: (target: string) => void): void {
  let pids: string[];
  try { pids = fs.readdirSync('/proc'); } catch { return; }
  for (const pid of pids) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      const env = fs.readFileSync('/proc/' + pid + '/environ', 'utf8').split('\0');
      if (!env.includes('TETHER_USAGE_SESSION_ID=' + marker)) continue;
      for (const fd of fs.readdirSync('/proc/' + pid + '/fd')) {
        try { visit(fs.readlinkSync('/proc/' + pid + '/fd/' + fd)); } catch { /* closed fd */ }
      }
    } catch { /* exited pid */ }
  }
}

function resolveCodexFromProc(ctx: ProbeContext, marker: string, nativeId: string | undefined): { file: string; nativeId: string } | null {
  if (process.platform !== 'linux') throw new Error('unsupported-platform');
  const candidates = new Map<string, string>();
  forMarkedProcFds(marker, candidate => {
    if (!inside(ctx, candidate)) return;
    const meta = codexMeta(candidate);
    if (meta && (meta.source === 'cli' || meta.source === undefined) && (!nativeId || nativeId === meta.id)) {
      candidates.set(candidate, meta.id as string);
    }
  });
  if (candidates.size !== 1) return null;
  const [file, id] = candidates.entries().next().value as [string, string];
  return { file, nativeId: id };
}

function extractBrainUuid(ctx: ProbeContext, file: string): string | null {
  let rel = '';
  if (within(ctx.realRoot, file)) rel = path.relative(ctx.realRoot, file);
  else if (within(ctx.root, file)) rel = path.relative(ctx.root, file);
  if (!rel) return null;
  const first = rel.split(path.sep)[0];
  return UUID_RE.test(first) ? first : null;
}

function resolveAntigravityFromProc(ctx: ProbeContext, marker: string, exclude: Set<string>): { file: string; nativeId: string } | null {
  if (process.platform !== 'linux') return null;
  const ids = new Set<string>();
  forMarkedProcFds(marker, target => {
    const id = extractBrainUuid(ctx, target);
    if (id && !exclude.has(id)) ids.add(id);
  });
  if (ids.size !== 1) return null;
  const nativeId = ids.values().next().value as string;
  const file = antigravityTranscriptPath(ctx.root, nativeId);
  return file ? { file, nativeId } : null;
}

function workspaceMatches(workspaceUris: unknown, cwdCandidates: Set<string>): boolean {
  if (typeof workspaceUris !== 'string') return false;
  let parsed: unknown;
  try { parsed = JSON.parse(workspaceUris); } catch { return false; }
  if (!Array.isArray(parsed)) return false;
  for (const item of parsed) {
    if (typeof item !== 'string') continue;
    const p = fileUriToPosixPath(item);
    if (!p) continue;
    const normalized = path.resolve(p);
    if (cwdCandidates.has(normalized)) return true;
    try {
      if (cwdCandidates.has(fs.realpathSync(normalized))) return true;
    } catch { /* missing path */ }
  }
  return false;
}

function matchAntigravityRow(
  ctx: ProbeContext,
  row: { conversation_id?: unknown; workspace_uris?: unknown },
  cwdSet: Set<string>,
  startedAtMs: number,
  exclude: Set<string>,
): { file: string; nativeId: string } | null {
  const id = row.conversation_id;
  if (typeof id !== 'string' || !UUID_RE.test(id) || exclude.has(id)) return null;
  if (!workspaceMatches(row.workspace_uris, cwdSet)) return null;
  const file = antigravityTranscriptPath(ctx.root, id);
  if (!file) return null;
  try {
    const st = fs.statSync(file);
    const createdMs = st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs;
    if (createdMs >= startedAtMs - 2_000 || st.mtimeMs >= startedAtMs) return { file, nativeId: id };
  } catch { /* ignore */ }
  return null;
}

function resolveAntigravityFromDb(ctx: ProbeContext, startedAtMs: number | undefined, exclude: Set<string>): { file: string; nativeId: string } | null {
  if (typeof startedAtMs !== 'number' || !Number.isFinite(startedAtMs)) return null;
  const { db } = openAntigravityDb(ctx.home);
  if (!db) return null;
  try {
    const cwdSet = new Set<string>([path.resolve(ctx.cwd)]);
    try { cwdSet.add(fs.realpathSync(ctx.cwd)); } catch { /* ignore */ }
    const rows = db.prepare(`
      SELECT conversation_id, workspace_uris
      FROM conversation_summaries
      WHERE parent_conversation_id = '' AND step_count > 0
      ORDER BY last_modified_time DESC
      LIMIT 40
    `).all() as Array<{ conversation_id?: unknown; workspace_uris?: unknown }>;

    const matches = rows
      .map(row => matchAntigravityRow(ctx, row, cwdSet, startedAtMs, exclude))
      .filter((m): m is { file: string; nativeId: string } => m !== null);
    return matches.length === 1 ? matches[0] : null;
  } catch {
    return null;
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}

function resolveClaudeSource(ctx: ProbeContext, nativeId: string | undefined): { file: string; nativeId: string } | null {
  if (!nativeId || !/^[a-zA-Z0-9-]+$/.test(nativeId)) return null;
  let realCwd = ctx.cwd;
  try { realCwd = fs.realpathSync(ctx.cwd); } catch { /* ignore */ }
  let file = path.join(ctx.root, realCwd.replace(/[^a-zA-Z0-9]/g, '-'), nativeId + '.jsonl');
  if (!fs.existsSync(file)) file = findClaudeTranscript(ctx.root, nativeId + '.jsonl') || file;
  return { file, nativeId };
}

function resolveAntigravitySource(ctx: ProbeContext, req: RemoteUsageRequest): { file: string; nativeId: string } | null {
  if (req.nativeSessionId && UUID_RE.test(req.nativeSessionId)) {
    const file = antigravityTranscriptPath(ctx.root, req.nativeSessionId);
    return file ? { file, nativeId: req.nativeSessionId } : null;
  }
  const exclude = new Set<string>(Array.isArray(req.excludeIds) ? req.excludeIds.filter(id => typeof id === 'string') : []);
  return resolveAntigravityFromProc(ctx, req.marker, exclude) ?? resolveAntigravityFromDb(ctx, req.startedAtMs, exclude);
}

function resolveSource(ctx: ProbeContext, req: RemoteUsageRequest): RemoteUsageSource | null {
  let found: { file: string; nativeId: string } | null = null;
  if (req.cli === 'claude') found = resolveClaudeSource(ctx, req.nativeSessionId);
  else if (req.cli === 'codex') found = resolveCodexFromProc(ctx, req.marker, req.nativeSessionId);
  else if (req.cli === 'antigravity') found = resolveAntigravitySource(ctx, req);
  if (!found) return null;
  try {
    const stat = fs.statSync(found.file);
    if (!stat.isFile()) return null;
    return { scope: ctx.scope, path: found.file, nativeSessionId: found.nativeId, identity: '' };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw error;
  }
}

function readCompleteBuffer(fd: number, start: number, fileSize: number, budget: number): { buf: Buffer; end: number } {
  let size = Math.min(budget, fileSize - start);
  while (true) {
    const raw = Buffer.alloc(size);
    const n = fs.readSync(fd, raw, 0, size, start);
    const buf = raw.subarray(0, n);
    const end = buf.lastIndexOf(10) + 1;
    if (end || n < size || start + size >= fileSize) return { buf, end };
    if (size >= MAX_LINE) throw new Error('line-too-large');
    size = Math.min(size * 2, MAX_LINE, fileSize - start);
  }
}

function sanitizeJsonlBuffer(buf: Buffer, end: number, cli: RemoteUsageCli, nativeSessionId: string): string {
  const records: string[] = [];
  for (const line of buf.subarray(0, end).toString('utf8').split('\n')) {
    if (!line) continue;
    try {
      const entry = JSON.parse(line) as unknown;
      if (!isObj(entry)) continue;
      const safe = sanitizeEntry(cli, entry, nativeSessionId);
      if (safe) records.push(JSON.stringify(safe));
    } catch { /* skip malformed line */ }
  }
  return records.length ? records.join('\n') + '\n' : '';
}

function readSanitizedChunk(
  fd: number,
  cli: RemoteUsageCli,
  nativeSessionId: string,
  cursor: { offset: number; identity: string },
  budget: number,
  verifyCodexHeader: boolean,
): { identity: string; reset: boolean; offset: number; more: boolean; text: string; bytesRead: number } {
  const stat = fs.fstatSync(fd);
  if (!stat.isFile()) throw new Error('not-file');
  const header = firstLine(fd);
  if (verifyCodexHeader && header) {
    const parsed = JSON.parse(header) as { payload?: { id?: unknown } };
    if (parsed.payload?.id !== nativeSessionId) throw new Error('source-changed');
  }
  const identity = [stat.dev, stat.ino, crypto.createHash('sha256').update(header).digest('hex')].join(':');
  const reset = cursor.identity !== identity || stat.size < cursor.offset;
  const start = reset ? 0 : cursor.offset;
  if (start >= stat.size) {
    return { identity, reset, offset: start, more: false, text: '', bytesRead: 0 };
  }
  const { buf, end } = readCompleteBuffer(fd, start, stat.size, budget);
  return {
    identity,
    reset,
    offset: start + end,
    more: end > 0 && start + end < stat.size,
    text: sanitizeJsonlBuffer(buf, end, cli, nativeSessionId),
    bytesRead: end,
  };
}

function listClaudeSubagentFiles(dir: string, prefix: string, depth: number, found: string[]): void {
  if (found.length >= SUBAGENT_USAGE_MAX_FILES) return;
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (found.length >= SUBAGENT_USAGE_MAX_FILES) return;
    if (entry.isFile() && CLAUDE_SUBAGENT_FILE_RE.test(entry.name)) found.push(prefix + entry.name);
    else if (entry.isDirectory() && depth < CLAUDE_SUBAGENT_DEPTH) {
      listClaudeSubagentFiles(path.join(dir, entry.name), `${prefix}${entry.name}/`, depth + 1, found);
    }
  }
}

function expandDescendantStep(
  stmt: { all(...params: unknown[]): unknown[] },
  frontier: string[],
  seen: Set<string>,
  found: string[],
): string[] {
  const next: string[] = [];
  for (const pid of frontier) {
    const rows = stmt.all(pid) as Array<{ conversation_id?: unknown }>;
    for (const row of rows) {
      const cid = row.conversation_id;
      if (typeof cid !== 'string' || !UUID_RE.test(cid) || seen.has(cid)) continue;
      seen.add(cid);
      found.push(cid);
      next.push(cid);
      if (found.length >= SUBAGENT_USAGE_MAX_FILES) return next;
    }
  }
  return next;
}

function listAntigravityDescendantIds(antigravityHome: string, parentSessionId: string): string[] {
  const { db } = openAntigravityDb(antigravityHome);
  if (!db) return [];
  try {
    const stmt = db.prepare('SELECT conversation_id FROM conversation_parents WHERE parent_id = ?');
    const seen = new Set<string>([parentSessionId]);
    const found: string[] = [];
    let frontier = [parentSessionId];
    for (let depth = 0; depth < ANTIGRAVITY_CHILD_DEPTH && frontier.length > 0 && found.length < SUBAGENT_USAGE_MAX_FILES; depth++) {
      frontier = expandDescendantStep(stmt, frontier, seen, found);
    }
    return found;
  } catch {
    return [];
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}

function listSubagentTargets(ctx: ProbeContext, req: RemoteUsageRequest, source: RemoteUsageSource): Array<{ id: string; filePath: string }> {
  const targets: Array<{ id: string; filePath: string }> = [];
  if (req.cli === 'claude') {
    const subDir = path.join(source.path.replace(/\.jsonl$/i, ''), 'subagents');
    const files: string[] = [];
    listClaudeSubagentFiles(subDir, '', 0, files);
    for (const rel of files) targets.push({ id: rel, filePath: path.join(subDir, ...rel.split('/')) });
  } else if (req.cli === 'antigravity') {
    for (const childId of listAntigravityDescendantIds(ctx.home, source.nativeSessionId)) {
      const filePath = antigravityTranscriptPath(ctx.root, childId);
      if (filePath) targets.push({ id: childId, filePath });
    }
  }
  return targets;
}

function readSubagentTargetChunk(
  ctx: ProbeContext,
  cli: RemoteUsageCli,
  nativeSessionId: string,
  target: { id: string; filePath: string },
  prev: RemoteUsageSubagentCursor | undefined,
  budget: number,
): { chunk: RemoteUsageSubagentChunk; bytesRead: number } | null {
  const cursor = { offset: count(prev?.offset), identity: typeof prev?.identity === 'string' ? prev.identity : '' };
  const fd = openRegular(ctx.realRoot, target.filePath);
  if (fd === undefined) return null;
  try {
    const st = fs.fstatSync(fd);
    if (cursor.identity && st.size === cursor.offset) return null;
    const chunk = readSanitizedChunk(fd, cli, nativeSessionId, cursor, budget, false);
    if (!chunk.reset && chunk.offset === cursor.offset && !chunk.text) return null;
    return {
      bytesRead: chunk.bytesRead,
      chunk: { id: target.id, identity: chunk.identity, offset: chunk.offset, reset: chunk.reset, text: chunk.text, more: chunk.more },
    };
  } catch {
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

function collectSubagentUsageChunks(
  ctx: ProbeContext,
  req: RemoteUsageRequest,
  source: RemoteUsageSource,
): RemoteUsageSubagentChunk[] | undefined {
  if (!isObj(req.subagentCursors)) return undefined;
  const cursors = req.subagentCursors as Record<string, RemoteUsageSubagentCursor>;
  const targets = listSubagentTargets(ctx, req, source);
  let budget = SUBAGENT_USAGE_BUDGET;
  const chunks: RemoteUsageSubagentChunk[] = [];
  for (const target of targets) {
    if (budget < 4096) break;
    const prev = isObj(cursors[target.id]) ? cursors[target.id] : undefined;
    const result = readSubagentTargetChunk(ctx, req.cli, source.nativeSessionId, target, prev, budget);
    if (!result) continue;
    budget -= result.bytesRead;
    chunks.push(result.chunk);
  }
  return chunks.length > 0 ? chunks : undefined;
}

function readUsage(ctx: ProbeContext, req: RemoteUsageRequest, source: RemoteUsageSource): RemoteUsageReply {
  if (source.scope !== ctx.scope || !inside(ctx, source.path)) throw new Error('source-changed');
  const fd = fs.openSync(source.path, 'r');
  let mainChunk: ReturnType<typeof readSanitizedChunk>;
  try {
    mainChunk = readSanitizedChunk(
      fd,
      req.cli,
      source.nativeSessionId,
      req.cursor ?? { offset: 0, identity: '' },
      MAX_CHUNK,
      req.cli === 'codex',
    );
  } finally {
    fs.closeSync(fd);
  }
  const subagents = collectSubagentUsageChunks(ctx, req, source);
  return {
    status: 'ready',
    source: { ...source, identity: mainChunk.identity },
    reset: mainChunk.reset,
    offset: mainChunk.offset,
    more: mainChunk.more,
    text: mainChunk.text,
    ...(subagents ? { subagents } : {}),
  };
}

export function handleUsage(req: RemoteUsageRequest): RemoteUsageReply {
  const ctx = buildContext(req);
  const source = req.source || resolveSource(ctx, req);
  if (!source) return { status: 'pending' };
  return req.cursor ? readUsage(ctx, req, source) : { status: 'ready', source };
}
