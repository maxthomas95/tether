import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { residentProbe } from './remote-probe.test-helper';
import { validateCodexExecReply, type RemoteCodexExecListReply, type RemoteCodexExecThread } from './remote-protocol';
import { createCodexExecScan, foldCodexExecText } from '../codex/exec-rollouts';
import {
  THREAD,
  THREAD_2,
  at,
  counters,
  functionCall,
  functionOutput,
  injectedContext,
  jsonl,
  rolloutMeta,
  sampleRollout,
  taskComplete,
  taskStarted,
  tokenCount,
  turnContext,
  userItem,
  userMessage,
} from '../codex/exec-fixtures.test-helper';

const MARKER = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

/** Codex names a rollout by its local start time; the sweep compares in local time too. */
function localName(iso: string, id: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `rollout-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}-${id}.jsonl`;
}
const REVIEW = '019aaaaa-0000-7000-8000-000000000003';

const homes: string[] = [];
const children: ChildProcess[] = [];
afterEach(() => {
  for (const child of children.splice(0)) child.kill();
  for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true });
});

function codexHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-codex-exec-remote-'));
  homes.push(home);
  const dir = path.join(home, 'sessions', '2026', '01', '01');
  fs.mkdirSync(dir, { recursive: true });
  const file = (id: string) => path.join(dir, `rollout-2026-01-01T12-00-00-${id}.jsonl`);
  return { home, dir, file };
}

const reviewMeta = (seconds: number) => ({
  timestamp: at(seconds), type: 'session_meta',
  payload: { id: REVIEW, timestamp: at(seconds), source: { subagent: 'review' }, parent_thread_id: THREAD, base_instructions: { text: 'SECRET INSTRUCTIONS' } },
});

const usageRecord = (seconds: number, threadId: string, input: number, output: number) => ({
  timestamp: at(seconds), type: 'token_usage_record',
  payload: { thread_id: threadId, usage: counters(input, 0, output), thread_token_usage: counters(input, 0, output) },
});

/** A review child: injected context first, the real prompt after it, tools, usage. */
const reviewRollout = () => jsonl(
  reviewMeta(1),
  taskStarted(1),
  turnContext(2, 'review-model', 'high'),
  { timestamp: at(2), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions\nprivate' }] } },
  injectedContext(2),
  userItem(2, 'Review the code changes against the base branch.'),
  functionCall(3, 'c1', 'shell', { command: ['bash', '-lc', 'cat SECRET_FILE'] }),
  functionOutput(4, 'c1', 'TOOL OUTPUT TEXT'),
  usageRecord(4, REVIEW, 500, 40),
  tokenCount(5, counters(500, 100, 40)),
  usageRecord(6, 'someone-else-thread-0000', 9999, 9999),
  taskComplete(7, '{"findings":[]}'),
);

type Probe = ReturnType<typeof residentProbe>;
const list = (probe: Probe, home: string, extra: object = {}): RemoteCodexExecListReply => {
  const reply = validateCodexExecReply(probe.ask({ op: 'codex-execs', cli: 'codex', marker: MARKER, workingDir: '/work', codexHome: home, ...extra }));
  if (reply.op !== 'codex-execs') throw new Error('wrong op');
  return reply;
};
const known = (...threads: Array<Pick<RemoteCodexExecThread, 'id' | 'path'> & { offset?: number }>) =>
  ({ known: Object.fromEntries(threads.map(t => [t.id, { path: t.path, offset: t.offset ?? 0 }])) });

// Real POSIX paths on the real filesystem: the reply validator, like the hosts, only takes absolute POSIX paths.
describe.skipIf(process.platform === 'win32')('remote probe codex exec listing', () => {
  it('slims a rollout to what foldCodexExecText reads, and folds to the same scan', () => {
    const { home, file } = codexHome();
    const raw = sampleRollout() + jsonl(injectedContext(8), userItem(8, 'later prompt'), usageRecord(9, THREAD, 10, 5));
    fs.writeFileSync(file(THREAD), raw);
    const reply = list(residentProbe(), home, known({ id: THREAD, path: file(THREAD) }));
    const [thread] = reply.threads;
    expect(thread).toMatchObject({ id: THREAD, kind: 'exec', live: false, offset: Buffer.byteLength(raw) });

    const direct = createCodexExecScan();
    foldCodexExecText(direct, raw);
    const slim = createCodexExecScan();
    foldCodexExecText(slim, thread.text);
    expect(slim).toEqual(direct);
    expect(thread.text).not.toContain('ls src');
    expect(thread.text).not.toContain('index.ts');
    expect(thread.text).not.toContain('Two risks found');
  });

  it('keeps the review prompt but no instructions, injected context, tool input or tool output', () => {
    const { home, file } = codexHome();
    fs.writeFileSync(file(THREAD), jsonl(rolloutMeta(0), taskStarted(0), taskComplete(8, null)));
    fs.writeFileSync(file(REVIEW), reviewRollout());
    const reply = list(residentProbe(), home, known({ id: THREAD, path: file(THREAD) }, { id: REVIEW, path: file(REVIEW) }));
    const review = reply.threads.find(t => t.id === REVIEW)!;
    expect(review).toMatchObject({ kind: 'subagent', parentId: THREAD, runId: THREAD, review: true });
    for (const secret of ['SECRET INSTRUCTIONS', 'private', 'environment_context', 'SECRET_FILE', 'TOOL OUTPUT TEXT', '9999']) {
      expect(review.text).not.toContain(secret);
    }

    const direct = createCodexExecScan();
    foldCodexExecText(direct, reviewRollout());
    const slim = createCodexExecScan();
    foldCodexExecText(slim, review.text);
    expect(slim).toEqual(direct);
    expect(slim.firstPrompt).toBe('Review the code changes against the base branch.');
  });

  it('re-checks every path it is handed: the wrong thread, outside the sessions folder, or a subagent without its run', () => {
    const { home, dir, file } = codexHome();
    fs.writeFileSync(file(THREAD), sampleRollout());
    const interactive = sampleRollout({ id: THREAD_2 }).replace('"source":"exec"', '"source":"cli"');
    fs.writeFileSync(file(THREAD_2), interactive);
    const outside = path.join(home, `rollout-2026-01-01T12-00-00-${THREAD}.jsonl`);
    fs.writeFileSync(outside, sampleRollout());
    fs.writeFileSync(file(REVIEW), reviewRollout());

    const probe = residentProbe();
    expect(list(probe, home, known({ id: THREAD_2, path: file(THREAD) })).threads).toEqual([]);
    expect(list(probe, home, known({ id: THREAD, path: outside })).threads).toEqual([]);
    expect(list(probe, home, known({ id: THREAD, path: path.join(dir, '..', '..', '..', '..', path.basename(outside)) })).threads).toEqual([]);
    // Held threads were classified by their writer when found; a resumed thread keeps its first source.
    expect(list(probe, home, known({ id: THREAD_2, path: file(THREAD_2) })).threads.map(t => t.id)).toEqual([THREAD_2]);
    // A subagent is listed only with its run.
    expect(list(probe, home, known({ id: REVIEW, path: file(REVIEW) })).threads).toEqual([]);
    expect(list(probe, home, known({ id: THREAD, path: file(THREAD) }, { id: REVIEW, path: file(REVIEW) })).threads.map(t => t.id).sort())
      .toEqual([THREAD, REVIEW].sort());
  });

  it('continues from the held offset and sends the prompt once', () => {
    const { home, file } = codexHome();
    fs.writeFileSync(file(THREAD), sampleRollout({ done: false }));
    const probe = residentProbe();
    const first = list(probe, home, known({ id: THREAD, path: file(THREAD) })).threads[0];
    fs.appendFileSync(file(THREAD), jsonl(taskComplete(20, 'done')));
    const second = list(probe, home, { known: { [THREAD]: { path: file(THREAD), offset: first.offset, prompt: true } } }).threads[0];
    expect(second.text.trim().split('\n')).toHaveLength(1);
    expect(second.text).toContain('task_complete');
    expect(second.offset).toBe(fs.statSync(file(THREAD)).size);
    const reset = list(probe, home, { known: { [THREAD]: { path: file(THREAD), offset: second.offset + 10 } } }).threads[0];
    expect(reset.reset).toBe(true);
  });

  it('refuses a marker that is not an id', () => {
    const { home } = codexHome();
    expect(residentProbe().ask({ op: 'codex-execs', cli: 'codex', marker: 'x;rm', workingDir: '/work', codexHome: home }))
      .toMatchObject({ error: 'remote-read-failed' });
  });

  it('serves the viewer raw lines only for a path that is still the run', () => {
    const { home, file } = codexHome();
    fs.writeFileSync(file(THREAD), sampleRollout());
    const probe = residentProbe();
    const ok = validateCodexExecReply(probe.ask({ op: 'codex-exec-transcript', cli: 'codex', marker: MARKER, workingDir: '/work', codexHome: home, threadId: THREAD, path: file(THREAD), offset: 0 }));
    expect(ok).toMatchObject({ op: 'codex-exec-transcript', found: true, more: false });
    if (ok.op === 'codex-exec-transcript') expect(ok.text).toContain('ls src');
    const wrong = validateCodexExecReply(probe.ask({ op: 'codex-exec-transcript', cli: 'codex', marker: MARKER, workingDir: '/work', codexHome: home, threadId: THREAD_2, path: file(THREAD), offset: 0 }));
    expect(wrong).toMatchObject({ found: false, text: '' });
  });

  it.runIf(process.platform === 'linux')('finds a run only through its writer carrying the session marker, under a symlinked home too', async () => {
    const { home, file } = codexHome();
    const linked = home + '-link';
    fs.symlinkSync(home, linked);
    homes.push(linked);
    fs.writeFileSync(file(THREAD), sampleRollout({ done: false }));
    fs.writeFileSync(file(THREAD_2), sampleRollout({ id: THREAD_2, done: false }));
    // --eval= keeps the script out of the positional arguments, so the first one
    // reads as Codex's subcommand: 'exec' for a codex exec writer.
    const hold = (rollout: string, marker: string, mode: 'a' | 'r', subcommand = 'exec') => {
      const script = `require('fs').openSync(${JSON.stringify(rollout)}, '${mode}'); console.log('open'); setInterval(() => {}, 1000)`;
      const child = spawn(process.execPath, [`--eval=${script}`, subcommand], {
        env: { ...process.env, TETHER_USAGE_SESSION_ID: marker }, stdio: ['ignore', 'pipe', 'ignore'],
      });
      children.push(child);
      return new Promise<ChildProcess>(resolve => child.stdout!.once('data', () => resolve(child)));
    };
    const mine = await hold(file(THREAD), MARKER, 'a');
    await hold(file(THREAD_2), 'ffffffff-0000-4000-8000-000000000000', 'a');
    // A pane command tailing someone else's run: right marker, but only reading.
    await hold(file(THREAD_2), MARKER, 'r');
    // Interactive Codex resuming a thread, from this pane: not a codex exec run.
    const THREAD_3 = '019aaaaa-0000-7000-8000-000000000006';
    fs.writeFileSync(file(THREAD_3), sampleRollout({ id: THREAD_3, done: false }));
    await hold(file(THREAD_3), MARKER, 'a', 'resume');
    // A subagent interactive Codex spawns under a known exec thread: not part of the run.
    const INTERACTIVE_SUB = '019aaaaa-0000-7000-8000-000000000008';
    fs.writeFileSync(file(INTERACTIVE_SUB), jsonl({ timestamp: at(1), type: 'session_meta', payload: { id: INTERACTIVE_SUB, timestamp: at(1), parent_thread_id: THREAD, source: { subagent: { thread_spawn: { parent_thread_id: THREAD, depth: 1 } } } } }));
    await hold(file(INTERACTIVE_SUB), MARKER, 'a', 'resume');
    // codex exec resume of a thread interactive Codex started: a run.
    const THREAD_4 = '019aaaaa-0000-7000-8000-000000000007';
    fs.writeFileSync(file(THREAD_4), sampleRollout({ id: THREAD_4, done: false }).replace('"source":"exec"', '"source":"cli"'));
    await hold(file(THREAD_4), MARKER, 'a');

    const probe = residentProbe();
    const found = list(probe, linked);
    expect(found.threads.map(t => [t.id, t.live]).sort()).toEqual([[THREAD, true], [THREAD_4, true]].sort());
    const mineFound = found.threads.find(t => t.id === THREAD)!;
    expect(mineFound.path).toBe(fs.realpathSync(file(THREAD)));

    mine.kill();
    await new Promise(resolve => mine.once('exit', resolve));
    const after = list(probe, linked, known(mineFound));
    expect(after.threads.find(t => t.id === THREAD)?.live).toBe(false);
    // The stop-time sweep does not take in what the interactive process is writing either.
    expect(after.threads.map(t => t.id)).not.toContain(INTERACTIVE_SUB);
  });

  it('finds a subagent that came and went between looks once its run stops, and only then', () => {
    const { home, file } = codexHome();
    const QUICK = '019aaaaa-0000-7000-8000-000000000009';
    fs.writeFileSync(file(THREAD), jsonl(rolloutMeta(0), taskStarted(0), taskComplete(9, null)));
    const quickDir = path.join(home, 'sessions', ...localName(at(2), QUICK).slice(8, 18).split('-'));
    fs.mkdirSync(quickDir, { recursive: true });
    fs.writeFileSync(path.join(quickDir, localName(at(2), QUICK)), jsonl({ timestamp: at(2), type: 'session_meta', payload: { id: QUICK, timestamp: at(2), source: { subagent: { thread_spawn: { parent_thread_id: THREAD, depth: 1 } } } } }, usageRecord(3, QUICK, 40, 4)));
    const probe = residentProbe();
    const stopping = list(probe, home, known({ id: THREAD, path: file(THREAD) }));
    expect(stopping.threads.find(t => t.id === QUICK)).toMatchObject({ kind: 'subagent', runId: THREAD, live: false });
    const end = fs.statSync(file(THREAD)).size;
    const later = list(probe, home, { known: { [THREAD]: { path: file(THREAD), offset: end, end } } });
    expect(later.threads.map(t => t.id)).toEqual([THREAD]);
  });

  it('does not read a rollout swapped for a symlink to a copy outside the sessions folder', () => {
    const { home, file } = codexHome();
    const outside = path.join(home, 'elsewhere.jsonl');
    fs.writeFileSync(outside, sampleRollout());
    fs.symlinkSync(outside, file(THREAD));
    const probe = residentProbe();
    expect(list(probe, home, known({ id: THREAD, path: file(THREAD) })).threads).toEqual([]);
    expect(validateCodexExecReply(probe.ask({ op: 'codex-exec-transcript', cli: 'codex', marker: MARKER, workingDir: '/work', codexHome: home, threadId: THREAD, path: file(THREAD), offset: 0 })))
      .toMatchObject({ found: false, text: '' });
  });

  it('sweeps only rollouts named after the run started', () => {
    const { home, file } = codexHome();
    const EARLY = '019aaaaa-0000-7000-8000-00000000000a';
    fs.writeFileSync(file(THREAD), jsonl(rolloutMeta(0), taskStarted(0), taskComplete(9, null)));
    const earlyDir = path.join(home, 'sessions', ...localName(at(-3600), EARLY).slice(8, 18).split('-'));
    fs.mkdirSync(earlyDir, { recursive: true });
    fs.writeFileSync(path.join(earlyDir, localName(at(-3600), EARLY)),
      jsonl({ timestamp: at(-3600), type: 'session_meta', payload: { id: EARLY, timestamp: at(-3600), parent_thread_id: THREAD, source: { subagent: 'review' } } }));
    const reply = list(residentProbe(), home, known({ id: THREAD, path: file(THREAD) }));
    expect(reply.threads.map(t => t.id)).toEqual([THREAD]);
  });

  it('reads no further than where a stopped run ended, in the listing and the viewer', () => {
    const { home, file } = codexHome();
    fs.writeFileSync(file(THREAD), sampleRollout());
    const probe = residentProbe();
    const stopped = fs.statSync(file(THREAD)).size;
    fs.appendFileSync(file(THREAD), jsonl(taskStarted(50), userMessage(50, 'resumed elsewhere'), taskComplete(60, 'LATER ANSWER')));
    const capped = list(probe, home, { known: { [THREAD]: { path: file(THREAD), offset: 0, end: stopped } } }).threads[0];
    expect(capped).toMatchObject({ offset: stopped, size: stopped, live: false });
    expect(capped.text).not.toContain('resumed elsewhere');
    const view = validateCodexExecReply(probe.ask({ op: 'codex-exec-transcript', cli: 'codex', marker: MARKER, workingDir: '/work', codexHome: home, threadId: THREAD, path: file(THREAD), offset: 0, end: stopped }));
    expect(view).toMatchObject({ found: true, size: stopped, offset: stopped, more: false });
    if (view.op === 'codex-exec-transcript') expect(view.text).not.toContain('LATER ANSWER');
  });

  it('counts spawned subagents, nested ones too, in their run, through either way Codex names the parent', () => {
    const { home, file } = codexHome();
    const SPAWN = '019aaaaa-0000-7000-8000-000000000004';
    const NESTED = '019aaaaa-0000-7000-8000-000000000005';
    fs.writeFileSync(file(THREAD), jsonl(rolloutMeta(0), taskStarted(0)));
    fs.writeFileSync(file(SPAWN), jsonl({ timestamp: at(1), type: 'session_meta', payload: { id: SPAWN, timestamp: at(1), source: { subagent: { thread_spawn: { parent_thread_id: THREAD, depth: 1 } } } } }, usageRecord(2, SPAWN, 70, 7)));
    fs.writeFileSync(file(NESTED), jsonl({ timestamp: at(3), type: 'session_meta', payload: { id: NESTED, timestamp: at(3), parent_thread_id: SPAWN, source: { subagent: { thread_spawn: { parent_thread_id: SPAWN, depth: 2 } } } } }));
    const reply = list(residentProbe(), home, known({ id: THREAD, path: file(THREAD) }, { id: SPAWN, path: file(SPAWN) }, { id: NESTED, path: file(NESTED) }));
    expect(reply.threads.find(t => t.id === SPAWN)).toMatchObject({ kind: 'subagent', parentId: THREAD, runId: THREAD });
    expect(reply.threads.find(t => t.id === SPAWN)?.review).toBeUndefined();
    expect(reply.threads.find(t => t.id === NESTED)).toMatchObject({ kind: 'subagent', parentId: SPAWN, runId: THREAD });
  });

  it('keeps every run\'s row when its subagents pass the thread cap, leaving out only subagents', () => {
    const { home, file } = codexHome();
    const subs = Array.from({ length: 205 }, (_, i) => `019ccccc-0000-7000-8000-${String(i).padStart(12, '0')}`);
    fs.writeFileSync(file(THREAD), jsonl(rolloutMeta(0), taskStarted(0)));
    fs.writeFileSync(file(THREAD_2), sampleRollout({ id: THREAD_2 }));
    fs.utimesSync(file(THREAD_2), new Date(Date.UTC(2026, 0, 1)), new Date(Date.UTC(2026, 0, 1)));
    for (const id of subs) {
      fs.writeFileSync(file(id), jsonl({ timestamp: at(1), type: 'session_meta', payload: { id, timestamp: at(1), parent_thread_id: THREAD, source: { subagent: { thread_spawn: { parent_thread_id: THREAD, depth: 1 } } } } }));
    }
    const reply = list(residentProbe(), home, known({ id: THREAD, path: file(THREAD) }, { id: THREAD_2, path: file(THREAD_2) }, ...subs.slice(0, 198).map(id => ({ id, path: file(id) }))));
    const ids = reply.threads.map(t => t.id);
    expect(ids).toContain(THREAD);
    expect(ids).toContain(THREAD_2);
    expect(ids.length).toBeLessThanOrEqual(200);
  });

  it('limits rows by run, so a busy reviewer keeps its quieter run and the run its reviewer', () => {
    const { home, file } = codexHome();
    const stamp = (f: string, seconds: number) => fs.utimesSync(f, new Date(Date.UTC(2026, 0, 1, 12, 0, seconds)), new Date(Date.UTC(2026, 0, 1, 12, 0, seconds)));
    const others = Array.from({ length: 50 }, (_, i) => `019bbbbb-0000-7000-8000-${String(i).padStart(12, '0')}`);
    for (const [i, id] of others.entries()) {
      fs.writeFileSync(file(id), sampleRollout({ id }));
      stamp(file(id), 100 + i);
    }
    fs.writeFileSync(file(THREAD), jsonl(rolloutMeta(0), taskStarted(0)));
    stamp(file(THREAD), 1);
    fs.writeFileSync(file(REVIEW), reviewRollout());
    stamp(file(REVIEW), 500);
    const reply = list(residentProbe(), home, known(...others.map(id => ({ id, path: file(id) })), { id: THREAD, path: file(THREAD) }, { id: REVIEW, path: file(REVIEW) }));
    const ids = reply.threads.map(t => t.id);
    expect(ids.slice(0, 2).sort()).toEqual([THREAD, REVIEW].sort());
    expect(ids.filter(id => others.includes(id))).toHaveLength(49);
  });

  it.runIf(process.platform === 'linux')('does not block on a FIFO standing where a rollout was', () => {
    const { home, file } = codexHome();
    execFileSync('mkfifo', [file(THREAD)]);
    const probe = residentProbe();
    expect(list(probe, home, known({ id: THREAD, path: file(THREAD) })).threads).toEqual([]);
    expect(validateCodexExecReply(probe.ask({ op: 'codex-exec-transcript', cli: 'codex', marker: MARKER, workingDir: '/work', codexHome: home, threadId: THREAD, path: file(THREAD), offset: 0 })))
      .toMatchObject({ found: false });
  });
});
