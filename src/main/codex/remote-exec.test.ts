import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../logger', () => ({ createLogger: () => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn() }) }));

import { RemoteCodexExecReader, mergeRunScan, type RemoteCodexExecCaller } from './remote-exec';
import { createCodexExecScan, toCodexExecChildInfo } from './exec-rollouts';
import { residentProbe } from '../usage/remote-probe.test-helper';
import { validateCodexExecReply, type RemoteCodexExecReply, type RemoteCodexExecRequest } from '../usage/remote-protocol';
import {
  THREAD,
  assistantText,
  at,
  counters,
  functionCall,
  jsonl,
  rolloutMeta,
  taskComplete,
  taskStarted,
  tokenCount,
  turnContext,
  userItem,
} from './exec-fixtures.test-helper';

const MARKER = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const REVIEW = '019aaaaa-0000-7000-8000-000000000003';

const homes: string[] = [];
afterEach(() => { for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true }); });

function rig(now: () => number = Date.now) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-remote-exec-'));
  homes.push(home);
  const dir = path.join(home, 'sessions', '2026', '01', '01');
  fs.mkdirSync(dir, { recursive: true });
  const file = (id: string) => path.join(dir, `rollout-2026-01-01T12-00-00-${id}.jsonl`);
  const probe = residentProbe();
  const requests: RemoteCodexExecRequest[] = [];
  const tamper: { reply?: (r: RemoteCodexExecReply) => RemoteCodexExecReply } = {};
  const release = vi.fn();
  const channel: RemoteCodexExecCaller = {
    call: async request => {
      requests.push(JSON.parse(JSON.stringify(request)));
      const reply = validateCodexExecReply(probe.ask(request));
      return tamper.reply ? tamper.reply(reply) : reply;
    },
    release,
  };
  const reader = new RemoteCodexExecReader({ target: { environmentId: 'env', workspace: '', workingDir: '/work', codexHome: home }, marker: MARKER }, () => channel, now);
  return { home, file, reader, requests, tamper, release };
}

/** What `codex exec review` writes: a thin exec thread, and a reviewer that does the work. */
function writeReview(file: (id: string) => string) {
  fs.writeFileSync(file(THREAD), jsonl(rolloutMeta(0), taskStarted(0), taskComplete(30, null)));
  fs.writeFileSync(file(REVIEW), jsonl(
    { timestamp: at(1), type: 'session_meta', payload: { id: REVIEW, timestamp: at(1), source: { subagent: 'review' }, parent_thread_id: THREAD } },
    taskStarted(1),
    turnContext(2, 'review-model', 'high'),
    userItem(2, 'Review the code changes against the base branch.'),
    functionCall(3, 'c1', 'shell', { command: ['bash', '-lc', 'git diff origin/main'] }),
    tokenCount(5, counters(500, 100, 40)),
    taskComplete(29, '{"findings":[]}'),
  ));
}

async function discover(r: ReturnType<typeof rig>, ids: string[]) {
  // Discovery itself needs a live process (covered in the probe test); here the
  // first reply is stood in by naming the paths, then everything goes through the probe.
  const original = r.tamper.reply;
  r.tamper.reply = reply => reply.op === 'codex-execs' && reply.threads.length === 0
    ? validateCodexExecReply(residentProbe().ask({ op: 'codex-execs', cli: 'codex', marker: MARKER, workingDir: '/work', codexHome: r.home,
      known: Object.fromEntries(ids.map(id => [id, { path: r.file(id), offset: 0 }])) }))
    : reply;
  const runs = await r.reader.refresh();
  r.tamper.reply = original;
  return runs;
}

describe.skipIf(process.platform === 'win32')('RemoteCodexExecReader', () => {
  it('shows a review run as one row with the reviewer\'s prompt, model and tokens', async () => {
    const r = rig();
    writeReview(r.file);
    const runs = await discover(r, [THREAD, REVIEW]);
    expect(runs).toHaveLength(1);
    const [run] = runs;
    expect(run.threadId).toBe(THREAD);
    expect(run.live).toBe(false);
    expect(run.scan).toMatchObject({ firstPrompt: 'Review the code changes against the base branch.', model: 'review-model', effort: 'high', completed: true });
    expect(run.scan.tokens.output).toBe(40);
    const info = toCodexExecChildInfo({ threadId: run.threadId, scan: run.scan, rolloutMtimeMs: run.mtimeMs, hook: null, live: run.live, nowMs: Date.now(), alive: true });
    expect(info).toMatchObject({ id: THREAD, state: 'done', model: 'review-model', description: 'Review the code changes against the base branch.' });

    // The next refresh names both threads by path and offset, and reads nothing twice.
    await r.reader.refresh();
    const last = r.requests.at(-1)!;
    expect(last.codexHome).toBe(r.home);
    expect(Object.keys(last.known!).sort()).toEqual([THREAD, REVIEW].sort());
    expect(last.known![REVIEW]).toMatchObject({ path: r.file(REVIEW), prompt: true });
    expect((await r.reader.refresh())[0].scan.tokens.output).toBe(40);
  });

  it('opens the reviewer in the viewer, since that is where the run\'s work is', async () => {
    const r = rig();
    writeReview(r.file);
    await discover(r, [THREAD, REVIEW]);
    const parsed = await r.reader.transcript(THREAD);
    expect(parsed?.prompt).toBe('Review the code changes against the base branch.');
    expect(parsed?.entries.some(e => e.kind === 'tool' && e.summary.includes('git diff origin/main'))).toBe(true);
    expect(r.requests.at(-1)).toMatchObject({ op: 'codex-exec-transcript', threadId: REVIEW, path: r.file(REVIEW) });
    expect(await r.reader.transcript(REVIEW)).toBeNull();
  });

  it('moves remote times onto this machine\'s clock, without moving them on round-trip jitter', async () => {
    const r = rig(() => Date.UTC(2026, 0, 1, 13, 0, 0));
    writeReview(r.file);
    r.tamper.reply = reply => (reply.op === 'codex-execs' ? { ...reply, now: Date.UTC(2026, 0, 1, 12, 59, 0) } : reply);
    await discover(r, [THREAD, REVIEW]);
    const [run] = await r.reader.refresh();
    expect(run.scan.startedAt).toBe(at(60));
    r.tamper.reply = reply => (reply.op === 'codex-execs' ? { ...reply, now: Date.UTC(2026, 0, 1, 12, 58, 58) } : reply);
    expect((await r.reader.refresh())[0].scan.startedAt).toBe(at(60));
    r.tamper.reply = reply => (reply.op === 'codex-execs' ? { ...reply, now: Date.UTC(2026, 0, 1, 12, 0, 0) } : reply);
    expect((await r.reader.refresh())[0].scan.startedAt).toBe(at(3600));
  });

  it('reads a finished run to its final answer however many replies that takes', async () => {
    const r = rig();
    const big = 'x'.repeat(700 * 1024);
    const lines = [rolloutMeta(0), taskStarted(0), userItem(1, 'Long task')];
    for (let i = 0; i < 20; i++) lines.push(functionCall(2 + i, `c${i}`, 'shell', { command: ['bash', '-lc', 'echo'], pad: big }));
    lines.push(assistantText(40, 'THE FINAL ANSWER'), taskComplete(41, 'THE FINAL ANSWER'));
    fs.writeFileSync(r.file(THREAD), jsonl(...lines));
    await discover(r, [THREAD]);
    const partial = await r.reader.transcript(THREAD);
    expect(partial?.result ?? '').not.toContain('THE FINAL ANSWER');
    r.reader.releaseTranscript(THREAD);
    const whole = await r.reader.transcript(THREAD, { toEnd: true });
    expect(whole?.result).toContain('THE FINAL ANSWER');
  });

  it('keeps a finished run as it was when a resume elsewhere appends to its thread', async () => {
    const r = rig();
    writeReview(r.file);
    await discover(r, [THREAD, REVIEW]);
    const before = (await r.reader.refresh())[0];
    expect(r.requests.at(-1)!.known![THREAD]).toMatchObject({ end: fs.statSync(r.file(THREAD)).size });
    fs.appendFileSync(r.file(REVIEW), jsonl(taskStarted(100), tokenCount(101, counters(9000, 0, 900)), taskComplete(102, 'LATER ANSWER')));
    await r.reader.refresh();
    const after = (await r.reader.refresh())[0];
    expect(after.scan.tokens).toEqual(before.scan.tokens);
    expect(after.mtimeMs).toBe(before.mtimeMs);
    const view = await r.reader.transcript(THREAD, { toEnd: true });
    expect(view?.result).not.toContain('LATER ANSWER');
  });

  it('lets go of the host reader when the session ends', async () => {
    const r = rig();
    writeReview(r.file);
    await discover(r, [THREAD, REVIEW]);
    r.reader.setAlive(false);
    expect(r.release).toHaveBeenCalledOnce();
  });
});

describe('mergeRunScan', () => {
  it('keeps what the exec thread knows and adds up every thread\'s tokens', () => {
    const exec = { ...createCodexExecScan(), model: 'exec-model', startedAt: at(5), lastActivityAt: at(9) };
    exec.tokens.input = 10;
    const child = { ...createCodexExecScan(), model: 'child-model', firstPrompt: 'p', startedAt: at(6), lastActivityAt: at(20) };
    child.tokens.input = 5;
    const merged = mergeRunScan(exec, [child]);
    expect(merged).toMatchObject({ model: 'exec-model', firstPrompt: 'p', startedAt: at(5), lastActivityAt: at(20) });
    expect(merged.tokens.input).toBe(15);
    expect(exec.tokens.input).toBe(10);
  });
});
