import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createHarness, makeElectronMockBase, type IpcRegistry } from './ipc-test-harness.test-helper';

const registry = vi.hoisted<IpcRegistry>(() => ({ handlers: new Map(), listeners: new Map() }));
vi.mock('electron', () => makeElectronMockBase(registry));

const sessionManagerMock = vi.hoisted(() => ({
  createSession: vi.fn(),
  listSessions: vi.fn().mockReturnValue([]),
  stopSession: vi.fn(),
  renameSession: vi.fn(),
  setParked: vi.fn(),
  setGroup: vi.fn(),
  removeSession: vi.fn(),
  writeToSession: vi.fn(),
  resizeSession: vi.fn(),
  getSession: vi.fn(),
}));
const sessionExtras = vi.hoisted(() => ({
  findVaultRefInSession: vi.fn(),
}));
vi.mock('../session/session-manager', () => ({
  sessionManager: sessionManagerMock,
  ...sessionExtras,
}));

const environmentRepoMocks = vi.hoisted(() => ({ getEnvironment: vi.fn() }));
vi.mock('../db/environment-repo', () => environmentRepoMocks);

const usageServiceMock = vi.hoisted(() => ({
  trackSession: vi.fn(),
  untrackSession: vi.fn(),
}));
vi.mock('../usage/usage-service', () => ({ usageService: usageServiceMock }));

const vaultAuthMock = vi.hoisted(() => ({ getStatus: vi.fn() }));
vi.mock('../vault/vault-auth', () => vaultAuthMock);

const dbState = vi.hoisted(() => ({ savedWorkspace: null as unknown, saveCount: 0, failWrite: false }));
vi.mock('../db/database', () => ({
  getDb: () => dbState,
  saveDb: () => {
    dbState.saveCount += 1;
    if (dbState.failWrite) throw new Error('Disk full');
  },
}));

const transcriptMocks = vi.hoisted(() => ({
  listTranscripts: vi.fn().mockResolvedValue([]),
  listCodexTranscripts: vi.fn().mockResolvedValue([]),
  listCopilotTranscripts: vi.fn().mockResolvedValue([]),
  listOpencodeTranscripts: vi.fn().mockResolvedValue([]),
}));
vi.mock('../claude/transcripts', () => ({ listTranscripts: transcriptMocks.listTranscripts }));
vi.mock('../codex/transcripts', () => ({ listCodexTranscripts: transcriptMocks.listCodexTranscripts }));
vi.mock('../copilot/transcripts', () => ({ listCopilotTranscripts: transcriptMocks.listCopilotTranscripts }));
vi.mock('../opencode/transcripts', () => ({ listOpencodeTranscripts: transcriptMocks.listOpencodeTranscripts }));

import { IPC } from '../../shared/constants';
import { registerSessionHandlers } from './session-handlers';

const harness = createHarness(registry);

const fakeSession = (overrides: Record<string, unknown> = {}) => ({
  id: 's1',
  label: 'session',
  workingDir: '/repo',
  claudeSessionId: undefined as string | undefined,
  cliTool: 'claude' as string,
  toolSessionId: undefined as string | undefined,
  toInfo: () => ({ id: 's1', label: 'session', workingDir: '/repo' }),
  ...overrides,
});

describe('session-handlers', () => {
  beforeEach(() => {
    harness.reset();
    Object.values(sessionManagerMock).forEach((m) => 'mockReset' in m && m.mockReset());
    Object.values(sessionExtras).forEach((m) => m.mockReset());
    environmentRepoMocks.getEnvironment.mockReset();
    Object.values(usageServiceMock).forEach((m) => m.mockReset());
    vaultAuthMock.getStatus.mockReset();
    dbState.savedWorkspace = null;
    dbState.failWrite = false;
    dbState.saveCount = 0;
    sessionManagerMock.listSessions.mockReturnValue([]);
    registerSessionHandlers(harness.ctx);
  });

  /** The callback bundle the handler passed to the most recent createSession call. */
  const lastCallbacks = () => sessionManagerMock.createSession.mock.calls.at(-1)?.[1];

  describe('SESSION_CREATE', () => {
    it('creates a session and returns toInfo()', async () => {
      const s = fakeSession();
      sessionManagerMock.createSession.mockResolvedValue(s);
      const opts = { workingDir: '/repo', environmentId: 'env-1' };
      const result = await harness.invoke<{ id: string }>(IPC.SESSION_CREATE, opts);
      expect(sessionManagerMock.createSession).toHaveBeenCalledWith(opts, expect.any(Object));
      expect(result).toEqual({ id: 's1', label: 'session', workingDir: '/repo' });
    });

    it('tracks Claude usage when claudeSessionId is set, with environmentId', async () => {
      sessionManagerMock.createSession.mockResolvedValue(fakeSession({ claudeSessionId: 'claude-uuid', environmentId: 'env-1' }));
      await harness.invoke(IPC.SESSION_CREATE, { workingDir: '/repo', environmentId: 'env-1' });
      expect(usageServiceMock.trackSession).toHaveBeenCalledWith('claude-uuid', '/repo', 'claude', 'env-1');
    });

    it('tracks local OpenCode usage when toolSessionId is set', async () => {
      sessionManagerMock.createSession.mockResolvedValue(fakeSession({ cliTool: 'opencode', toolSessionId: 'oc-id' }));
      await harness.invoke(IPC.SESSION_CREATE, { workingDir: '/repo', cliTool: 'opencode' });
      expect(usageServiceMock.trackSession).toHaveBeenCalledWith('oc-id', '/repo', 'opencode', undefined);
    });

    it('tracks Grok usage in the home folder the session was launched with', async () => {
      sessionManagerMock.createSession.mockResolvedValue({ ...fakeSession({ toolSessionId: 'grok-id', cliTool: 'grok' }), grokHome: '/other' });
      await harness.invoke(IPC.SESSION_CREATE, { workingDir: '/repo', cliTool: 'grok' });
      expect(usageServiceMock.trackSession).toHaveBeenCalledWith('grok-id', '/repo', 'grok', undefined, { env: { GROK_HOME: '/other' } });
    });

    it('tracks OpenCode usage for a named local environment', async () => {
      environmentRepoMocks.getEnvironment.mockReturnValue({ type: 'local' });
      sessionManagerMock.createSession.mockResolvedValue(fakeSession({ cliTool: 'opencode', toolSessionId: 'oc-id', environmentId: 'local-env' }));
      await harness.invoke(IPC.SESSION_CREATE, { workingDir: '/repo', cliTool: 'opencode', environmentId: 'local-env' });
      expect(usageServiceMock.trackSession).toHaveBeenCalledWith('oc-id', '/repo', 'opencode', 'local-env');
    });

    it.each(['ssh', 'coder', 'missing'] as const)('does not use host-local OpenCode usage for a known id in a %s environment', async type => {
      environmentRepoMocks.getEnvironment.mockReturnValue(type === 'missing' ? undefined : { type });
      sessionManagerMock.createSession.mockResolvedValue(fakeSession({ cliTool: 'opencode', toolSessionId: 'oc-id', environmentId: 'remote-env' }));
      await harness.invoke(IPC.SESSION_CREATE, { workingDir: '/repo', cliTool: 'opencode', environmentId: 'remote-env' });
      expect(usageServiceMock.trackSession).not.toHaveBeenCalled();
    });

    it.each(['claude', 'codex'] as const)('leaves remote %s usage to its existing side channel', async cliTool => {
      const session = fakeSession({ cliTool, toolSessionId: 'native-id', environmentId: 'remote-env',
        claudeSessionId: cliTool === 'claude' ? 'native-id' : undefined, usageSessionId: 'remote:usage-id' });
      sessionManagerMock.createSession.mockResolvedValue(session);
      sessionManagerMock.getSession.mockReturnValue(session);
      await harness.invoke(IPC.SESSION_CREATE, { workingDir: '/repo', cliTool, environmentId: 'remote-env' });
      lastCallbacks().onExit('s1', { exitCode: 0 });
      expect(usageServiceMock.trackSession).not.toHaveBeenCalled();
      expect(usageServiceMock.untrackSession).not.toHaveBeenCalled();
    });
  });

  describe('session exit usage cleanup', () => {
    it.each([
      [undefined, undefined, true],
      ['local-env', 'local', true],
      ['remote-env', 'ssh', false],
      ['remote-env', 'coder', false],
      ['missing-env', undefined, false],
    ] as const)('only untracks local OpenCode usage (%s, %s)', async (environmentId, type, local) => {
      sessionManagerMock.createSession.mockResolvedValue(fakeSession());
      await harness.invoke(IPC.SESSION_CREATE, { workingDir: '/repo' });
      environmentRepoMocks.getEnvironment.mockReturnValue(type ? { type } : undefined);
      sessionManagerMock.getSession.mockReturnValue(fakeSession({ cliTool: 'opencode', toolSessionId: 'oc-id', environmentId }));
      lastCallbacks().onExit('s1', { exitCode: 0 });
      if (local) expect(usageServiceMock.untrackSession).toHaveBeenCalledWith('oc-id');
      else expect(usageServiceMock.untrackSession).not.toHaveBeenCalled();
    });
  });

  describe('SESSION_VAULT_PREFLIGHT', () => {
    it('returns needsLogin:false when vault is disabled', async () => {
      vaultAuthMock.getStatus.mockReturnValue({ enabled: false, loggedIn: false });
      const result = await harness.invoke(IPC.SESSION_VAULT_PREFLIGHT, { workingDir: '/r' });
      expect(result).toEqual({ needsLogin: false });
    });

    it('returns needsLogin:false when already logged in', async () => {
      vaultAuthMock.getStatus.mockReturnValue({ enabled: true, loggedIn: true });
      const result = await harness.invoke(IPC.SESSION_VAULT_PREFLIGHT, { workingDir: '/r' });
      expect(result).toEqual({ needsLogin: false });
    });

    it('returns needsLogin:false when no vault refs found in the session', async () => {
      vaultAuthMock.getStatus.mockReturnValue({ enabled: true, loggedIn: false });
      sessionExtras.findVaultRefInSession.mockResolvedValue(null);
      const result = await harness.invoke(IPC.SESSION_VAULT_PREFLIGHT, { workingDir: '/r' });
      expect(result).toEqual({ needsLogin: false });
    });

    it('returns needsLogin:true with the source reason when refs are found', async () => {
      vaultAuthMock.getStatus.mockReturnValue({ enabled: true, loggedIn: false });
      sessionExtras.findVaultRefInSession.mockResolvedValue('env var ANTHROPIC_API_KEY');
      const result = await harness.invoke(IPC.SESSION_VAULT_PREFLIGHT, { workingDir: '/r' });
      expect(result).toEqual({ needsLogin: true, reason: 'env var ANTHROPIC_API_KEY' });
    });
  });

  it('SESSION_LIST returns toInfo() for each session', async () => {
    sessionManagerMock.listSessions.mockReturnValue([fakeSession({ id: 's1' }), fakeSession({ id: 's2' })]);
    const result = await harness.invoke(IPC.SESSION_LIST);
    expect(result).toEqual([
      { id: 's1', label: 'session', workingDir: '/repo' },
      { id: 's1', label: 'session', workingDir: '/repo' },
    ]);
  });

  it('SESSION_STOP / REMOVE forward sessionId to manager', async () => {
    await harness.invoke(IPC.SESSION_STOP, 's1');
    expect(sessionManagerMock.stopSession).toHaveBeenCalledWith('s1');

    await harness.invoke(IPC.SESSION_REMOVE, 's3');
    expect(sessionManagerMock.removeSession).toHaveBeenCalledWith('s3');
  });

  it('SESSION_RENAME updates the manager', async () => {
    await harness.invoke(IPC.SESSION_RENAME, 's1', 'New Name');
    expect(sessionManagerMock.renameSession).toHaveBeenCalledWith('s1', 'New Name');
  });

  it('accepts explicit park and unpark requests and rejects malformed arguments', async () => {
    await harness.invoke(IPC.SESSION_SET_PARKED, 's1', true);
    await harness.invoke(IPC.SESSION_SET_PARKED, 's1', false);
    await expect(harness.invoke(IPC.SESSION_SET_PARKED, 's1', 'false')).rejects.toThrow(TypeError);
    await expect(harness.invoke(IPC.SESSION_SET_PARKED, 42, true)).rejects.toThrow(TypeError);
    expect(sessionManagerMock.setParked.mock.calls).toEqual([['s1', true], ['s1', false]]);
  });

  it('SESSION_SET_GROUP accepts a group id or null and rejects anything else', async () => {
    await harness.invoke(IPC.SESSION_SET_GROUP, 's1', 'group-1');
    await harness.invoke(IPC.SESSION_SET_GROUP, 's1', null);
    for (const invalid of [undefined, '', 'has space', 7]) {
      await expect(harness.invoke(IPC.SESSION_SET_GROUP, 's1', invalid)).rejects.toThrow(TypeError);
    }
    expect(sessionManagerMock.setGroup.mock.calls).toEqual([['s1', 'group-1'], ['s1', undefined]]);
  });

  it('marks exits from parked sessions even if creation has not yet reached the renderer', async () => {
    sessionManagerMock.createSession.mockResolvedValue(fakeSession());
    await harness.invoke(IPC.SESSION_CREATE, { workingDir: '/repo', parked: true });
    sessionManagerMock.getSession.mockReturnValue(fakeSession({ parked: true }));
    lastCallbacks().onExit('s1', { exitCode: 1 });
    expect(harness.send).toHaveBeenCalledWith(IPC.SESSION_EXITED, 's1', { exitCode: 1, parked: true });
  });

  it('SESSION_INPUT / SESSION_RESIZE forward via emit', () => {
    harness.emit(IPC.SESSION_INPUT, 's1', 'hello');
    expect(sessionManagerMock.writeToSession).toHaveBeenCalledWith('s1', 'hello');

    harness.emit(IPC.SESSION_RESIZE, 's1', 100, 30);
    expect(sessionManagerMock.resizeSession).toHaveBeenCalledWith('s1', 100, 30);
  });

  describe('workspace save/load', () => {
    it('round-trips only a true parked flag and drops it on unpark', async () => {
      const row = { workingDir: '/repo', label: 'Read later' };
      const parked = { ...row, parked: true };
      await harness.invoke(IPC.WORKSPACE_SAVE, [parked, { ...row, parked: 'false' }], 1);
      expect(await harness.invoke(IPC.WORKSPACE_LOAD)).toEqual({ sessions: [parked, row], activeIndex: 1 });
      await harness.invoke(IPC.WORKSPACE_SAVE, [{ ...row, parked: false }, row], 1);
      expect(JSON.stringify(dbState.savedWorkspace)).not.toContain('parked');
    });

    it('round-trips the sidebar group and drops a malformed one', async () => {
      const row = { workingDir: '~', label: 'graph' };
      await harness.invoke(IPC.WORKSPACE_SAVE, [{ ...row, groupId: 'group-1' }, { ...row, groupId: { bad: true } }], 0);
      expect(await harness.invoke(IPC.WORKSPACE_LOAD)).toEqual({ sessions: [{ ...row, groupId: 'group-1' }, row], activeIndex: 0 });
    });

    it('WORKSPACE_SAVE persists into db.savedWorkspace', async () => {
      const sessions = [{ workingDir: '/r', label: 'a', launchSnapshotId: 'snap-1', restorePending: true, env: { SECRET: 'nope' } }];
      await harness.invoke(IPC.WORKSPACE_SAVE, sessions, 0);
      expect(dbState.savedWorkspace).toEqual({
        sessions: [{ workingDir: '/r', label: 'a', launchSnapshotId: 'snap-1', restorePending: true }],
        activeIndex: 0,
      });
      expect(JSON.stringify(dbState.savedWorkspace)).not.toContain('SECRET');
      expect(dbState.saveCount).toBe(1);
    });

    it('rolls back a failed save and writes an identical retry, including stopped state and split sizes', async () => {
      const sessions = [{ workingDir: '/repo', label: 'One', stopped: true }];
      const split = { type: 'split', direction: 'horizontal', ratio: 0.35,
        children: [{ type: 'leaf', sessionIndex: 0 }, { type: 'leaf', sessionIndex: null }] };
      const save = () => harness.invoke(IPC.WORKSPACE_SAVE, sessions, 0, undefined, split);
      dbState.failWrite = true;
      await expect(save()).rejects.toThrow('Disk full');
      expect(dbState.savedWorkspace).toBeNull();
      dbState.failWrite = false;
      await save();
      expect(dbState.saveCount).toBe(2);
      expect(await harness.invoke(IPC.WORKSPACE_LOAD)).toEqual({ sessions, activeIndex: 0, split });
    });

    it('keeps saved sessions when split layout data is invalid', async () => {
      const sessions = [{ workingDir: '/repo', label: 'One' }];
      dbState.savedWorkspace = { sessions, activeIndex: 0, split: { type: 'leaf', sessionIndex: 42 } };
      expect(await harness.invoke(IPC.WORKSPACE_LOAD)).toEqual({ sessions, activeIndex: 0 });
    });

    it('does not write an identical workspace twice', async () => {
      const sessions = [{ workingDir: '/r', label: 'a' }];
      await harness.invoke(IPC.WORKSPACE_SAVE, sessions, 0);
      await harness.invoke(IPC.WORKSPACE_SAVE, sessions, 0);
      expect(dbState.saveCount).toBe(1);
    });

    it('writes a changed workspace', async () => {
      await harness.invoke(IPC.WORKSPACE_SAVE, [{ workingDir: '/r', label: 'a' }], 0);
      await harness.invoke(IPC.WORKSPACE_SAVE, [{ workingDir: '/r', label: 'renamed' }], 0);
      expect(dbState.saveCount).toBe(2);
    });

    it('WORKSPACE_LOAD returns the stored workspace', async () => {
      dbState.savedWorkspace = {
        sessions: [
          { workingDir: '/r', label: 'old', env: { SECRET: 'nope' }, cliArgs: ['--secret'], launchSnapshotId: 'snap-1' },
          { workingDir: '/old', label: 'metadata-only' },
        ],
        activeIndex: -1,
      };
      expect(await harness.invoke(IPC.WORKSPACE_LOAD)).toEqual({
        sessions: [
          { workingDir: '/r', label: 'old', launchSnapshotId: 'snap-1' },
          { workingDir: '/old', label: 'metadata-only' },
        ],
        activeIndex: -1,
      });
      expect(JSON.stringify(await harness.invoke(IPC.WORKSPACE_LOAD))).not.toContain('SECRET');
      expect(JSON.stringify(await harness.invoke(IPC.WORKSPACE_LOAD))).not.toContain('--secret');
    });

    it('saves canvas geometry atomically with the session ordering it references', async () => {
      const sessions = [{ workingDir: '/a', label: 'a' }, { workingDir: '/b', label: 'b' }];
      const canvas = { panels: [{ sessionIndex: 1, x: -200, y: 70, width: 640, height: 420, z: 1 }],
        viewport: { x: -300, y: 0 }, focusedSessionIndex: 1 };
      await harness.invoke(IPC.WORKSPACE_SAVE, sessions, 1, canvas);
      expect(await harness.invoke(IPC.WORKSPACE_LOAD)).toEqual({ sessions, activeIndex: 1, canvas });
      expect(dbState.saveCount).toBe(1);
    });
  });

  describe('TRANSCRIPTS_LIST', () => {
    it('claude (default) routes to listTranscripts', async () => {
      await harness.invoke(IPC.TRANSCRIPTS_LIST, '/r');
      expect(transcriptMocks.listTranscripts).toHaveBeenCalledWith('/r');
    });

    it('codex routes to listCodexTranscripts', async () => {
      await harness.invoke(IPC.TRANSCRIPTS_LIST, '/r', 'codex');
      expect(transcriptMocks.listCodexTranscripts).toHaveBeenCalledWith('/r');
    });

    it('copilot routes to listCopilotTranscripts', async () => {
      await harness.invoke(IPC.TRANSCRIPTS_LIST, '/r', 'copilot');
      expect(transcriptMocks.listCopilotTranscripts).toHaveBeenCalledWith('/r');
    });

    it('opencode routes to listOpencodeTranscripts', async () => {
      await harness.invoke(IPC.TRANSCRIPTS_LIST, '/r', 'opencode');
      expect(transcriptMocks.listOpencodeTranscripts).toHaveBeenCalledWith('/r');
    });
  });
});
