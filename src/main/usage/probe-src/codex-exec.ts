import fs from 'node:fs';
import path from 'node:path';
import type {
  RemoteCodexExecListReply,
  RemoteCodexExecReply,
  RemoteCodexExecRequest,
  RemoteCodexExecThread,
  RemoteCodexExecTranscriptReply,
} from '../remote-protocol';
import {
  SUB_OUT,
  SUB_READ,
  SUB_VIEW,
  SUB_WINDOW,
  buildContext,
  clip,
  codexMeta,
  count,
  inside,
  isObj,
  openRegular,
  readLines,
  type ProbeContext,
} from './common';
import { sanitizeEntry } from './usage';

const EXEC_RUNS = 50;
const EXEC_THREADS = 200;
const EXEC_KNOWN = 200;
const EXEC_DEPTH = 8;
const EXEC_SWEEP = 300;
const EXEC_ID = /^[A-Za-z0-9][A-Za-z0-9-]{7,127}$/;
const EXEC_MARKER = /^[A-Za-z0-9-]{8,128}$/;
const EXEC_TURN = new Set(['task_started', 'turn_started', 'task_complete', 'turn_complete', 'turn_aborted', 'shutdown_complete']);
const EXEC_VALUE_FLAGS = new Set([
  '-c', '--config', '-m', '--model', '-p', '--profile', '-C', '--cd', '-s', '--sandbox',
  '-a', '--ask-for-approval', '-i', '--image', '--enable', '--disable', '--local-provider', '--add-dir',
]);
const ROLLOUT_NAME = /^rollout-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2})-/;

interface ThreadRef {
  id: string;
  kind: 'exec' | 'subagent';
  path: string;
  parentId?: string;
  review?: boolean;
  live?: boolean;
  runId?: string;
}

function execThread(file: string, meta: Record<string, unknown> | null): ThreadRef | null {
  if (!meta || typeof meta.id !== 'string' || !EXEC_ID.test(meta.id)) return null;
  const sub = isObj(meta.source) ? meta.source.subagent : undefined;
  if (sub === undefined) return { id: meta.id, kind: 'exec', path: file };
  const spawn = isObj(sub) && isObj(sub.thread_spawn) ? sub.thread_spawn : null;
  const parentId = meta.parent_thread_id || spawn?.parent_thread_id;
  if (typeof parentId !== 'string' || !EXEC_ID.test(parentId)) return null;
  return { id: meta.id, kind: 'subagent', path: file, parentId, ...(sub === 'review' ? { review: true } : {}) };
}

function heldPath(ctx: ProbeContext, file: unknown): file is string {
  return typeof file === 'string' && file.length <= 4096 && path.isAbsolute(file) && inside(ctx, file);
}

function withRollout<T>(ctx: ProbeContext, file: unknown, id: string | undefined, use: (thread: ThreadRef, fd: number) => T): T | null {
  if (!heldPath(ctx, file)) return null;
  const fd = openRegular(ctx.realRoot, file);
  if (fd === undefined) return null;
  try {
    const thread = execThread(file, codexMeta(fd));
    return thread && (id === undefined || thread.id === id) ? use(thread, fd) : null;
  } finally {
    fs.closeSync(fd);
  }
}

function writing(pid: string, fd: string): boolean {
  const flags = /^flags:\s*([0-7]+)/m.exec(fs.readFileSync('/proc/' + pid + '/fdinfo/' + fd, 'utf8'));
  return !!flags && (Number.parseInt(flags[1], 8) & 3) !== 0;
}

function execMode(pid: string): boolean {
  const args = fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8').split('\0').slice(1);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (EXEC_VALUE_FLAGS.has(arg)) { i++; continue; }
    if (arg.startsWith('-')) continue;
    return arg === 'exec' || arg === 'e';
  }
  return false;
}

function inspectPidExecFds(
  ctx: ProbeContext,
  pid: string,
  known: Map<string, ThreadRef>,
  live: Map<string, ThreadRef>,
  foreign: Set<string>,
): void {
  const isExec = execMode(pid);
  for (const fd of fs.readdirSync('/proc/' + pid + '/fd')) {
    try {
      const file = fs.readlinkSync('/proc/' + pid + '/fd/' + fd);
      if (!inside(ctx, file) || !writing(pid, fd)) continue;
      const thread = known.get(file) || withRollout(ctx, file, undefined, t => t);
      if (!thread) continue;
      if (isExec) live.set(thread.id, thread);
      else foreign.add(file);
    } catch { /* closed fd */ }
  }
}

function liveExecThreads(ctx: ProbeContext, marker: string, known: Map<string, ThreadRef>, foreign: Set<string>): Map<string, ThreadRef> {
  const live = new Map<string, ThreadRef>();
  if (process.platform !== 'linux') return live;
  let pids: string[];
  try { pids = fs.readdirSync('/proc'); } catch { return live; }
  for (const pid of pids) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      const env = fs.readFileSync('/proc/' + pid + '/environ', 'utf8').split('\0');
      if (env.includes('TETHER_USAGE_SESSION_ID=' + marker)) {
        inspectPidExecFds(ctx, pid, known, live, foreign);
      }
    } catch { /* exited pid */ }
  }
  return live;
}

function isInjected(text: string): boolean {
  const head = text.trimStart();
  return head.startsWith('<') || head.startsWith('# AGENTS.md');
}

function extractUserMessageContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b): b is Record<string, unknown> => isObj(b) && b.type === 'input_text' && typeof b.text === 'string')
    .map(b => b.text as string)
    .join('\n');
}

function slimPromptRecord(
  e: Record<string, unknown>,
  p: Record<string, unknown>,
  timestamp: string | undefined,
  prompt: { taken: boolean },
): string | null {
  if (prompt.taken) return null;
  if (e.type === 'event_msg' && p.type === 'user_message' && typeof p.message === 'string' && p.message.trim()) {
    prompt.taken = true;
    return JSON.stringify({ timestamp, type: 'event_msg', payload: { type: 'user_message', message: p.message.trim().slice(0, 400) } });
  }
  if (e.type === 'response_item' && p.type === 'message' && p.role === 'user') {
    const text = extractUserMessageContent(p.content).trim();
    if (text && !isInjected(text)) {
      prompt.taken = true;
      return JSON.stringify({ timestamp, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: text.slice(0, 400) }] } });
    }
  }
  return null;
}

function parseJsonObj(line: string): Record<string, unknown> | null {
  if (!line.startsWith('{')) return null;
  try {
    const parsed: unknown = JSON.parse(line);
    return isObj(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function slimCodexLine(line: string, threadId: string, prompt: { taken: boolean }): string | null {
  const e = parseJsonObj(line);
  if (!e) return null;
  const timestamp = typeof e.timestamp === 'string' && e.timestamp.length <= 64 ? e.timestamp : undefined;
  const p = isObj(e.payload) ? e.payload : {};
  if (e.type === 'session_meta') {
    const id = clip(p.id, 256);
    const at = clip(p.timestamp, 64);
    return JSON.stringify({ timestamp, type: 'session_meta', payload: { ...(id ? { id } : {}), ...(at ? { timestamp: at } : {}) } });
  }
  const promptLine = slimPromptRecord(e, p, timestamp, prompt);
  if (promptLine) return promptLine;
  const safe = sanitizeEntry('codex', e, threadId);
  if (safe) return JSON.stringify({ timestamp, ...safe });
  if (e.type === 'event_msg' && typeof p.type === 'string' && EXEC_TURN.has(p.type)) {
    return JSON.stringify({ timestamp, type: 'event_msg', payload: { type: p.type } });
  }
  return timestamp ? JSON.stringify({ timestamp }) : null;
}

function slimCodexLines(buf: Buffer, cap: number, threadId: string, prompt: { taken: boolean }): { text: string; consumed: number } {
  let out = '';
  let pos = 0;
  while (pos < buf.length) {
    const nl = buf.indexOf(10, pos);
    const taken = prompt.taken;
    const slim = slimCodexLine(buf.toString('utf8', pos, nl).trim(), threadId, prompt);
    if (slim && out && out.length + slim.length + 1 > cap) {
      prompt.taken = taken;
      break;
    }
    if (slim) out += slim + '\n';
    pos = nl + 1;
  }
  return { text: out, consumed: pos };
}

function localStamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

function writtenNow(ctx: ProbeContext): Set<string> {
  const files = new Set<string>();
  let pids: string[];
  try { pids = fs.readdirSync('/proc'); } catch { return files; }
  for (const pid of pids) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      for (const fd of fs.readdirSync('/proc/' + pid + '/fd')) {
        try {
          const file = fs.readlinkSync('/proc/' + pid + '/fd/' + fd);
          if (inside(ctx, file) && writing(pid, fd)) files.add(file);
        } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }
  return files;
}

function dayDirs(root: string, fromMs: number): string[] {
  const pad = (n: number) => String(n).padStart(2, '0');
  const dirs = new Set<string>();
  for (let t = fromMs - 86_400_000; t <= Date.now() && dirs.size < 5; t += 86_400_000) {
    const d = new Date(t);
    dirs.add(path.join(root, String(d.getFullYear()), pad(d.getMonth() + 1), pad(d.getDate())));
  }
  const today = new Date();
  dirs.add(path.join(root, String(today.getFullYear()), pad(today.getMonth() + 1), pad(today.getDate())));
  return [...dirs];
}

function scanDayDirForSubagents(
  ctx: ProbeContext,
  dir: string,
  after: string,
  skip: { paths: Set<string>; foreign: Set<string>; busy: Set<string> },
  threads: Map<string, ThreadRef>,
  found: ThreadRef[],
  counter: { examined: number },
): void {
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (counter.examined >= EXEC_SWEEP) return;
    const stamp = ROLLOUT_NAME.exec(name);
    if (!stamp || stamp[1] < after) continue;
    const file = path.join(dir, name);
    if (skip.paths.has(file)) continue;
    let real: string;
    try { real = fs.realpathSync(file); } catch { continue; }
    if (skip.paths.has(real) || skip.foreign.has(real) || skip.busy.has(real)) continue;
    counter.examined++;
    const thread = withRollout(ctx, file, undefined, t => t);
    if (thread && thread.kind === 'subagent' && !threads.has(thread.id)) found.push(thread);
  }
}

function sweepStoppedRun(ctx: ProbeContext, run: ThreadRef, threads: Map<string, ThreadRef>, foreign: Set<string>): void {
  const meta = withRollout(ctx, run.path, run.id, (_t, fd) => codexMeta(fd));
  const started = meta && typeof meta.timestamp === 'string' ? Date.parse(meta.timestamp) : Number.NaN;
  if (!Number.isFinite(started)) return;
  const skip = {
    paths: new Set([...threads.values()].map(t => t.path)),
    foreign,
    busy: process.platform === 'linux' ? writtenNow(ctx) : new Set<string>(),
  };
  const after = localStamp(started - 1000);
  const found: ThreadRef[] = [];
  const counter = { examined: 0 };
  for (const dir of dayDirs(ctx.root, started)) {
    scanDayDirForSubagents(ctx, dir, after, skip, threads, found, counter);
  }
  for (let depth = 0; depth < EXEC_DEPTH; depth++) {
    const linked = found.filter(t => !threads.has(t.id) && !!t.parentId && threads.has(t.parentId));
    if (!linked.length) break;
    for (const t of linked) threads.set(t.id, { ...t, live: false });
  }
}

function runOf(thread: ThreadRef, threads: Map<string, ThreadRef>): string | null {
  let t: ThreadRef | undefined = thread;
  for (let depth = 0; t && depth <= EXEC_DEPTH; depth++) {
    if (t.kind === 'exec') return t.id;
    t = t.parentId ? threads.get(t.parentId) : undefined;
  }
  return null;
}

function readExecDelta(
  fd: number,
  size: number,
  offset: number,
  reset: boolean,
  hasPrompt: boolean,
  threadId: string,
  budget: { raw: number; out: number },
): { offset: number; text: string; more: boolean } {
  const read = readLines(fd, size, offset, Math.min(SUB_WINDOW, budget.raw));
  const slim = read.buf.length ? slimCodexLines(read.buf, budget.out, threadId, { taken: !reset && hasPrompt }) : { text: '', consumed: 0 };
  const next = read.buf.length ? offset + slim.consumed : read.next;
  budget.raw -= next - offset;
  budget.out -= slim.text.length;
  const more = next !== offset && (slim.consumed < read.buf.length || !read.eof);
  return { offset: next, text: slim.text, more };
}

function readExecThread(
  t: ThreadRef,
  fd: number,
  mine: { offset?: number; prompt?: boolean; end?: number },
  budget: { raw: number; out: number },
): { entry: RemoteCodexExecThread; more: boolean } {
  const st = fs.fstatSync(fd);
  const size = !t.live && mine.end !== undefined ? Math.min(st.size, count(mine.end)) : st.size;
  let offset = count(mine.offset);
  const reset = offset > size;
  if (reset) offset = 0;
  let text = '';
  let more = false;
  if (offset < size && budget.raw >= 4096 && budget.out >= 8192) {
    const delta = readExecDelta(fd, size, offset, reset, mine.prompt === true, t.id, budget);
    offset = delta.offset;
    text = delta.text;
    more = delta.more;
  } else if (offset < size) {
    more = true;
  }
  return {
    entry: {
      id: t.id,
      kind: t.kind,
      ...(t.parentId ? { parentId: t.parentId } : {}),
      ...(t.runId ? { runId: t.runId } : {}),
      ...(t.review ? { review: true } : {}),
      path: t.path,
      live: !!t.live,
      size,
      mtimeMs: st.mtimeMs,
      offset,
      ...(reset ? { reset: true } : {}),
      text,
    },
    more,
  };
}

function groupExecRuns(threads: Map<string, ThreadRef>): Array<{ id: string; mtimeMs: number; threads: ThreadRef[] }> {
  const runs = new Map<string, { id: string; mtimeMs: number; threads: ThreadRef[] }>();
  for (const t of threads.values()) {
    const runId = runOf(t, threads);
    if (!runId) continue;
    let mtimeMs = 0;
    try { mtimeMs = fs.statSync(t.path).mtimeMs; } catch { continue; }
    const run = runs.get(runId) || { id: runId, mtimeMs: 0, threads: [] };
    run.mtimeMs = Math.max(run.mtimeMs, mtimeMs);
    run.threads.push({ ...t, ...(t.kind === 'subagent' ? { runId } : {}) });
    runs.set(runId, run);
  }
  return [...runs.values()].sort((a, b) => b.mtimeMs - a.mtimeMs || (a.id < b.id ? -1 : 1)).slice(0, EXEC_RUNS);
}

type HeldExec = { path?: string; offset?: number; prompt?: boolean; end?: number };

function seedHeldExecThreads(
  ctx: ProbeContext,
  knownRaw: unknown,
): { mineOf: Map<string, HeldExec>; known: Map<string, ThreadRef>; threads: Map<string, ThreadRef> } {
  const held = isObj(knownRaw) ? Object.entries(knownRaw).slice(0, EXEC_KNOWN) : [];
  const mineOf = new Map<string, HeldExec>();
  const known = new Map<string, ThreadRef>();
  const threads = new Map<string, ThreadRef>();
  for (const [id, mine] of held) {
    if (!isObj(mine)) continue;
    const thread = withRollout(ctx, mine.path, id, t => t);
    if (!thread) continue;
    mineOf.set(id, mine as HeldExec);
    known.set(thread.path, thread);
    threads.set(id, { ...thread, live: false });
  }
  return { mineOf, known, threads };
}

function collectOrderedExecThreads(
  ctx: ProbeContext,
  ordered: Array<{ id: string; mtimeMs: number; threads: ThreadRef[] }>,
  mineOf: Map<string, HeldExec>,
): { threads: RemoteCodexExecThread[]; more: boolean } {
  const budget = { raw: SUB_READ, out: SUB_OUT };
  let more = false;
  const out: RemoteCodexExecThread[] = [];
  for (const [i, run] of ordered.entries()) {
    run.threads.sort((a, b) => (a.kind === 'exec' ? -1 : 0) - (b.kind === 'exec' ? -1 : 0));
    for (const t of run.threads) {
      if (t.kind !== 'exec' && out.length >= EXEC_THREADS - (ordered.length - i)) continue;
      const read = withRollout(ctx, t.path, t.id, (_thr, fd) => readExecThread(t, fd, mineOf.get(t.id) || {}, budget));
      if (!read) continue;
      if (read.more) more = true;
      out.push(read.entry);
    }
  }
  return { threads: out, more };
}

function listCodexExecs(ctx: ProbeContext, req: RemoteCodexExecRequest): RemoteCodexExecListReply {
  if (typeof req.marker !== 'string' || !EXEC_MARKER.test(req.marker)) throw new Error('bad-marker');
  const { mineOf, known, threads } = seedHeldExecThreads(ctx, req.known);
  const foreign = new Set<string>();
  for (const [id, thread] of liveExecThreads(ctx, req.marker, known, foreign)) {
    threads.set(id, { ...thread, live: true });
  }
  for (const t of [...threads.values()]) {
    if (t.kind === 'exec' && !t.live && mineOf.get(t.id)?.end === undefined) sweepStoppedRun(ctx, t, threads, foreign);
  }
  const { threads: out, more } = collectOrderedExecThreads(ctx, groupExecRuns(threads), mineOf);
  return { op: 'codex-execs', status: 'ready', threads: out, more, now: Date.now() };
}

function readCodexExecTranscript(ctx: ProbeContext, req: RemoteCodexExecRequest): RemoteCodexExecTranscriptReply {
  const base: RemoteCodexExecTranscriptReply = {
    op: 'codex-exec-transcript', status: 'ready', found: false, text: '', offset: 0, size: 0, more: false,
  };
  if (typeof req.threadId !== 'string') return base;
  const reply = withRollout(ctx, req.path, req.threadId, (_t, fd) => {
    const size = Math.min(fs.fstatSync(fd).size, req.end === undefined ? Number.POSITIVE_INFINITY : count(req.end));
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
  });
  return reply || base;
}

export function handleCodexExecs(req: RemoteCodexExecRequest): RemoteCodexExecReply {
  if (req.cli !== 'codex') throw new Error('bad-cli');
  const ctx = buildContext(req);
  return req.op === 'codex-execs' ? listCodexExecs(ctx, req) : readCodexExecTranscript(ctx, req);
}
