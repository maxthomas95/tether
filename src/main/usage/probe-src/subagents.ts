import fs from 'node:fs';
import path from 'node:path';
import type {
  RemoteAntigravitySubagentItem,
  RemoteAntigravitySubagentListReply,
  RemoteAntigravitySubagentReply,
  RemoteAntigravitySubagentRequest,
  RemoteAntigravitySubagentTranscriptReply,
  RemoteSubagentFile,
  RemoteSubagentListReply,
  RemoteSubagentReply,
  RemoteSubagentRequest,
  RemoteSubagentTranscriptReply,
} from '../remote-protocol';
import {
  SUB_META,
  SUB_OUT,
  SUB_READ,
  SUB_VIEW,
  SUB_WINDOW,
  UUID_RE,
  antigravityTranscriptPath,
  buildContext,
  clip,
  count,
  isDir,
  isObj,
  openAntigravityDb,
  openRegular,
  readLines,
  type ProbeContext,
  type SqliteDatabase,
} from './common';

const SUB_AGENTS = 50;
const SUB_SCAN = 1000;
const SUB_FILE = /^agent-([A-Za-z0-9_-]{1,64})\.jsonl$/;
const SUB_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SUB_SPAWN = new Set(['Agent', 'Task']);
const AGY_MAX_DEPTH = 4;
const AGY_MAX_LISTED = 64;
const AGY_META_BYTES = 4 * 1024 * 1024;
const AGY_MAX_SUMMARY = 180;

function subagentsDir(ctx: ProbeContext, req: RemoteSubagentRequest): { dir: string; project: string } | null {
  const sid = req.sessionId;
  if (typeof sid !== 'string' || !UUID_RE.test(sid)) throw new Error('bad-session');
  const at = (project: string) => path.join(ctx.root, project, sid, 'subagents');
  const hint = typeof req.project === 'string' && req.project && path.basename(req.project) === req.project ? req.project : null;
  if (hint && isDir(at(hint))) return { dir: at(hint), project: hint };
  let realCwd = ctx.cwd;
  try { realCwd = fs.realpathSync(ctx.cwd); } catch { /* ignore */ }
  const direct = realCwd.replace(/[^a-zA-Z0-9]/g, '-');
  if (isDir(at(direct))) return { dir: at(direct), project: direct };
  if (req.scan === false) return null;
  let names: string[];
  try { names = fs.readdirSync(ctx.root); } catch { return null; }
  const found = names.filter(name => isDir(at(name)));
  return found.length === 1 ? { dir: at(found[0]), project: found[0] } : null;
}

function slimUserBlocks(items: unknown[], prompt: { taken: boolean }): Record<string, unknown> {
  const blocks: Array<{ type: 'text'; text: string }> = [];
  let chars = 0;
  let results = false;
  for (const b of items) {
    if (!isObj(b)) continue;
    if (b.type === 'tool_result') {
      results = true;
    } else if (b.type === 'text' && typeof b.text === 'string' && chars < 400 && !prompt.taken) {
      blocks.push({ type: 'text', text: b.text.slice(0, 400) });
      chars += b.text.length;
    }
  }
  if (!results && blocks.some(b => b.text.trim())) prompt.taken = true;
  return { content: results ? [{ type: 'tool_result' }] : blocks };
}

function slimUserMessage(m: Record<string, unknown>, prompt: { taken: boolean }): Record<string, unknown> {
  if (typeof m.content === 'string') {
    const body = prompt.taken ? '' : m.content.trimStart().slice(0, 400);
    if (body.trim()) prompt.taken = true;
    return { content: body };
  }
  return Array.isArray(m.content) ? slimUserBlocks(m.content, prompt) : {};
}

function slimAssistantMessage(e: Record<string, unknown>, m: Record<string, unknown>, out: Record<string, unknown>): void {
  const message: Record<string, unknown> = {};
  const model = clip(m.model, 100);
  const id = clip(m.id, 128);
  if (model) message.model = model;
  if (id) message.id = id;
  if (isObj(m.usage)) {
    const usage: Record<string, number> = {};
    for (const k of ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']) {
      const val = m.usage[k];
      if (typeof val === 'number' && Number.isFinite(val)) usage[k] = val;
    }
    message.usage = usage;
  }
  if (Array.isArray(m.content)) {
    message.content = m.content
      .filter((b): b is Record<string, unknown> => isObj(b) && b.type === 'tool_use' && typeof b.name === 'string' && SUB_SPAWN.has(b.name) && typeof b.id === 'string' && b.id.length <= 256)
      .map(b => ({ type: 'tool_use', name: b.name, id: b.id }));
  }
  out.message = message;
  const effort = clip(e.effort, 40);
  if (effort) out.effort = effort;
  for (const k of ['requestId', 'uuid']) {
    const v = clip(e[k], 128);
    if (v) out[k] = v;
  }
}

function slimLine(line: string, prompt: { taken: boolean }): string | null {
  const text = line.trim();
  if (!text.startsWith('{')) return null;
  let e: unknown;
  try { e = JSON.parse(text); } catch { return null; }
  if (!isObj(e) || e.type === 'fork-context-ref') return null;
  const out: Record<string, unknown> = {};
  if (typeof e.type === 'string' && e.type.length <= 40) out.type = e.type;
  if (typeof e.timestamp === 'string' && e.timestamp.length <= 64) out.timestamp = e.timestamp;
  const m = isObj(e.message) ? e.message : null;
  if (out.type === 'user' && m) out.message = slimUserMessage(m, prompt);
  else if (out.type === 'assistant' && m) slimAssistantMessage(e, m, out);
  return JSON.stringify(out);
}

function slimLines(buf: Buffer, cap: number, prompt: { taken: boolean }): { text: string; consumed: number } {
  let out = '';
  let pos = 0;
  while (pos < buf.length) {
    const nl = buf.indexOf(10, pos);
    const taken = prompt.taken;
    const slim = slimLine(buf.toString('utf8', pos, nl), prompt);
    if (slim && out && out.length + slim.length + 1 > cap) {
      prompt.taken = taken;
      break;
    }
    if (slim) out += slim + '\n';
    pos = nl + 1;
  }
  return { text: out, consumed: pos };
}

function metaOf(dir: string, id: string, heldMtime: number): { metaMtimeMs: number; meta?: string } {
  let mtimeMs = 0;
  let text: string | undefined;
  try {
    const file = path.join(dir, 'agent-' + id + '.meta.json');
    const st = fs.statSync(file);
    mtimeMs = st.mtimeMs;
    if (mtimeMs !== heldMtime) text = st.size <= SUB_META ? fs.readFileSync(file, 'utf8') : '';
  } catch {
    if (heldMtime !== 0) text = '';
  }
  return { metaMtimeMs: mtimeMs, ...(text === undefined ? {} : { meta: text }) };
}

function readSubagentDelta(
  dir: string,
  f: { id: string; size: number },
  offset: number,
  reset: boolean,
  hasPrompt: boolean,
  budget: { raw: number; out: number },
): { offset: number; text: string; more: boolean } {
  let fd: number | undefined;
  try {
    fd = fs.openSync(path.join(dir, 'agent-' + f.id + '.jsonl'), 'r');
    const read = readLines(fd, f.size, offset, Math.min(SUB_WINDOW, budget.raw));
    const slim = read.buf.length ? slimLines(read.buf, budget.out, { taken: !reset && hasPrompt }) : { text: '', consumed: 0 };
    const next = read.buf.length ? offset + slim.consumed : read.next;
    budget.raw -= next - offset;
    budget.out -= slim.text.length;
    const more = next !== offset && (slim.consumed < read.buf.length || !read.eof);
    return { offset: next, text: slim.text, more };
  } catch {
    return { offset, text: '', more: false };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function readOneClaudeSubagent(
  dir: string,
  f: { id: string; size: number; mtimeMs: number; birthMs: number },
  mine: { offset?: number; metaMtimeMs?: number; prompt?: boolean },
  budget: { raw: number; out: number },
): { entry: RemoteSubagentFile; more: boolean } {
  let offset = count(mine.offset);
  const reset = offset > f.size;
  if (reset) offset = 0;
  let text = '';
  let more = false;
  if (offset < f.size && budget.raw >= 4096 && budget.out >= 8192) {
    const delta = readSubagentDelta(dir, f, offset, reset, mine.prompt === true, budget);
    offset = delta.offset;
    text = delta.text;
    more = delta.more;
  } else if (offset < f.size) {
    more = true;
  }
  const meta = metaOf(dir, f.id, mine.metaMtimeMs === undefined ? -1 : mine.metaMtimeMs);
  return {
    entry: { ...f, offset, ...(reset ? { reset: true } : {}), text, ...meta },
    more,
  };
}

function scanClaudeSubagentFiles(dir: string, names: string[]): Array<{ id: string; size: number; mtimeMs: number; birthMs: number }> {
  const present: Array<{ id: string; size: number; mtimeMs: number; birthMs: number }> = [];
  let seen = 0;
  for (const name of names) {
    const match = SUB_FILE.exec(name);
    if (!match) continue;
    if (++seen > SUB_SCAN) break;
    try {
      const st = fs.statSync(path.join(dir, name));
      if (st.isFile()) present.push({ id: match[1], size: st.size, mtimeMs: st.mtimeMs, birthMs: st.birthtimeMs });
    } catch { /* ignore */ }
  }
  present.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.id < b.id ? -1 : 1));
  return present;
}

function listClaudeSubagents(ctx: ProbeContext, req: RemoteSubagentRequest): RemoteSubagentListReply {
  const base: RemoteSubagentListReply = { op: 'subagents', status: 'ready', found: false, total: 0, more: false, agents: [], now: Date.now() };
  const located = subagentsDir(ctx, req);
  let names: string[];
  try { names = located ? fs.readdirSync(located.dir) : []; } catch { names = []; }
  if (!located || !names.length) return { ...base, found: !!located, project: located?.project };

  const present = scanClaudeSubagentFiles(located.dir, names);
  const held = new Map(Object.entries(isObj(req.known) ? req.known : {}));
  const budget = { raw: SUB_READ, out: SUB_OUT };
  let more = false;
  const agents: RemoteSubagentFile[] = [];
  for (const f of present.slice(0, SUB_AGENTS)) {
    const mine = (held.get(f.id) as { offset?: number; metaMtimeMs?: number; prompt?: boolean } | undefined) || {};
    const one = readOneClaudeSubagent(located.dir, f, mine, budget);
    if (one.more) more = true;
    agents.push(one.entry);
  }
  return { ...base, found: true, project: located.project, agents, total: present.length, more };
}

function readClaudeSubagentTranscript(ctx: ProbeContext, req: RemoteSubagentRequest): RemoteSubagentTranscriptReply {
  const base: RemoteSubagentTranscriptReply = { op: 'subagent-transcript', status: 'ready', found: false, text: '', offset: 0, size: 0, more: false };
  if (typeof req.agentId !== 'string' || !SUB_ID.test(req.agentId)) throw new Error('bad-agent');
  const located = subagentsDir(ctx, req);
  if (!located) return base;
  let fd: number | undefined;
  try { fd = fs.openSync(path.join(located.dir, 'agent-' + req.agentId + '.jsonl'), 'r'); } catch { return { ...base, project: located.project }; }
  try {
    const size = fs.fstatSync(fd).size;
    let offset = count(req.offset);
    const reset = offset > size;
    if (reset) offset = 0;
    const read = readLines(fd, size, offset, SUB_VIEW);
    return {
      ...base,
      found: true,
      project: located.project,
      text: read.buf.toString('utf8'),
      offset: read.next,
      size,
      ...(reset ? { reset: true } : {}),
      more: !read.eof && read.next > offset,
    };
  } finally {
    fs.closeSync(fd);
  }
}

export function handleClaudeSubagents(req: RemoteSubagentRequest): RemoteSubagentReply {
  if (req.cli !== 'claude') throw new Error('bad-cli');
  const ctx = buildContext(req);
  return req.op === 'subagents' ? listClaudeSubagents(ctx, req) : readClaudeSubagentTranscript(ctx, req);
}

// === Antigravity remote subagents ===

function parseSummaryIso(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return new Date(0).toISOString();
  const normalized = raw.includes('T') ? raw : raw.replace(' ', 'T');
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? new Date(0).toISOString() : new Date(ms).toISOString();
}

function isRunningSummary(row: Record<string, unknown>): boolean {
  if (row.killed === 1 || row.killed === true) return false;
  if (row.not_fully_idle === 1 || row.not_fully_idle === true) return true;
  return typeof row.status === 'string' && row.status.toUpperCase().includes('RUNNING');
}

function stepResponseKey(step: Record<string, unknown>): string | null {
  if (typeof step.response_id === 'string' && step.response_id.trim()) return `r:${step.response_id}`;
  if (typeof step.step_index === 'number') return `s:${step.step_index}`;
  return null;
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function readBoundedMetaText(realRoot: string, filePath: string | null): string | null {
  if (!filePath) return null;
  const fd = openRegular(realRoot, filePath);
  if (fd === undefined) return null;
  try {
    const size = Math.min(fs.fstatSync(fd).size, AGY_META_BYTES);
    const buf = Buffer.alloc(size);
    const n = fs.readSync(fd, buf, 0, size, 0);
    return buf.subarray(0, n).toString('utf8');
  } catch {
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

function foldAntigravityMetaStep(
  step: Record<string, unknown>,
  seen: Set<string>,
  tokens: RemoteAntigravitySubagentItem['tokens'],
): string | undefined {
  if (step.type !== 'PLANNER_RESPONSE') return undefined;
  const model = nonEmpty(step.model)?.slice(0, 200);
  const key = stepResponseKey(step);
  if (key && seen.has(key)) return model;
  if (key) seen.add(key);
  tokens.input += count(step.input_tokens);
  tokens.output += count(step.output_tokens);
  tokens.cacheRead += count(step.cache_read_tokens);
  return model;
}

function summarizeAntigravityMeta(realRoot: string, filePath: string | null): {
  tokens: RemoteAntigravitySubagentItem['tokens'];
  model?: string;
  startedAt?: string;
  lastActivityAt?: string;
} {
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const raw = readBoundedMetaText(realRoot, filePath);
  if (!raw) return { tokens };

  const seen = new Set<string>();
  let model: string | undefined;
  let startedAt: string | undefined;
  let lastActivityAt: string | undefined;
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    let step: unknown;
    try { step = JSON.parse(trimmed); } catch { continue; }
    if (!isObj(step)) continue;
    const at = nonEmpty(step.created_at);
    if (at) { startedAt ??= at; lastActivityAt = at; }
    model = foldAntigravityMetaStep(step, seen, tokens) ?? model;
  }
  return { tokens, model, startedAt, lastActivityAt };
}

function buildAntigravityChildItem(
  ctx: ProbeContext,
  childId: string,
  parentId: string,
  rootSessionId: string,
  depth: number,
  summary: Record<string, unknown>,
): RemoteAntigravitySubagentItem {
  const meta = summarizeAntigravityMeta(ctx.realRoot, antigravityTranscriptPath(ctx.root, childId));
  const modifiedIso = parseSummaryIso(summary.last_modified_time);
  const agentType = nonEmpty(summary.agent_name)?.slice(0, 128) ?? 'subagent';
  const description = (nonEmpty(summary.title) ?? nonEmpty(summary.preview) ?? '').slice(0, AGY_MAX_SUMMARY);
  return {
    id: childId,
    agentType,
    description,
    ...(meta.model ? { model: meta.model } : {}),
    depth,
    ...(parentId === rootSessionId ? {} : { parentId }),
    state: isRunningSummary(summary) ? 'running' : 'done',
    startedAt: meta.startedAt ?? modifiedIso,
    lastActivityAt: meta.lastActivityAt ?? modifiedIso,
    tokens: meta.tokens,
  };
}

function walkAntigravityChildren(
  db: SqliteDatabase,
  ctx: ProbeContext,
  rootSessionId: string,
): RemoteAntigravitySubagentItem[] {
  const childQuery = db.prepare('SELECT conversation_id FROM conversation_parents WHERE parent_id = ?');
  const summaryQuery = db.prepare(`
    SELECT conversation_id, title, preview, last_modified_time, status, agent_name, not_fully_idle, killed
    FROM conversation_summaries WHERE conversation_id = ?
  `);
  const visited = new Set<string>([rootSessionId]);
  const collected: RemoteAntigravitySubagentItem[] = [];

  const walk = (parentId: string, depth: number) => {
    if (depth > AGY_MAX_DEPTH) return;
    const rows = childQuery.all(parentId) as Array<{ conversation_id?: unknown }>;
    const batch: RemoteAntigravitySubagentItem[] = [];
    for (const row of rows) {
      const childId = row.conversation_id;
      if (typeof childId !== 'string' || !UUID_RE.test(childId) || visited.has(childId)) continue;
      visited.add(childId);
      const summary = (summaryQuery.get(childId) as Record<string, unknown> | undefined) ?? {};
      batch.push(buildAntigravityChildItem(ctx, childId, parentId, rootSessionId, depth, summary));
    }
    batch.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    for (const item of batch) {
      collected.push(item);
      walk(item.id, depth + 1);
    }
  };

  walk(rootSessionId, 1);
  return collected;
}

function listAntigravitySubagents(ctx: ProbeContext, req: RemoteAntigravitySubagentRequest): RemoteAntigravitySubagentListReply {
  if (typeof req.sessionId !== 'string' || !UUID_RE.test(req.sessionId)) throw new Error('bad-session');
  const { db, sqliteAvailable } = openAntigravityDb(ctx.home);
  if (!db) {
    return { op: 'antigravity-subagents', status: 'ready', found: false, sqliteAvailable, agents: [], total: 0, now: Date.now() };
  }
  try {
    const collected = walkAntigravityChildren(db, ctx, req.sessionId);
    return {
      op: 'antigravity-subagents',
      status: 'ready',
      found: true,
      sqliteAvailable: true,
      agents: collected.slice(0, AGY_MAX_LISTED),
      total: collected.length,
      now: Date.now(),
    };
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}

function readAntigravitySubagentTranscript(ctx: ProbeContext, req: RemoteAntigravitySubagentRequest): RemoteAntigravitySubagentTranscriptReply {
  const base: RemoteAntigravitySubagentTranscriptReply = {
    op: 'antigravity-subagent-transcript', status: 'ready', found: false, text: '', offset: 0, size: 0, more: false,
  };
  if (typeof req.agentId !== 'string' || !UUID_RE.test(req.agentId)) throw new Error('bad-agent');
  const filePath = antigravityTranscriptPath(ctx.root, req.agentId);
  if (!filePath) return base;
  const fd = openRegular(ctx.realRoot, filePath);
  if (fd === undefined) return base;
  try {
    const size = fs.fstatSync(fd).size;
    let offset = count(req.offset);
    const reset = offset > size;
    if (reset) offset = 0;
    const read = readLines(fd, size, offset, SUB_VIEW);
    return {
      ...base,
      found: true,
      text: read.buf.toString('utf8'),
      offset: read.next,
      size,
      ...(reset ? { reset: true } : {}),
      more: !read.eof && read.next > offset,
    };
  } finally {
    fs.closeSync(fd);
  }
}

export function handleAntigravitySubagents(req: RemoteAntigravitySubagentRequest): RemoteAntigravitySubagentReply {
  if (req.cli !== 'antigravity') throw new Error('bad-cli');
  const ctx = buildContext(req);
  return req.op === 'antigravity-subagents'
    ? listAntigravitySubagents(ctx, req)
    : readAntigravitySubagentTranscript(ctx, req);
}
