import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  use: vi.fn(),
  applyRemoteGrok: vi.fn(),
}));

vi.mock('../logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn() }) }));
vi.mock('../usage/remote-probe-channels', () => ({ BACKOFF_MS: [30_000, 60_000] }));
vi.mock('../cli-config/remote/ssh-control-connection', () => ({ connectSshControl: vi.fn() }));
vi.mock('../db/environment-repo', () => ({ getEnvironment: vi.fn() }));
vi.mock('../ssh/resolve-ssh-config', () => ({ resolveSshConfig: vi.fn() }));
vi.mock('../remote-files/remote-shell', async importOriginal => ({
  ...await importOriginal<typeof import('../remote-files/remote-shell')>(),
  remoteShells: { use: mocks.use },
}));
vi.mock('../usage/usage-service', () => ({
  usageService: { applyRemoteGrok: mocks.applyRemoteGrok },
}));

import { findSh, localShell, posixPath } from '../remote-files/posix-sh.test-helper';
import { clearRemoteAuthFailure, markRemoteAuthFailed, resetRemoteAuthState } from '../usage/remote-auth-state';
import {
  GROK_USAGE_SCRIPT,
  GrokRemoteUsageService,
  grokRemoteUsageKey,
  splitGrokRemotePayload,
  type GrokRemoteUsageSession,
} from './remote-usage';

const ID = '11111111-2222-4333-8444-555555555555';
const USAGE = JSON.stringify({
  sessionId: ID,
  updatedAt: '2027-01-02T05:33:21.000Z',
  session: {
    inputTokens: 150, outputTokens: 20, cachedReadTokens: 90, cacheCreationTokens: 0,
    reasoningTokens: 4, turnCount: 1, primaryModelId: 'grok-4.7',
  },
  turns: [{
    endedAt: '2027-01-02T05:33:21.000Z',
    inputTokens: 150, outputTokens: 20, cachedReadTokens: 90, cacheCreationTokens: 0,
    reasoningTokens: 4, primaryModelId: 'grok-4.7',
  }],
});

function options(over: Partial<GrokRemoteUsageSession> = {}): GrokRemoteUsageSession {
  return {
    sessionId: 'pane',
    nativeSessionId: ID,
    environmentId: 'ssh-a',
    workspace: '',
    workingDir: '/work',
    onStatus: vi.fn(),
    ...over,
  };
}

let grokRemoteUsageService: GrokRemoteUsageService;

beforeEach(() => {
  resetRemoteAuthState();
  grokRemoteUsageService = new GrokRemoteUsageService();
  vi.useFakeTimers();
  mocks.use.mockReset();
  mocks.applyRemoteGrok.mockReset();
});

afterEach(() => {
  grokRemoteUsageService.dispose();
  vi.useRealTimers();
});

describe('splitGrokRemotePayload', () => {
  it('reads usage JSON and the effort sidecar', () => {
    expect(splitGrokRemotePayload(`${USAGE}\n__TETHER_GROK_EFFORT__\ngrok-4.7\nxhigh\n`)).toEqual({
      usage: USAGE,
      effort: 'xhigh',
    });
  });

  it('accepts a single-line effort file and usage without a sidecar', () => {
    expect(splitGrokRemotePayload(`${USAGE}\n__TETHER_GROK_EFFORT__\nhigh\n`)).toEqual({
      usage: USAGE,
      effort: 'high',
    });
    expect(splitGrokRemotePayload(`  ${USAGE}  `)).toEqual({ usage: USAGE, effort: null });
  });

  it('treats a missing file, empty usage, or spaced effort as no reading', () => {
    expect(splitGrokRemotePayload('')).toBeNull();
    expect(splitGrokRemotePayload('\n__TETHER_GROK_EFFORT__\nxhigh\n')).toBeNull();
    expect(splitGrokRemotePayload(`${USAGE}\n__TETHER_GROK_EFFORT__\nnot an effort\n`)).toEqual({
      usage: USAGE,
      effort: null,
    });
  });
});

describe('grokRemoteUsageKey', () => {
  it('keeps the same conversation id apart on two hosts', () => {
    expect(grokRemoteUsageKey('ssh-a', '', ID)).not.toBe(grokRemoteUsageKey('ssh-b', '', ID));
  });
});

describe('GROK_USAGE_SCRIPT', () => {
  const sh = findSh();
  let home: string;
  beforeEach(() => {
    vi.useRealTimers();
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-grok-remote-'));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  const write = (grokHome: string, files: Record<string, string>) => {
    const dir = path.join(home, grokHome, 'agent-host', 'sessions', ID);
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  };
  const run = async (grokHome = '') => {
    const root = posixPath(sh!, home);
    return splitGrokRemotePayload(await localShell(sh!, root).run(GROK_USAGE_SCRIPT, [ID, grokHome && `${root}/${grokHome}`]));
  };

  it.skipIf(!sh)('prints usage and effort in a real shell', async () => {
    write('.grok', { 'usage.json': USAGE, 'grok-session-effort': 'grok-4.7\nxhigh' });
    expect(await run()).toEqual({ usage: USAGE, effort: 'xhigh' });
  });

  it.skipIf(!sh)('prints usage alone when there is no effort file', async () => {
    write('.grok', { 'usage.json': USAGE });
    expect(await run()).toEqual({ usage: USAGE, effort: null });
  });

  it.skipIf(!sh)('prints nothing before Grok has written usage', async () => {
    expect(await run()).toBeNull();
  });

  it.skipIf(!sh)('reads the GROK_HOME it is given', async () => {
    write('other', { 'usage.json': USAGE });
    expect(await run()).toBeNull();
    expect(await run('other')).toEqual({ usage: USAGE, effort: null });
  });
});

describe('grokRemoteUsageService', () => {
  it('rejects a conversation id that is not a UUID', () => {
    const session = options({ nativeSessionId: '../etc' });
    grokRemoteUsageService.start(session);
    expect(session.onStatus).toHaveBeenCalledWith('unavailable');
    expect(mocks.use).not.toHaveBeenCalled();
  });

  it('applies a remote snapshot and keeps polling', async () => {
    mocks.use.mockImplementation(async (_env: string, _workspace: string, action: (shell: { run: typeof vi.fn }) => unknown) =>
      action({ run: vi.fn().mockResolvedValue(`${USAGE}\n__TETHER_GROK_EFFORT__\ngrok-4.7\nxhigh\n`) }));
    const session = options({ grokHome: '/opt/grok' });
    grokRemoteUsageService.start(session);
    await vi.advanceTimersByTimeAsync(0);

    expect(session.onStatus).toHaveBeenNthCalledWith(1, 'pending');
    expect(session.onStatus).toHaveBeenLastCalledWith('collecting');
    expect(mocks.applyRemoteGrok).toHaveBeenCalledWith(
      grokRemoteUsageKey('ssh-a', '', ID),
      '/work',
      'ssh-a',
      expect.objectContaining({ nativeSessionId: ID, identity: ID }),
      expect.objectContaining({ cliTool: 'grok', currentReasoningEffort: 'xhigh', inputTokens: 60 }),
    );

    mocks.use.mockImplementation(async (_env: string, _workspace: string, action: (shell: { run: typeof vi.fn }) => unknown) =>
      action({ run: vi.fn().mockResolvedValue('') }));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(session.onStatus).toHaveBeenLastCalledWith('pending');
    expect(mocks.applyRemoteGrok).toHaveBeenLastCalledWith(
      grokRemoteUsageKey('ssh-a', '', ID), '/work', 'ssh-a', expect.any(Object), null,
    );
  });

  it('marks the pane unavailable when the remote read fails', async () => {
    mocks.use.mockRejectedValueOnce(new Error('connection lost'));
    const session = options();
    grokRemoteUsageService.start(session);
    await vi.advanceTimersByTimeAsync(0);
    expect(session.onStatus).toHaveBeenLastCalledWith('unavailable');
    expect(mocks.applyRemoteGrok).toHaveBeenCalledWith(
      grokRemoteUsageKey('ssh-a', '', ID), '/work', 'ssh-a', expect.any(Object), null,
    );
  });

  it('reads once more when the pane stops, then lets go', async () => {
    mocks.use.mockResolvedValue(USAGE);
    grokRemoteUsageService.start(options());
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.use).toHaveBeenCalledTimes(1);
    grokRemoteUsageService.stop('pane');
    grokRemoteUsageService.stop('pane');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.use).toHaveBeenCalledTimes(2);
    expect(mocks.applyRemoteGrok).toHaveBeenCalledTimes(2);
  });

  it('reads again after a stop that lands during a read', async () => {
    let finish: (value: string) => void = () => undefined;
    mocks.use.mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve; })).mockResolvedValue(USAGE);
    grokRemoteUsageService.start(options());
    grokRemoteUsageService.stop('pane');
    expect(mocks.use).toHaveBeenCalledTimes(1);
    finish('');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.use).toHaveBeenCalledTimes(2);
    expect(mocks.applyRemoteGrok.mock.lastCall?.[4]).toMatchObject({ inputTokens: 60 });
  });

  it('waits longer after each failure and recovers', async () => {
    mocks.use.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(USAGE);
    const session = options();
    grokRemoteUsageService.start(session);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(mocks.use).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.use).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(mocks.use).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(session.onStatus).toHaveBeenLastCalledWith('collecting');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.use).toHaveBeenCalledTimes(4);
  });

  it('does not connect for a last read while the host is failing', async () => {
    mocks.use.mockRejectedValue(new Error('offline'));
    grokRemoteUsageService.start(options());
    await vi.advanceTimersByTimeAsync(0);
    grokRemoteUsageService.stop('pane');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(mocks.use).toHaveBeenCalledTimes(1);
  });

  it('never repeats a refused sign-in until the credentials change', async () => {
    mocks.use.mockImplementationOnce(async () => {
      markRemoteAuthFailed('ssh-a');
      throw new Error('All configured authentication methods failed');
    }).mockResolvedValue(USAGE);
    const session = options();
    grokRemoteUsageService.start(session);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(mocks.use).toHaveBeenCalledTimes(1);
    expect(session.onStatus).toHaveBeenLastCalledWith('unavailable');

    // A second pane on the same host must not try the refused password either.
    grokRemoteUsageService.start(options({ sessionId: 'second' }));
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(mocks.use).toHaveBeenCalledTimes(1);

    clearRemoteAuthFailure('ssh-b');
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.use).toHaveBeenCalledTimes(1);
    clearRemoteAuthFailure('ssh-a');
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.use).toHaveBeenCalledTimes(3);
    expect(session.onStatus).toHaveBeenLastCalledWith('collecting');
  });

  it('ignores a result that arrives after Tether shuts down', async () => {
    let finish: (value: string) => void = () => undefined;
    mocks.use.mockReturnValue(new Promise<string>(resolve => { finish = resolve; }));
    const session = options();
    grokRemoteUsageService.start(session);
    grokRemoteUsageService.dispose();
    finish(USAGE);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.applyRemoteGrok).not.toHaveBeenCalled();
    grokRemoteUsageService.stop('missing');
  });

  it('moves the pane to another conversation after a last look at the first', async () => {
    const NEXT = '22222222-2222-4333-8444-555555555555';
    mocks.use.mockResolvedValue('');
    grokRemoteUsageService.start(options());
    await vi.advanceTimersByTimeAsync(0);
    grokRemoteUsageService.start(options({ nativeSessionId: NEXT }));
    await vi.advanceTimersByTimeAsync(0);
    mocks.applyRemoteGrok.mockClear();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.applyRemoteGrok.mock.calls.map(call => call[0])).toEqual([grokRemoteUsageKey('ssh-a', '', NEXT)]);
  });
});
