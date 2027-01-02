import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  use: vi.fn(),
  applyRemoteGrok: vi.fn(),
}));

vi.mock('../logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn() }) }));
vi.mock('../remote-files/remote-shell', () => ({
  OUTPUT_MARKER: '__TETHER_FILES__',
  remoteShells: { use: mocks.use },
}));
vi.mock('../usage/usage-service', () => ({
  usageService: { applyRemoteGrok: mocks.applyRemoteGrok },
}));

import {
  GROK_USAGE_SCRIPT,
  grokRemoteUsageKey,
  grokRemoteUsageService,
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

beforeEach(() => {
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
  it('prints the usage file and effort sidecar after the output marker', () => {
    expect(GROK_USAGE_SCRIPT).toContain('printf "%s\\n" __TETHER_FILES__');
    expect(GROK_USAGE_SCRIPT).toContain('printf "\\n%s\\n" "__TETHER_GROK_EFFORT__"');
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

  it('ignores a result that arrives after the pane stops', async () => {
    let finish: (value: string) => void = () => undefined;
    mocks.use.mockReturnValue(new Promise<string>(resolve => { finish = resolve; }));
    const session = options();
    grokRemoteUsageService.start(session);
    grokRemoteUsageService.stop(session.sessionId);
    finish(USAGE);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.applyRemoteGrok).not.toHaveBeenCalled();
    grokRemoteUsageService.stop('missing');
  });

  it('replaces an earlier poll for the same pane', async () => {
    mocks.use.mockResolvedValue('');
    grokRemoteUsageService.start(options());
    grokRemoteUsageService.start(options({ nativeSessionId: '22222222-2222-4333-8444-555555555555' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.use).toHaveBeenCalledTimes(2);
  });
});
