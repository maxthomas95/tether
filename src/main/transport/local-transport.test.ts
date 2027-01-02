import { describe, it, expect, vi } from 'vitest';
import { createTransportOptions, getPtySpawnSpy, setupPtyTransportTest } from './transport-test-utils.test-helper';

// Exercise the transport's win32 branching (direct spawn vs cmd.exe wrapper)
// without depending on real cross-platform PATH resolution: process.execPath
// resolves "direct"; every other name is treated as an unresolved shell
// launch. Real resolution is covered by win-binary-resolver.test.ts.
vi.mock('./win-binary-resolver', () => ({
  resolveWindowsLaunch: (binary: string) =>
    binary === 'tether-test-direct-shim'
      ? { kind: 'direct', file: process.execPath, args: ['C:\\tools\\node_modules\\tool\\bin\\tool.js'] }
      : binary === process.execPath
      ? { kind: 'direct', file: binary }
      : { kind: 'shell', file: binary },
}));

import { LocalTransport } from './local-transport';

const baseOptions = createTransportOptions('C:\\repo\\tether');
const ptySpawnSpy = getPtySpawnSpy();

describe('LocalTransport', () => {
  it('runs maintenance argv without tokenizing or adding conversation flags', async () => {
    platform.set('linux');
    await new LocalTransport().start(baseOptions({ cliTool: 'claude', cliArgs: ['--verbose'],
      toolSessionId: 'conversation',
      command: { file: 'example-cli', args: ['--home', '/path with spaces', 'update'] } }));
    expect(ptySpawnSpy.mock.calls[0].slice(0, 2)).toEqual(['example-cli', ['--home', '/path with spaces', 'update']]);
  });
  const { ptyHarness, platform } = setupPtyTransportTest();

  it('reports not connected before start', () => {
    expect(new LocalTransport().connected).toBe(false);
  });

  it('reports connected after a successful start', async () => {
    platform.set('linux');
    const t = new LocalTransport();
    await t.start(baseOptions());
    expect(t.connected).toBe(true);
  });

  it('on win32, launches a resolved executable directly', async () => {
    platform.set('win32');
    await new LocalTransport().start(baseOptions({ binaryName: process.execPath }));
    const [file, args] = ptySpawnSpy.mock.calls[0];
    expect(file).toBe(process.execPath);
    expect(args).toEqual([]);
    expect(ptySpawnSpy.mock.calls[0][2].useConptyDll).toBe(true);
  });

  it('on win32, preserves quoted args through a direct shim launch', async () => {
    platform.set('win32');
    const arg = '--note=say "hello" & continue';
    await new LocalTransport().start(baseOptions({ binaryName: 'tether-test-direct-shim', cliArgs: [arg] }));
    const [file, args] = ptySpawnSpy.mock.calls[0];
    expect(file).toBe(process.execPath);
    expect(args).toEqual(['C:\\tools\\node_modules\\tool\\bin\\tool.js', arg]);
    expect(file).not.toBe('cmd.exe');
  });

  it('on win32, uses cmd.exe for an unresolved command', async () => {
    platform.set('win32');
    await new LocalTransport().start(baseOptions({ binaryName: 'tether-test-missing-cli' }));
    const [file, args] = ptySpawnSpy.mock.calls[0];
    expect(file).toBe('cmd.exe');
    expect(args).toEqual(['/d', '/c', 'tether-test-missing-cli']);
  });

  it('on win32, rejects unsafe command-position binary values', async () => {
    platform.set('win32');
    await expect(new LocalTransport().start(baseOptions({ binaryName: 'claude&calc' })))
      .rejects.toThrow(/unsafe/);
    expect(ptySpawnSpy).not.toHaveBeenCalled();
  });

  it('on win32, escapes cmd.exe expansion metacharacters in args', async () => {
    platform.set('win32');
    await new LocalTransport().start(baseOptions({
      binaryName: 'tether-test-missing-cli',
      cliArgs: ['--model', 'sonnet%PATH%', 'caret^x', 'fix&calc'],
    }));
    const [, args] = ptySpawnSpy.mock.calls[0];
    expect(args).toEqual(['/d', '/c', 'tether-test-missing-cli', '--model', 'sonnet^%PATH^%', 'caret^^x', 'fix^&calc']);
  });

  it('on win32, rejects quoted args for the batch-shim fallback', async () => {
    platform.set('win32');
    await expect(new LocalTransport().start(baseOptions({
      binaryName: 'tether-test-missing-cli',
      cliArgs: ['--note=foo"bar'],
    }))).rejects.toThrow(/double quotes/);
    expect(ptySpawnSpy).not.toHaveBeenCalled();
  });
  it('on POSIX, spawns the binary directly', async () => {
    platform.set('linux');
    await new LocalTransport().start(baseOptions({ binaryName: 'claude' }));
    const [file, args] = ptySpawnSpy.mock.calls[0];
    expect(file).toBe('claude');
    expect(args).toEqual([]);
    expect(ptySpawnSpy.mock.calls[0][2].useConptyDll).toBeUndefined();
  });

  it('tokenizes multi-token cliArgs entries on whitespace', async () => {
    platform.set('linux');
    await new LocalTransport().start(baseOptions({
      cliArgs: ['--permission-mode plan', '--model', 'sonnet'],
    }));
    const [, args] = ptySpawnSpy.mock.calls[0];
    expect(args).toEqual(['--permission-mode', 'plan', '--model', 'sonnet']);
  });

  it('preserves equals-form args that contain spaces', async () => {
    platform.set('linux');
    await new LocalTransport().start(baseOptions({
      cliArgs: ['--mcp-config=C:\\Users\\Max Thomas\\AppData\\config.json'],
    }));
    const [, args] = ptySpawnSpy.mock.calls[0];
    expect(args).toEqual(['--mcp-config=C:\\Users\\Max Thomas\\AppData\\config.json']);
  });

  it('passes claudeSessionId through buildCliArgsForTool as --session-id', async () => {
    platform.set('linux');
    await new LocalTransport().start(baseOptions({
      cliTool: 'claude',
      claudeSessionId: 'abc-123',
    }));
    const [, args] = ptySpawnSpy.mock.calls[0];
    expect(args).toContain('--session-id');
    expect(args).toContain('abc-123');
  });

  it('passes resumeClaudeSessionId as --resume (not --session-id)', async () => {
    platform.set('linux');
    await new LocalTransport().start(baseOptions({
      cliTool: 'claude',
      claudeSessionId: 'abc-123',
      resumeClaudeSessionId: 'old-456',
    }));
    const [, args] = ptySpawnSpy.mock.calls[0];
    expect(args).toContain('--resume');
    expect(args).toContain('old-456');
    expect(args).not.toContain('--session-id');
  });

  it('merges options.env into spawn env without dropping process.env', async () => {
    platform.set('linux');
    process.env.SHOULD_BE_PRESENT = 'yes';
    try {
      await new LocalTransport().start(baseOptions({
        env: { CUSTOM_VAR: 'hello' },
      }));
      const [, , spawnOpts] = ptySpawnSpy.mock.calls[0];
      expect(spawnOpts.env.CUSTOM_VAR).toBe('hello');
      expect(spawnOpts.env.SHOULD_BE_PRESENT).toBe('yes');
      expect(spawnOpts.env.TERM).toBe('xterm-256color');
      expect(spawnOpts.env.COLORTERM).toBe('truecolor');
    } finally {
      delete process.env.SHOULD_BE_PRESENT;
    }
  });

  it('injects IS_SANDBOX=1 when the local user is root (POSIX) and Claude skips permissions', async () => {
    platform.set('linux');
    const originalGetuid = process.getuid;
    process.getuid = () => 0;
    try {
      await new LocalTransport().start(baseOptions({
        cliArgs: ['--dangerously-skip-permissions'],
      }));
      const [, , spawnOpts] = ptySpawnSpy.mock.calls[0];
      expect(spawnOpts.env.IS_SANDBOX).toBe('1');
    } finally {
      process.getuid = originalGetuid;
    }
  });

  it('does not inject IS_SANDBOX when the local user is not root', async () => {
    platform.set('linux');
    const originalGetuid = process.getuid;
    process.getuid = () => 1000;
    try {
      await new LocalTransport().start(baseOptions({
        cliArgs: ['--dangerously-skip-permissions'],
      }));
      const [, , spawnOpts] = ptySpawnSpy.mock.calls[0];
      expect(spawnOpts.env.IS_SANDBOX).toBeUndefined();
    } finally {
      process.getuid = originalGetuid;
    }
  });

  it('passes cwd / cols / rows through to spawn', async () => {
    platform.set('linux');
    await new LocalTransport().start(baseOptions({
      workingDir: '/home/me/repo',
      cols: 132,
      rows: 50,
    }));
    const [, , spawnOpts] = ptySpawnSpy.mock.calls[0];
    expect(spawnOpts.cwd).toBe('/home/me/repo');
    expect(spawnOpts.cols).toBe(132);
    expect(spawnOpts.rows).toBe(50);
  });

  it('fans PTY data out to all onData listeners', async () => {
    platform.set('linux');
    const t = new LocalTransport();
    const cb1 = vi.fn();
    const cb2 = vi.fn();
    t.onData(cb1);
    t.onData(cb2);
    await t.start(baseOptions());

    ptyHarness.current!.emitData('hello');
    expect(cb1).toHaveBeenCalledWith('hello');
    expect(cb2).toHaveBeenCalledWith('hello');
  });

  it('flips connected to false and fans onExit on PTY exit', async () => {
    platform.set('linux');
    const t = new LocalTransport();
    const cb = vi.fn();
    t.onExit(cb);
    await t.start(baseOptions());
    expect(t.connected).toBe(true);

    ptyHarness.current!.emitExit({ exitCode: 0, signal: 15 });
    expect(t.connected).toBe(false);
    expect(cb).toHaveBeenCalledWith({ exitCode: 0, signal: '15' });
  });

  describe('when the process is created after spawn returns (Windows)', () => {
    const startPending = () => {
      platform.set('win32');
      ptyHarness.setPid(undefined);
      const t = new LocalTransport();
      const exitCb = vi.fn();
      t.onExit(exitCb);
      return { t, exitCb, started: t.start(baseOptions()) };
    };

    it('starts once the first output arrives', async () => {
      const { t, exitCb, started } = startPending();
      ptyHarness.current!.emitData('hello');
      await started;
      expect(t.connected).toBe(true);
      ptyHarness.current!.emitExit({ exitCode: 3 });
      expect(exitCb).toHaveBeenCalledWith({ exitCode: 3, signal: undefined });
    });

    it('rejects a failed launch instead of reporting a session that exited', async () => {
      const { t, exitCb, started } = startPending();
      ptyHarness.current!.emitExit({ exitCode: 267 });
      await expect(started).rejects.toThrow('Cannot create process, error code: 267');
      expect(t.connected).toBe(false);
      expect(exitCb).not.toHaveBeenCalled();
    });

    it('reports a normal exit when the process ran without any output', async () => {
      const { exitCb, started } = startPending();
      ptyHarness.current!.pid = 42;
      ptyHarness.current!.emitExit({ exitCode: 0 });
      await started;
      expect(exitCb).toHaveBeenCalledOnce();
    });

    it('does not leave start pending when it is disposed first', async () => {
      const { t, started } = startPending();
      t.dispose();
      await expect(started).rejects.toThrow('Session launch cancelled');
    });
  });

  it('write delegates to PTY when started', async () => {
    platform.set('linux');
    const t = new LocalTransport();
    await t.start(baseOptions());
    t.write('input');
    expect(ptyHarness.current!.write).toHaveBeenCalledWith('input');
  });

  it('write is a no-op when not started', () => {
    expect(() => new LocalTransport().write('x')).not.toThrow();
  });

  it('resize delegates to PTY', async () => {
    platform.set('linux');
    const t = new LocalTransport();
    await t.start(baseOptions());
    t.resize(120, 40);
    expect(ptyHarness.current!.resize).toHaveBeenCalledWith(120, 40);
  });

  it('resize swallows errors when PTY has exited', async () => {
    platform.set('linux');
    const t = new LocalTransport();
    await t.start(baseOptions());
    ptyHarness.current!.resize = vi.fn(() => { throw new Error('PTY exited'); });
    expect(() => t.resize(80, 24)).not.toThrow();
  });

  it('kill nulls the PTY and flips connected', async () => {
    platform.set('linux');
    const t = new LocalTransport();
    await t.start(baseOptions());
    const captured = ptyHarness.current!;
    t.kill();
    expect(captured.kill).toHaveBeenCalled();
    expect(t.connected).toBe(false);
  });

  it('dispose clears callbacks so post-dispose events do nothing', async () => {
    platform.set('linux');
    const t = new LocalTransport();
    const dataCb = vi.fn();
    const exitCb = vi.fn();
    t.onData(dataCb);
    t.onExit(exitCb);
    await t.start(baseOptions());
    const captured = ptyHarness.current!;

    t.dispose();
    captured.emitData('after dispose');
    captured.emitExit({ exitCode: 0 });
    expect(dataCb).not.toHaveBeenCalled();
    expect(exitCb).not.toHaveBeenCalled();
  });
});
