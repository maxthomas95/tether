import { EventEmitter } from 'node:events';
import { PassThrough, Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  env: null as null | { type: string; config: string },
  connect: vi.fn(),
  spawn: vi.fn(),
  markFailed: vi.fn(),
}));
vi.mock('node:child_process', () => ({ spawn: fake.spawn }));
vi.mock('../db/environment-repo', () => ({ getEnvironment: () => fake.env }));
vi.mock('../ssh/resolve-ssh-config', () => ({ resolveSshConfig: async (config: unknown) => config }));
vi.mock('../cli-config/remote/ssh-control-connection', () => ({ connectSshControl: fake.connect }));
vi.mock('../usage/remote-auth-state', () => ({ authGeneration: () => 1, markRemoteAuthFailed: fake.markFailed }));

import { OUTPUT_MARKER, RemoteShells, buildShellCommand, type RemoteShell } from './remote-shell';

const shell = (): RemoteShell & { closed: boolean } => {
  const state = { closed: false, run: vi.fn(async () => 'ok'), isClosed: () => state.closed, close: vi.fn(() => { state.closed = true; }) };
  return state;
};

beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); });
afterEach(() => vi.useRealTimers());

describe('RemoteShells', () => {
  it('shares one connection per machine and closes it when idle', async () => {
    const first = shell();
    const open = vi.fn(async () => first);
    const shells = new RemoteShells(open);
    await Promise.all([shells.use('a', '', s => s.run('x', [])), shells.use('a', '', s => s.run('y', []))]);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    await shells.use('a', '', s => s.run('z', []));
    expect(open).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(first.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(first.closed).toBe(true);
    await shells.use('a', 'workspace', s => s.run('x', []));
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('connects again after a drop, a failure or an edit of the environment', async () => {
    const made: ReturnType<typeof shell>[] = [];
    const open = vi.fn(async () => { const next = shell(); made.push(next); return next; });
    const shells = new RemoteShells(open);
    await shells.use('a', '', s => s.run('x', []));
    made[0].closed = true;
    await Promise.all([shells.use('a', '', s => s.run('x', [])), shells.use('a', '', s => s.run('x', []))]);
    expect(open).toHaveBeenCalledTimes(2);
    shells.forget('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(made[1].closed).toBe(true);
    open.mockRejectedValueOnce(new Error('no route'));
    await expect(shells.use('a', '', s => s.run('x', []))).rejects.toThrow('no route');
    await expect(shells.use('a', '', s => s.run('x', []))).resolves.toBe('ok');
    shells.dispose();
    await vi.advanceTimersByTimeAsync(0);
    expect(made.at(-1)!.closed).toBe(true);
  });
});

describe('SSH', () => {
  beforeEach(() => { fake.env = { type: 'ssh', config: '{"host":"h"}' }; });
  const connection = (stdout: string, code = 0) => ({
    exec: vi.fn(async () => ({ stdout, stderr: '', code })), onClose: vi.fn(), end: vi.fn(),
  });

  it('runs a quoted command and drops what the login printed first', async () => {
    const conn = connection(`Welcome!\n${OUTPUT_MARKER}\nresult\n`);
    fake.connect.mockResolvedValue(conn);
    const input = Readable.from([]);
    expect(await new RemoteShells().use('e', '', s => s.run('echo "$1"', ["it's"], { input, timeoutMs: 0 }))).toBe('result\n');
    expect(conn.exec).toHaveBeenCalledWith(buildShellCommand('echo "$1"', ["it's"]), expect.objectContaining({ input, timeoutMs: 0 }));
    expect(buildShellCommand('echo "$1"', ["it's"])).toBe(String.raw`sh -c 'echo "$1"' tether 'it'\''s'`);
  });

  it('reports the exit code when the command gave no result', async () => {
    fake.connect.mockResolvedValue(connection('', 12));
    await expect(new RemoteShells().use('e', '', s => s.run('x', []))).rejects.toMatchObject({ code: 12 });
  });

  it('remembers a refused sign-in for the background readers', async () => {
    fake.connect.mockRejectedValue(new Error('All configured authentication methods failed'));
    await expect(new RemoteShells().use('e', '', s => s.run('x', []))).rejects.toThrow();
    expect(fake.markFailed).toHaveBeenCalledWith('e');
  });

  it('refuses a local environment', async () => {
    fake.env = { type: 'local', config: '{}' };
    await expect(new RemoteShells().use('e', '', s => s.run('x', []))).rejects.toThrow('not a remote machine');
  });
});

describe('Coder', () => {
  beforeEach(() => { fake.env = { type: 'coder', config: '{"binaryPath":" coder2 "}' }; });
  const child = () => Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(),
  });

  it('starts one coder process per command and sends the input', async () => {
    const proc = child();
    fake.spawn.mockReturnValue(proc);
    const sent: Buffer[] = [];
    proc.stdin.on('data', (data: Buffer) => sent.push(data));
    const done = new RemoteShells().use('e', 'dev', s => s.run('cat', [], { input: Readable.from([Buffer.from('hi')]) }));
    await vi.waitFor(() => expect(Buffer.concat(sent).toString()).toBe('hi'));
    proc.stdout.emit('data', Buffer.from(`${OUTPUT_MARKER}\nok`));
    proc.emit('close', 0);
    await expect(done).resolves.toBe('ok');
    expect(fake.spawn).toHaveBeenCalledWith('coder2', ['ssh', '--disable-autostart', 'dev', '--', buildShellCommand('cat', [])], expect.anything());
  });

  it('stops on cancel, timeout, a missing binary and endless output', async () => {
    const run = async (act: (proc: ReturnType<typeof child>, controller: AbortController) => void) => {
      const proc = child();
      fake.spawn.mockReturnValue(proc);
      const controller = new AbortController();
      const done = new RemoteShells().use('e', 'dev', s => s.run('x', [], { signal: controller.signal }));
      const outcome = expect(done).rejects;
      await vi.waitFor(() => expect(fake.spawn).toHaveBeenCalled());
      fake.spawn.mockClear();
      act(proc, controller);
      return { outcome, proc };
    };
    const cancelled = await run((_proc, controller) => controller.abort());
    await cancelled.outcome.toThrow('cancelled');
    expect(cancelled.proc.kill).toHaveBeenCalled();
    await (await run(() => { void vi.advanceTimersByTimeAsync(21_000); })).outcome.toThrow('timed out');
    await (await run(proc => { proc.emit('error', new Error('ENOENT')); })).outcome.toThrow('ENOENT');
    await (await run(proc => { proc.stdout.emit('data', Buffer.alloc(3 * 1024 * 1024)); })).outcome.toThrow('exceeded limit');
    await (await run(proc => { proc.emit('close', 1); })).outcome.toThrow('did not finish');
  });
});
