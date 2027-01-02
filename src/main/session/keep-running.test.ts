import { describe, expect, it, vi } from 'vitest';
import type { SessionTransport, TransportExitInfo, TransportStartOptions } from '../transport/types';
import {
  KeepRunningReportReader, backgroundArgs, findBackgroundSession, findKeepRunningIssue, openLocalSession,
  parseBackgroundStart, stopLocalSession, stopRemoteSession, type RunClaude,
} from './keep-running';

const ID = 'f86fae88';
const SESSION_ID = 'f86fae88-72dd-4e87-bcbd-0dc27ed6d7b3';
const STARTED = `Starting background service…\nbackgrounded · ${ID} · notes (idle — send a prompt to start)\n  claude attach ${ID}    open in this terminal\n`;
const listing = (entry: object = {}) => JSON.stringify([
  { kind: 'interactive', cwd: '/x', pid: 1, sessionId: '11111111-2222-4333-8444-555555555555' },
  { id: ID, kind: 'background', cwd: '/x', sessionId: SESSION_ID, state: 'done', ...entry },
]);
const marker = (body: string) => `\x1b]777;TETHER_KEEP=${body}\x07`;

/** Answers each Claude command by its first argument. */
function fakeClaude(answers: Record<string, { code: number | null; output: string }>) {
  const calls: string[][] = [];
  const run: RunClaude = args => {
    calls.push(args);
    return Promise.resolve(answers[args[0]] ?? { code: 1, output: '' });
  };
  return { run, calls };
}

describe('which sessions can keep running', () => {
  it('refuses a session with variables, because Claude shares them between background sessions', () => {
    expect(findKeepRunningIssue({ env: { API_KEY: 'x' }, cliArgs: [], asRoot: false })).toBe('environment');
  });

  it('refuses skipped permissions as root, which Claude only allows in a terminal', () => {
    const cliArgs = ['--dangerously-skip-permissions'];
    expect(findKeepRunningIssue({ env: {}, cliArgs, asRoot: true })).toBe('root');
    expect(findKeepRunningIssue({ env: {}, cliArgs, asRoot: false })).toBeUndefined();
    expect(findKeepRunningIssue({ env: {}, cliArgs: [], asRoot: true })).toBeUndefined();
  });
});

describe('arguments for claude --bg', () => {
  it('names the session and keeps it in its own folder', () => {
    expect(backgroundArgs('notes', ['--permission-mode plan'])).toEqual([
      '--name', 'notes', '--settings', '{"worktree":{"bgIsolation":"none"}}', '--permission-mode', 'plan',
    ]);
  });

  it('leaves settings the user passes alone', () => {
    expect(backgroundArgs('notes', ['--settings ./mine.json'])).toEqual(['--name', 'notes', '--settings', './mine.json']);
    expect(backgroundArgs('notes', ['--settings=./mine.json'])).toEqual(['--name', 'notes', '--settings=./mine.json']);
  });

  it('never lets a name read as an option', () => {
    expect(backgroundArgs('--print\n', [])[1]).toBe('print');
    expect(backgroundArgs('--', [])[0]).toBe('--settings');
  });
});

describe('reading what Claude prints', () => {
  it('finds the id of a started session', () => {
    expect(parseBackgroundStart(STARTED)).toBe(ID);
    expect(parseBackgroundStart('Workspace not trusted. Run `claude` in C:\\x once')).toBeNull();
  });

  it('finds a session and whether it runs', () => {
    expect(findBackgroundSession(listing({ pid: 42 }), ID)).toEqual({ id: ID, sessionId: SESSION_ID, running: true });
    expect(findBackgroundSession(listing(), ID)).toEqual({ id: ID, sessionId: SESSION_ID, running: false });
    expect(findBackgroundSession(listing(), 'deadbeef')).toBeNull();
    expect(findBackgroundSession(listing({ sessionId: 'x; rm -rf ~' }), ID)).toBeNull();
    expect(findBackgroundSession('not json', ID)).toBeNull();
  });
});

describe('opening a session on this PC', () => {
  it('shows the saved session again without starting another', async () => {
    const { run, calls } = fakeClaude({ agents: { code: 0, output: listing({ pid: 42 }) } });
    await expect(openLocalSession(run, { backgroundId: ID, args: [] })).resolves.toMatchObject({ id: ID, sessionId: SESSION_ID });
    expect(calls.map(args => args[0])).toEqual(['agents']);
  });

  it('shows a saved session again even if it could not be started now', async () => {
    const { run } = fakeClaude({ agents: { code: 0, output: listing() } });
    await expect(openLocalSession(run, { backgroundId: ID, args: [], issue: 'environment' })).resolves.toMatchObject({ id: ID });
  });

  it('continues the conversation in a new one when the saved session is gone', async () => {
    const { run, calls } = fakeClaude({ agents: { code: 0, output: listing() }, '--bg': { code: 0, output: STARTED } });
    await openLocalSession(run, { backgroundId: 'deadbeef', resumeId: SESSION_ID, args: ['--name', 'notes'] });
    expect(calls[1]).toEqual(['--bg', '--resume', SESSION_ID, '--name', 'notes']);
  });

  it('does not start one that has to run normally', async () => {
    const { run, calls } = fakeClaude({});
    await expect(openLocalSession(run, { args: [], issue: 'environment' })).resolves.toBe('environment');
    expect(calls).toEqual([]);
  });

  it('says why Claude refused', async () => {
    const untrusted = fakeClaude({ '--bg': { code: 1, output: 'Workspace not trusted. Run `claude` in C:\\x once' } });
    await expect(openLocalSession(untrusted.run, { args: [] })).resolves.toBe('untrusted');
    const old = fakeClaude({ '--bg': { code: 1, output: "error: unknown option '--bg'" } });
    await expect(openLocalSession(old.run, { args: [] })).resolves.toBe('failed');
  });

  it('stops a session it cannot find again', async () => {
    const { run, calls } = fakeClaude({ '--bg': { code: 0, output: STARTED }, agents: { code: 0, output: '[]' } });
    await expect(openLocalSession(run, { args: [] })).resolves.toBe('failed');
    expect(calls.at(-1)).toEqual(['stop', ID]);
  });
});

describe('ending a session', () => {
  it('accepts one that is already gone, and reports one that is not', async () => {
    await expect(stopLocalSession(fakeClaude({ stop: { code: 0, output: '' } }).run, ID)).resolves.toBeUndefined();
    await expect(stopLocalSession(fakeClaude({ agents: { code: 0, output: '[]' } }).run, ID)).resolves.toBeUndefined();
    await expect(stopLocalSession(fakeClaude({ agents: { code: 0, output: listing({ pid: 42 }) } }).run, ID)).rejects.toThrow();
    await expect(stopLocalSession(fakeClaude({}).run, ID)).rejects.toThrow();
  });

  function fakeTransport(exit: TransportExitInfo) {
    let onExit: (info: TransportExitInfo) => void = () => {};
    const start = vi.fn((_options: TransportStartOptions) => { queueMicrotask(() => onExit(exit)); return Promise.resolve(); });
    const dispose = vi.fn();
    return { start, dispose, transport: { start, dispose, onExit: (cb: typeof onExit) => { onExit = cb; } } as unknown as SessionTransport };
  }

  it('uses a connection of its own on a remote machine and closes it', async () => {
    const { transport, start, dispose } = fakeTransport({ exitCode: 0 });
    await stopRemoteSession(transport, { workingDir: '~', binary: 'claude', id: ID });
    expect(start.mock.calls[0][0]).toMatchObject({ workingDir: '~', env: {}, exitAfterCommand: true });
    expect(start.mock.calls[0][0].command?.args.slice(-2)).toEqual(['claude', ID]);
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('reports a machine that did not do it', async () => {
    const { transport, dispose } = fakeTransport({ exitCode: 1 });
    await expect(stopRemoteSession(transport, { workingDir: '~', binary: 'claude', id: ID })).rejects.toThrow('did not stop it');
    expect(dispose).toHaveBeenCalledOnce();
  });
});

describe('the report from a remote machine', () => {
  it('is found wherever the stream is cut', () => {
    const stream = `motd\r\n${marker(`${ID};${SESSION_ID}`)}\x1b[?1049h`;
    for (let cut = 1; cut < stream.length; cut++) {
      const reader = new KeepRunningReportReader();
      const reports = [reader.feed(stream.slice(0, cut)), reader.feed(stream.slice(cut))].filter(Boolean);
      expect(reports).toEqual([{ id: ID, sessionId: SESSION_ID }]);
    }
  });

  it('counts only once, so nothing printed later can replace it', () => {
    const reader = new KeepRunningReportReader();
    expect(reader.feed(marker('none;untrusted'))).toEqual({ issue: 'untrusted' });
    expect(reader.feed(marker(`${ID};${SESSION_ID}`))).toBeNull();
  });

  it('accepts only ids', () => {
    expect(new KeepRunningReportReader().feed(marker(`$(reboot);${SESSION_ID}`))).toBeNull();
    expect(new KeepRunningReportReader().feed(marker(`${ID};latest`))).toBeNull();
    expect(new KeepRunningReportReader().feed(marker('none;whatever'))).toEqual({ issue: 'failed' });
  });

  it('stops looking in a session that never reports', () => {
    const reader = new KeepRunningReportReader();
    for (let i = 0; i < 300; i++) expect(reader.feed('x'.repeat(1024))).toBeNull();
    expect(reader.feed(marker(`${ID};${SESSION_ID}`))).toBeNull();
  });
});
