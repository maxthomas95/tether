import { describe, expect, it, vi } from 'vitest';
import type { SessionTransport, TransportExitInfo, TransportStartOptions } from '../transport/types';
import {
  CompanionShellManager,
  resolveLocalShellCommand,
  type CompanionShellParent,
} from './companion-shell-manager';

function createFakeTransport() {
  let dataCb: ((data: string) => void) | null = null;
  let exitCb: ((info: TransportExitInfo) => void) | null = null;
  let connected = false;
  const written: string[] = [];
  const resizes: Array<[number, number]> = [];
  let startOptions: TransportStartOptions | null = null;

  const transport: SessionTransport = {
    get connected() {
      return connected;
    },
    start: vi.fn(async (opts: TransportStartOptions) => {
      startOptions = opts;
      connected = true;
      // Remote setup noise during start() should be suppressed for remote transports
      dataCb?.('__handshake__');
    }),
    write: vi.fn((data: string) => {
      written.push(data);
    }),
    resize: vi.fn((cols: number, rows: number) => {
      resizes.push([cols, rows]);
    }),
    stop: vi.fn(async () => {
      connected = false;
    }),
    kill: vi.fn(() => {
      connected = false;
    }),
    dispose: vi.fn(() => {
      connected = false;
    }),
    onData: vi.fn((cb) => {
      dataCb = cb;
    }),
    onExit: vi.fn((cb) => {
      exitCb = cb;
    }),
  };

  return {
    transport,
    written,
    resizes,
    getStartOptions: () => startOptions,
    emitData: (data: string) => dataCb?.(data),
    emitExit: (info: TransportExitInfo) => {
      connected = false;
      exitCb?.(info);
    },
  };
}

describe('resolveLocalShellCommand', () => {
  it('prefers pwsh then powershell then cmd.exe on win32', () => {
    const pwsh = resolveLocalShellCommand({}, 'win32', (bin) =>
      bin === 'pwsh' ? { kind: 'direct', file: 'C:\\pwsh.exe', args: [] } : { kind: 'shell', file: bin },
    );
    expect(pwsh).toEqual({ file: 'pwsh', args: ['-NoLogo'], label: 'PowerShell 7' });

    const ps = resolveLocalShellCommand({}, 'win32', (bin) =>
      bin === 'powershell' ? { kind: 'direct', file: 'C:\\powershell.exe', args: [] } : { kind: 'shell', file: bin },
    );
    expect(ps).toEqual({ file: 'powershell', args: ['-NoLogo'], label: 'PowerShell' });

    const cmd = resolveLocalShellCommand({}, 'win32', (bin) => ({ kind: 'shell', file: bin }));
    expect(cmd).toEqual({ file: 'cmd.exe', args: [], label: 'Command Prompt' });
  });

  it('uses $SHELL with -l for login-capable POSIX shells', () => {
    expect(resolveLocalShellCommand({ SHELL: '/bin/zsh' }, 'linux')).toEqual({
      file: '/bin/zsh',
      args: ['-l'],
      label: 'zsh',
    });
    expect(resolveLocalShellCommand({ SHELL: '/bin/sh' }, 'linux')).toEqual({
      file: '/bin/sh',
      args: [],
      label: 'sh',
    });
  });
});

describe('CompanionShellManager', () => {
  const parent: CompanionShellParent = {
    id: 'sess-1',
    workingDir: '/repo/tether',
    environmentId: 'ssh-1',
    maintenanceEnv: { API_TOKEN: 'secret-value' },
  };

  it('starts a remote companion shell with parent env, suppresses handshake noise, and reuses when open', async () => {
    const fake = createFakeTransport();
    const mgr = new CompanionShellManager({
      getParent: (id) => (id === 'sess-1' ? parent : undefined),
      createTransport: async () => ({ transport: fake.transport, isRemote: true }),
    });

    const received: string[] = [];
    const exits: TransportExitInfo[] = [];
    const callbacks = {
      onData: (_id: string, data: string) => received.push(data),
      onExit: (_id: string, info: TransportExitInfo) => exits.push(info),
    };

    const first = await mgr.open('sess-1', 100, 20, callbacks);
    expect(first).toEqual({ ok: true, alreadyRunning: false, shellLabel: 'Remote shell' });
    expect(fake.getStartOptions()).toMatchObject({
      workingDir: '/repo/tether',
      env: { API_TOKEN: 'secret-value' },
      exitAfterCommand: true,
      command: { file: 'sh', args: ['-c', 'exec "${SHELL:-/bin/sh}" -l'] },
    });
    // Handshake data emitted during start() is suppressed for remote transports
    expect(received).toEqual([]);

    fake.emitData('prompt$ ');
    expect(received).toEqual(['prompt$ ']);

    mgr.write('sess-1', 'git status\r');
    expect(fake.written).toEqual(['git status\r']);

    // Opening again reuses the running transport instead of spawning a second shell
    const second = await mgr.open('sess-1', 120, 24, callbacks);
    expect(second).toEqual({ ok: true, alreadyRunning: true, shellLabel: 'Remote shell' });
    expect(fake.resizes).toEqual([[120, 24]]);

    fake.emitExit({ exitCode: 0 });
    expect(exits).toEqual([{ exitCode: 0 }]);
    expect(mgr.isOpen('sess-1')).toBe(false);
  });

  it('kills and disposes companion shells on kill() and dispose()', async () => {
    const fake = createFakeTransport();
    const mgr = new CompanionShellManager({
      getParent: () => parent,
      createTransport: async () => ({ transport: fake.transport, isRemote: false }),
      platform: 'linux',
    });

    await mgr.open('sess-1', 80, 18, { onData: () => {}, onExit: () => {} });
    expect(mgr.isOpen('sess-1')).toBe(true);

    mgr.dispose();
    expect(fake.transport.kill).toHaveBeenCalledOnce();
    expect(fake.transport.dispose).toHaveBeenCalledOnce();
    expect(mgr.isOpen('sess-1')).toBe(false);
  });
});
