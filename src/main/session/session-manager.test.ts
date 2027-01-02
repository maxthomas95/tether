import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { SessionTransport, TransportExitInfo, TransportStartOptions } from '../transport/types';
import type { CliToolId } from '../../shared/types';

const transportHarness = vi.hoisted(() => {
  const state = {
    instances: [] as Array<{
      start: ReturnType<typeof vi.fn<(options: TransportStartOptions) => Promise<void>>>;
      write: ReturnType<typeof vi.fn>;
      dispose: ReturnType<typeof vi.fn<() => void>>;
      onData: ReturnType<typeof vi.fn<(callback: (data: string) => void) => void>>;
      onExit: ReturnType<typeof vi.fn<(callback: (info: TransportExitInfo) => void) => void>>;
      kill: ReturnType<typeof vi.fn<() => void>>;
      stop: ReturnType<typeof vi.fn<() => Promise<void>>>;
    }>,
    startImpl: vi.fn<(options: TransportStartOptions) => Promise<void>>(async () => undefined),
  };

  class FakeLocalTransport implements SessionTransport {
    start = vi.fn((options: TransportStartOptions) => state.startImpl(options));
    write = vi.fn();
    resize = vi.fn();
    stop = vi.fn(async () => undefined);
    kill = vi.fn();
    onData = vi.fn();
    onExit = vi.fn();
    dispose = vi.fn();
    connected = false;

    constructor() {
      state.instances.push(this);
    }
  }

  class FakeRemoteTransport implements SessionTransport {
    start = vi.fn((options: TransportStartOptions) => state.startImpl(options));
    write = vi.fn();
    resize = vi.fn();
    stop = vi.fn(async () => undefined);
    kill = vi.fn();
    onData = vi.fn();
    onExit = vi.fn();
    dispose = vi.fn();
    connected = false;
    constructor() { state.instances.push(this); }
  }
  class FakeSshTransport extends FakeRemoteTransport { runsAsRoot = () => false; }
  class FakeCoderTransport extends FakeRemoteTransport {}
  return { state, FakeLocalTransport, FakeSshTransport, FakeCoderTransport };
});

const safeStorageState = vi.hoisted(() => ({
  available: true,
  decryptFails: false,
}));

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => safeStorageState.available,
    encryptString: (value: string) => Buffer.from(`encrypted:${value}`, 'utf8'),
    decryptString: (value: Buffer) => {
      if (safeStorageState.decryptFails) throw new Error('decrypt failed');
      return value.toString('utf8').replace(/^encrypted:/, '');
    },
  },
}));

vi.mock('../transport/local-transport', () => ({
  LocalTransport: transportHarness.FakeLocalTransport,
}));

vi.mock('../transport/ssh-transport', () => ({
  SSHTransport: transportHarness.FakeSshTransport,
}));

vi.mock('../transport/coder-transport', () => ({
  CoderTransport: transportHarness.FakeCoderTransport,
}));

const dbState = vi.hoisted(() => ({
  config: {} as Record<string, string>,
  defaultEnvVars: {} as Record<string, string>,
  defaultCliFlagsPerTool: {} as Record<string, string[]>,
  launchSnapshots: {} as Record<string, { id: string; version: 1; encryptedIntent: string; createdAt: string; updatedAt: string }>,
  saveCount: 0,
}));

vi.mock('../db/database', () => ({
  getDb: () => dbState,
  saveDb: () => { dbState.saveCount += 1; },
}));

const envState = vi.hoisted(() => ({ type: '' }));
vi.mock('../db/environment-repo', () => ({
  getEnvironment: () => envState.type ? { id: 'env', type: envState.type, config: '{}', env_vars: '{}' } : undefined,
  listEnvironments: () => [],
}));

const profileState = vi.hoisted(() => ({
  profiles: [] as Array<{ id: string; name: string; env_vars: string; cli_flags: string; cli_flags_per_tool: string; is_default?: boolean }>,
}));

vi.mock('../db/profile-repo', () => ({
  getProfile: (id: string) => profileState.profiles.find(p => p.id === id),
  listProfiles: () => profileState.profiles,
}));

vi.mock('../vault/vault-resolver', () => ({
  isVaultRef: (value: string) => typeof value === 'string' && value.startsWith('vault://'),
  resolveRef: vi.fn(),
  resolveAll: vi.fn(async (env: Record<string, string>) => env),
}));

vi.mock('../claude/transcripts', () => ({
  transcriptExists: () => false,
}));

vi.mock('../codex/transcripts', () => ({
  codexTranscriptExists: () => false,
}));

vi.mock('../codex/session-watcher', () => ({
  detectNewCodexSession: vi.fn(() => ({ cancel: vi.fn(), finalCheck: vi.fn(), promise: new Promise<string | null>(() => undefined) })),
  releaseCodexSessionClaim: vi.fn(),
  claimCodexSessionId: vi.fn(() => true),
}));

vi.mock('../copilot/transcripts', () => ({
  copilotTranscriptExists: () => false,
}));

vi.mock('../copilot/session-watcher', () => ({
  detectNewCopilotSession: vi.fn(),
  releaseCopilotSessionClaim: vi.fn(),
}));

vi.mock('../grok/transcripts', () => ({
  getGrokHome: (env: Record<string, string>) => env.GROK_HOME ?? '/home/.grok',
  grokTranscriptExists: vi.fn(() => false),
}));

vi.mock('../antigravity/transcripts', () => ({
  antigravityTranscriptExists: vi.fn(() => false),
}));

vi.mock('../antigravity/session-watcher', () => ({
  detectNewAntigravitySession: vi.fn(() => ({ cancel: vi.fn(), finalCheck: vi.fn(), promise: new Promise<string | null>(() => undefined) })),
  releaseAntigravitySessionClaim: vi.fn(),
}));

vi.mock('../opencode/transcripts', () => ({
  opencodeTranscriptExists: vi.fn(async () => false),
}));

vi.mock('../opencode/session-watcher', () => ({
  detectNewOpencodeSession: vi.fn(),
  releaseOpencodeSessionClaim: vi.fn(),
}));

vi.mock('../usage/usage-service', () => ({
  usageService: {
    trackSession: vi.fn(),
    untrackSession: vi.fn(),
  },
}));
vi.mock('../usage/remote-usage-service', () => ({ remoteUsageService: { start: vi.fn(), stop: vi.fn(), dispose: vi.fn() } }));
vi.mock('../grok/remote-usage', () => ({
  grokRemoteUsageKey: (environmentId: string, workspace: string, nativeSessionId: string) =>
    `remote:${JSON.stringify([environmentId, workspace, 'grok', nativeSessionId])}`,
  grokRemoteUsageService: { start: vi.fn(), stop: vi.fn(), dispose: vi.fn() },
}));
vi.mock('../cli/windows-path', () => ({ refreshWindowsPath: vi.fn(async () => {}) }));
vi.mock('../usage/remote-probe-channels', () => ({
  remoteProbeChannels: {
    dispose: vi.fn(),
    acquire: vi.fn(() => ({
      call: vi.fn(async () => ({
        op: 'git-diff',
        status: 'ready',
        isRepo: false,
        branch: null,
        headCommit: null,
        commitsSinceLaunch: 0,
        totalAdditions: 0,
        totalDeletions: 0,
        files: [],
        truncated: false,
      })),
      release: vi.fn(),
    })),
  },
}));
vi.mock('../git/session-diff', () => ({ captureLocalHeadCommit: vi.fn(async () => null) }));
const claudeCli = vi.hoisted(() => ({ run: vi.fn<(args: string[]) => Promise<{ code: number | null; output: string }>>() }));
vi.mock('./keep-running', async importActual => ({ ...await importActual<typeof import('./keep-running')>(), localClaude: () => claudeCli.run }));
vi.mock('../ssh/resolve-ssh-config', () => ({ resolveSshConfig: vi.fn(async () => ({ host: 'test', port: 22, username: 'user' })) }));

import { SessionManager, findVaultRefInSession } from './session-manager';
import { claimCodexSessionId, detectNewCodexSession, releaseCodexSessionClaim } from '../codex/session-watcher';
import { detectNewCopilotSession } from '../copilot/session-watcher';
import { detectNewOpencodeSession } from '../opencode/session-watcher';
import { grokTranscriptExists } from '../grok/transcripts';
import { antigravityTranscriptExists } from '../antigravity/transcripts';
import { detectNewAntigravitySession, releaseAntigravitySessionClaim } from '../antigravity/session-watcher';
import { opencodeTranscriptExists } from '../opencode/transcripts';
import { usageService } from '../usage/usage-service';
import { remoteUsageService } from '../usage/remote-usage-service';
import { grokRemoteUsageService } from '../grok/remote-usage';
import { buildSessionRestartOptions } from '../../renderer/utils/session-restart';
import { statusDetector } from '../status/status-detector';
import { PROGRAM_STATUS_REPLY } from '../status/program-status';
import { NotificationService } from '../notifications/notification-service';
import { DEFAULT_NOTIFICATION_PREFS } from '../../shared/types';
import { resolveAll } from '../vault/vault-resolver';
import { resolveSshConfig } from '../ssh/resolve-ssh-config';
import { refreshWindowsPath } from '../cli/windows-path';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function callbacks() {
  return {
    onData: vi.fn(),
    onStateChange: vi.fn(),
    onExit: vi.fn((_sessionId: string, _exitInfo: TransportExitInfo) => undefined),
    onUpdate: vi.fn(),
  };
}

describe('SessionManager', () => {
  let manager: SessionManager;

  beforeEach(() => {
    envState.type = '';
    vi.mocked(remoteUsageService.start).mockClear();
    vi.mocked(remoteUsageService.stop).mockClear();
    vi.mocked(grokRemoteUsageService.start).mockReset();
    vi.mocked(grokRemoteUsageService.stop).mockReset();
    vi.mocked(opencodeTranscriptExists).mockClear();
    vi.mocked(detectNewOpencodeSession).mockClear();
    vi.mocked(detectNewCodexSession).mockClear();
    vi.mocked(claimCodexSessionId).mockClear();
    vi.mocked(releaseCodexSessionClaim).mockClear();
    vi.mocked(detectNewCopilotSession).mockClear();
    vi.mocked(usageService.trackSession).mockClear();
    vi.mocked(usageService.untrackSession).mockClear();
    vi.mocked(resolveAll).mockReset().mockImplementation(async env => env);
    vi.mocked(resolveSshConfig).mockReset().mockResolvedValue({ host: 'test', port: 22, username: 'user' });
    transportHarness.state.instances.length = 0;
    transportHarness.state.startImpl.mockReset();
    transportHarness.state.startImpl.mockResolvedValue(undefined);
    dbState.config = {};
    dbState.defaultEnvVars = {};
    dbState.defaultCliFlagsPerTool = {};
    dbState.launchSnapshots = {};
    dbState.saveCount = 0;
    safeStorageState.available = true;
    safeStorageState.decryptFails = false;
    profileState.profiles = [];
    manager = new SessionManager();
  });

  afterEach(() => {
    manager.dispose();
  });

  describe('Antigravity CLI', () => {
    const SAVED = '11111111-2222-4333-8444-555555555555';
    const FIRST = '22222222-2222-4333-8444-555555555555';
    const OTHER = '33333333-2222-4333-8444-555555555555';
    const report = (id: string, state: string) => statusDetector.feedData(id, `\x1b]7501;state=${state}:app=antigravity\x1b\\`);
    const startOptions = () => transportHarness.state.startImpl.mock.lastCall?.[0] as TransportStartOptions;
    const status = (id: string) => [statusDetector.getState(id), statusDetector.getWaitingReason(id)];

    async function launch(cb = callbacks()) {
      const session = await manager.createSession({ workingDir: '/work', cliTool: 'antigravity' }, cb);
      statusDetector.setHookCapable(session.id, true);
      const send = (type: 'turn_start' | 'turn_complete', extra: Record<string, unknown> = {}) => manager.handleHookEvent({
        tetherSessionId: session.id, source: 'antigravity', type, payload: { session_id: FIRST, ...extra },
      });
      return { session, send, cb };
    }

    it('resumes a saved conversation, or starts fresh without claiming an id', async () => {
      vi.mocked(antigravityTranscriptExists).mockReturnValueOnce(true);
      const resumed = await manager.createSession({ workingDir: '/work', cliTool: 'antigravity', resumeToolSessionId: SAVED }, callbacks());
      expect(startOptions()).toMatchObject({ binaryName: 'agy', resumeToolSessionId: SAVED });
      expect(resumed).toMatchObject({ toolSessionId: SAVED, resumed: true });

      const gone = await manager.createSession({ workingDir: '/work', cliTool: 'antigravity', resumeToolSessionId: SAVED }, callbacks());
      expect(startOptions().resumeToolSessionId).toBeUndefined();
      expect(gone).toMatchObject({ toolSessionId: null, resumeOutcome: 'fresh' });
    });

    it('watches the history folder for the id when hooks are off', async () => {
      const detected = deferred<string | null>();
      const handle = { cancel: vi.fn(), finalCheck: vi.fn(), promise: detected.promise };
      vi.mocked(detectNewAntigravitySession).mockReturnValueOnce(handle);
      const cb = callbacks();
      const session = await manager.createSession({ workingDir: '/work', cliTool: 'antigravity' }, cb);
      detected.resolve(FIRST);
      await vi.waitFor(() => expect(session.toolSessionId).toBe(FIRST));
      expect(cb.onUpdate).toHaveBeenLastCalledWith(session.id, expect.objectContaining({ toolSessionId: FIRST }));
      manager.removeSession(session.id);
      expect(releaseAntigravitySessionClaim).toHaveBeenCalledWith(FIRST);
    });

    it('learns its id from the first turn and follows /clear to the next one', async () => {
      const { session, send, cb } = await launch();
      send('turn_start');
      expect(session.toolSessionId).toBe(FIRST);
      expect(cb.onUpdate).toHaveBeenLastCalledWith(session.id, expect.objectContaining({ toolSessionId: FIRST }));
      // A nested `agy -p` during the turn is not this pane's conversation.
      send('turn_start', { session_id: OTHER });
      send('turn_complete', { session_id: OTHER, fully_idle: true });
      expect(session.toolSessionId).toBe(FIRST);
      expect(status(session.id)).toEqual(['running', undefined]);
      send('turn_complete', { fully_idle: true });
      send('turn_start', { session_id: OTHER });
      expect(session.toolSessionId).toBe(OTHER);
    });

    it('keeps running until subagents and background commands are done', async () => {
      const { session, send } = await launch();
      send('turn_start');
      send('turn_start', { agent_id: OTHER });
      send('turn_complete', { fully_idle: false });
      send('turn_complete', { agent_id: OTHER, fully_idle: true });
      expect(status(session.id)).toEqual(['running', undefined]);
      send('turn_start');
      send('turn_complete', { fully_idle: true });
      expect(status(session.id)).toEqual(['waiting', 'done']);
      expect(session.toolSessionId).toBe(FIRST);
    });

    it('follows /clear when the next turn is reported before its hook arrives', async () => {
      const { session, send } = await launch();
      report(session.id, 'working');
      send('turn_start');
      report(session.id, 'blocked:kind=permission');
      // A nested run while the user decides is still not this pane's.
      send('turn_start', { session_id: OTHER });
      expect(session.toolSessionId).toBe(FIRST);
      // Declined: no hook fires, only the report.
      report(session.id, 'idle');
      report(session.id, 'working');
      send('turn_start', { session_id: OTHER });
      expect(session.toolSessionId).toBe(OTHER);
      expect(status(session.id)).toEqual(['running', undefined]);
    });
  });

  describe('Grok Build', () => {
    const SAVED = '11111111-2222-4333-8444-555555555555';
    const CLEARED = '22222222-2222-4333-8444-555555555555';
    const startOptions = () => transportHarness.state.startImpl.mock.lastCall?.[0] as TransportStartOptions;
    const status = (id: string) => [statusDetector.getState(id), statusDetector.getWaitingReason(id)];

    async function launch(cb = callbacks()) {
      const session = await manager.createSession({ workingDir: '/work', cliTool: 'grok' }, cb);
      statusDetector.setHookCapable(session.id, true);
      const nativeId = session.toolSessionId!;
      const send = (type: string, sessionId = nativeId, extra: { pane?: string; agent_type?: string } = {}) => manager.handleHookEvent({
        tetherSessionId: extra.pane ?? session.id, source: 'grok', type: type as 'turn_start',
        payload: { session_id: sessionId, ...(extra.agent_type ? { agent_type: extra.agent_type } : {}) },
      });
      send('session_start');
      return { session, nativeId, send, cb };
    }

    it('pins an id for a fresh conversation and resumes a saved one', async () => {
      const fresh = await manager.createSession({ workingDir: '/work', cliTool: 'grok' }, callbacks());
      expect(startOptions()).toMatchObject({ binaryName: 'grok', toolSessionId: fresh.toolSessionId, resumeToolSessionId: undefined });
      expect(fresh.claudeSessionId).toBeNull();

      vi.mocked(grokTranscriptExists).mockReturnValueOnce(true);
      await manager.createSession({ workingDir: '/work', cliTool: 'grok', resumeToolSessionId: SAVED, env: { GROK_HOME: '/other' } }, callbacks());
      expect(grokTranscriptExists).toHaveBeenLastCalledWith('/work', SAVED, '/other');
      expect(usageService.trackSession).toHaveBeenLastCalledWith(SAVED, '/work', 'grok', undefined, {
        env: expect.objectContaining({ GROK_HOME: '/other' }),
      });
      expect(startOptions()).toMatchObject({ toolSessionId: SAVED, resumeToolSessionId: SAVED });
    });

    it('starts fresh under a new id when the saved conversation is gone', async () => {
      const session = await manager.createSession({ workingDir: '/work', cliTool: 'grok', resumeToolSessionId: SAVED }, callbacks());
      expect(startOptions().resumeToolSessionId).toBeUndefined();
      expect(session.toolSessionId).not.toBe(SAVED);
      expect(session.resumeOutcome).toBe('fresh');
    });

    it.each(['ssh', 'coder'])('passes a saved id to a %s host and pins a fresh one', async type => {
      envState.type = type;
      await manager.createSession({ environmentId: 'env', workingDir: 'ws::/work', cliTool: 'grok', resumeToolSessionId: SAVED }, callbacks());
      expect(startOptions().resumeToolSessionId).toBe(SAVED);
      await manager.createSession({ environmentId: 'env', workingDir: 'ws::/work', cliTool: 'grok' }, callbacks());
      expect(startOptions().toolSessionId).toMatch(/^[0-9a-f-]{36}$/);
      expect(remoteUsageService.start).not.toHaveBeenCalled();
      expect(grokRemoteUsageService.start).toHaveBeenCalled();
    });

    it('collects remote Grok usage from a Coder workspace name and reports reader status', async () => {
      envState.type = 'coder';
      vi.mocked(grokRemoteUsageService.start).mockImplementation(opts => { opts.onStatus('collecting'); });
      const cb = callbacks();
      const session = await manager.createSession({ environmentId: 'env', workingDir: 'my-workspace', cliTool: 'grok' }, cb);
      expect(grokRemoteUsageService.start).toHaveBeenCalledWith(expect.objectContaining({
        sessionId: session.id, workspace: 'my-workspace', workingDir: '.',
      }));
      expect(session.toInfo()).toMatchObject({ remoteUsageStatus: 'collecting' });

      vi.mocked(grokRemoteUsageService.start).mockImplementation(opts => {
        opts.onStatus('collecting');
        opts.onStatus('collecting');
      });
      const rooted = await manager.createSession({ environmentId: 'env', workingDir: 'ws::', cliTool: 'grok' }, callbacks());
      expect(grokRemoteUsageService.start).toHaveBeenLastCalledWith(expect.objectContaining({
        sessionId: rooted.id, workspace: 'ws', workingDir: '.',
      }));
    });

    it('restarts remote Grok usage after /clear moves the pane to another conversation', async () => {
      envState.type = 'ssh';
      const cb = callbacks();
      const session = await manager.createSession({ environmentId: 'env', workingDir: '/work', cliTool: 'grok' }, cb);
      statusDetector.setHookCapable(session.id, true);
      manager.handleHookEvent({
        tetherSessionId: session.id, source: 'grok', type: 'session_start',
        payload: { session_id: session.toolSessionId },
      });
      manager.handleHookEvent({
        tetherSessionId: session.id, source: 'grok', type: 'session_start',
        payload: { session_id: CLEARED },
      });
      expect(session.toolSessionId).toBe(CLEARED);
      expect(grokRemoteUsageService.start).toHaveBeenCalledTimes(2);
      expect(grokRemoteUsageService.start).toHaveBeenLastCalledWith(expect.objectContaining({ nativeSessionId: CLEARED }));
    });

    it('follows a turn through permission, completion and interruption', async () => {
      const { session, send } = await launch();
      expect(status(session.id)).toEqual(['waiting', 'idle']);
      send('turn_start');
      expect(status(session.id)).toEqual(['running', undefined]);
      send('permission_prompt');
      expect(status(session.id)).toEqual(['waiting', 'permission']);
      send('tool_complete');
      expect(status(session.id)).toEqual(['running', undefined]);
      send('turn_complete');
      expect(status(session.id)).toEqual(['waiting', 'done']);
      send('turn_start');
      send('turn_interrupted');
      expect(status(session.id)).toEqual(['waiting', 'idle']);
    });

    it('follows /clear to the new conversation, and ignores the old one after that', async () => {
      const { session, nativeId, send, cb } = await launch();
      send('session_start', CLEARED);
      expect(session.toolSessionId).toBe(CLEARED);
      expect(cb.onUpdate).toHaveBeenLastCalledWith(session.id, expect.objectContaining({ toolSessionId: CLEARED }));
      send('turn_start', CLEARED);
      send('turn_complete', nativeId);
      expect(status(session.id)).toEqual(['running', undefined]);
    });

    it.each(['turn_start', 'permission_prompt'])('ignores a nested grok started during the pane’s own turn (%s)', async before => {
      const { session, nativeId, send } = await launch();
      send('turn_start');
      send(before);
      const during = status(session.id);
      for (const type of ['session_start', 'turn_start', 'turn_complete']) send(type, CLEARED);
      expect(session.toolSessionId).toBe(nativeId);
      expect(status(session.id)).toEqual(during);
    });

    it('matches events by conversation when a shared process carries another pane’s env', async () => {
      const a = await launch();
      const b = await launch();
      b.send('turn_start', b.nativeId, { pane: a.session.id });
      expect(status(b.session.id)).toEqual(['running', undefined]);
      expect(status(a.session.id)).toEqual(['waiting', 'idle']);
      expect(a.session.toolSessionId).toBe(a.nativeId);
    });

    it('lets a subagent ask for permission but not end or move the turn', async () => {
      const { session, nativeId, send } = await launch();
      const child = (type: string) => send(type, CLEARED, { agent_type: 'explore' });
      child('turn_start');
      expect(status(session.id)).toEqual(['waiting', 'idle']);
      send('turn_start');
      child('turn_complete');
      expect(status(session.id)).toEqual(['running', undefined]);
      child('permission_prompt');
      expect(status(session.id)).toEqual(['waiting', 'permission']);
      child('tool_complete');
      expect(status(session.id)).toEqual(['running', undefined]);
      expect(session.toolSessionId).toBe(nativeId);
    });
  });

  describe('session creation cancellation', () => {
    function expectNoCreationEffects(created: ReturnType<typeof vi.fn>) {
      expect(manager.listSessions()).toEqual([]);
      expect(created).not.toHaveBeenCalled();
      expect(dbState.launchSnapshots).toEqual({});
      expect(dbState.saveCount).toBe(0);
      expect(remoteUsageService.start).not.toHaveBeenCalled();
      expect(usageService.trackSession).not.toHaveBeenCalled();
      expect(detectNewCodexSession).not.toHaveBeenCalled();
      expect(detectNewCopilotSession).not.toHaveBeenCalled();
      expect(detectNewOpencodeSession).not.toHaveBeenCalled();
    }

    function cancel(action: 'dispose' | 'remove' | 'forceKill') {
      if (action === 'dispose') manager.dispose();
      else if (action === 'remove') manager.removeSession(manager.listSessions()[0].id);
      else manager.forceKill(manager.listSessions()[0].id);
    }

    it('rejects new creation after disposal without allocating a transport', async () => {
      const created = vi.fn();
      manager.addLifecycleObserver({ onCreated: created });
      manager.dispose();
      await expect(manager.createSession({ workingDir: '/work', cliTool: 'custom' }, callbacks())).rejects.toThrow('Session manager is disposed');
      expect(transportHarness.state.instances).toEqual([]);
      expect(resolveAll).not.toHaveBeenCalled();
      expectNoCreationEffects(created);
    });

    it.each([['local', 1], ['coder', 1], ['ssh', 0]] as const)('updates PATH before a %s launch (%i lookups)', async (type, lookups) => {
      envState.type = type;
      const gate = deferred<void>();
      vi.mocked(refreshWindowsPath).mockClear().mockReturnValueOnce(gate.promise);
      const creation = manager.createSession({ environmentId: 'env', workingDir: '/work', cliTool: 'custom' }, callbacks());
      if (lookups > 0) {
        await vi.waitFor(() => expect(refreshWindowsPath).toHaveBeenCalledOnce());
        expect(transportHarness.state.instances).toEqual([]);
      }
      gate.resolve();
      await creation;
      expect(refreshWindowsPath).toHaveBeenCalledTimes(lookups);
      expect(transportHarness.state.instances[0].start).toHaveBeenCalledOnce();
      vi.mocked(refreshWindowsPath).mockReset().mockResolvedValue(undefined);
    });

    it('does not launch a session removed while PATH is being read', async () => {
      const gate = deferred<void>();
      vi.mocked(refreshWindowsPath).mockClear().mockReturnValueOnce(gate.promise);
      const created = vi.fn();
      manager.addLifecycleObserver({ onCreated: created });
      const creation = manager.createSession({ workingDir: '/work', cliTool: 'custom' }, callbacks());
      await vi.waitFor(() => expect(refreshWindowsPath).toHaveBeenCalledOnce());
      cancel('remove');
      gate.resolve();
      await expect(creation).rejects.toThrow('Session creation was canceled');
      expect(transportHarness.state.instances[0].start).not.toHaveBeenCalled();
      expectNoCreationEffects(created);
    });

    it.each(['dispose', 'remove', 'forceKill'] as const)('cleans a late-acquired transport once after %s during transport acquisition', async action => {
      envState.type = 'ssh';
      const gate = deferred<Awaited<ReturnType<typeof resolveSshConfig>>>();
      vi.mocked(resolveSshConfig).mockReturnValueOnce(gate.promise);
      const created = vi.fn();
      manager.addLifecycleObserver({ onCreated: created });
      const creation = manager.createSession({ environmentId: 'env', workingDir: '/work', cliTool: 'custom' }, callbacks());
      await vi.waitFor(() => expect(resolveSshConfig).toHaveBeenCalledOnce());
      cancel(action);
      gate.resolve({ host: 'test', port: 22, username: 'user' });
      await expect(creation).rejects.toThrow('Session creation was canceled');
      const transport = transportHarness.state.instances[0];
      expect(transport.start).not.toHaveBeenCalled();
      expect(transport.dispose).toHaveBeenCalledOnce();
      expect(resolveAll).not.toHaveBeenCalled();
      expectNoCreationEffects(created);
    });

    it.each(['local', 'ssh', 'coder'] as const)('does not start an already-disposed %s transport when Vault resolution finishes', async environment => {
      envState.type = environment === 'local' ? '' : environment;
      const gate = deferred<Record<string, string>>();
      vi.mocked(resolveAll).mockReturnValueOnce(gate.promise);
      const created = vi.fn();
      manager.addLifecycleObserver({ onCreated: created });
      const cb = callbacks();
      const creation = manager.createSession({ environmentId: environment === 'local' ? undefined : 'env',
        workingDir: '/work', cliTool: 'custom', env: { TOKEN: 'vault://secret/key#value' } }, cb);
      await vi.waitFor(() => expect(resolveAll).toHaveBeenCalledOnce());
      const transport = transportHarness.state.instances[0];
      manager.dispose();
      gate.resolve({ TOKEN: 'resolved-secret' });
      await expect(creation).rejects.toThrow('Session creation was canceled');
      expect(transport.start).not.toHaveBeenCalled();
      expect(transport.dispose).toHaveBeenCalledOnce();
      transport.onData.mock.calls[0][0]('late bytes');
      transport.onExit.mock.calls[0][0]({ exitCode: 1 });
      expect(cb.onData).not.toHaveBeenCalled();
      expect(cb.onExit).not.toHaveBeenCalled();
      expectNoCreationEffects(created);
    });

    it.each([
      ['local', 'dispose'], ['ssh', 'dispose'], ['coder', 'dispose'],
      ['local', 'remove'], ['local', 'forceKill'],
    ] as const)('cleans resources allocated by a pending %s start after %s', async (environment, action) => {
      envState.type = environment === 'local' ? '' : environment;
      const gate = deferred<void>();
      const resources = new Set<string>();
      const cleaned = new Set<string>();
      transportHarness.state.startImpl.mockImplementationOnce(async () => {
        resources.add('connecting');
        await gate.promise;
        resources.add('started-after-cancellation');
      });
      const created = vi.fn();
      manager.addLifecycleObserver({ onCreated: created });
      const creation = manager.createSession({ environmentId: environment === 'local' ? undefined : 'env',
        workingDir: '/work', cliTool: 'custom' }, callbacks());
      await vi.waitFor(() => expect(transportHarness.state.startImpl).toHaveBeenCalledOnce());
      const transport = transportHarness.state.instances[0];
      transport.dispose.mockImplementation(() => {
        expect(resources.size).toBeGreaterThan(0);
        resources.forEach(resource => cleaned.add(resource));
        resources.clear();
      });
      cancel(action);
      expect(resources.size).toBe(0);
      gate.resolve(undefined);
      await expect(creation).rejects.toThrow('Session creation was canceled');
      expect(resources.size).toBe(0);
      expect(cleaned).toEqual(new Set(['connecting', 'started-after-cancellation']));
      expect(transport.dispose).toHaveBeenCalledTimes(2);
      expectNoCreationEffects(created);
    });

    it.each(['claude', 'codex', 'copilot', 'opencode', 'custom'] satisfies CliToolId[])('does not publish late %s startup success or register metadata watchers', async cliTool => {
      const gate = deferred<void>();
      transportHarness.state.startImpl.mockReturnValueOnce(gate.promise);
      const created = vi.fn();
      manager.addLifecycleObserver({ onCreated: created });
      const creation = manager.createSession({ workingDir: '/work', cliTool }, callbacks());
      await vi.waitFor(() => expect(transportHarness.state.startImpl).toHaveBeenCalledOnce());
      manager.dispose();
      gate.resolve(undefined);
      await expect(creation).rejects.toThrow('Session creation was canceled');
      expectNoCreationEffects(created);
    });

    it('preserves cancellation when late startup fails and transport cleanup throws', async () => {
      const gate = deferred<void>();
      transportHarness.state.startImpl.mockReturnValueOnce(gate.promise);
      const created = vi.fn();
      manager.addLifecycleObserver({ onCreated: created });
      const creation = manager.createSession({ workingDir: '/work', cliTool: 'custom' }, callbacks());
      await vi.waitFor(() => expect(transportHarness.state.startImpl).toHaveBeenCalledOnce());
      const transport = transportHarness.state.instances[0];
      transport.dispose.mockImplementation(() => { throw new Error('cleanup failed'); });
      manager.dispose();
      gate.reject(new Error('late start failure'));
      await expect(creation).rejects.toThrow('Session creation was canceled');
      expect(transport.dispose).toHaveBeenCalledTimes(2);
      expectNoCreationEffects(created);
    });

    it('cancels local OpenCode history setup before transport startup', async () => {
      const gate = deferred<boolean>();
      vi.mocked(opencodeTranscriptExists).mockReturnValueOnce(gate.promise);
      const created = vi.fn();
      manager.addLifecycleObserver({ onCreated: created });
      const creation = manager.createSession({ workingDir: '/work', cliTool: 'opencode', resumeToolSessionId: 'ses_saved' }, callbacks());
      await vi.waitFor(() => expect(opencodeTranscriptExists).toHaveBeenCalledOnce());
      manager.dispose();
      gate.resolve(true);
      await expect(creation).rejects.toThrow('Session creation was canceled');
      expect(transportHarness.state.instances[0].start).not.toHaveBeenCalled();
      expect(transportHarness.state.instances[0].dispose).toHaveBeenCalledOnce();
      expectNoCreationEffects(created);
    });

    it('cleans an established transport once across repeated shutdown', async () => {
      const session = await manager.createSession({ workingDir: '/work', cliTool: 'claude' }, callbacks());
      const transport = transportHarness.state.instances[0];
      manager.dispose();
      manager.dispose();
      expect(transport.dispose).toHaveBeenCalledOnce();
      expect(session.transport).toBeNull();
      expect(manager.listSessions()).toEqual([]);
    });
  });

  it.each([
    ['codex', detectNewCodexSession],
    ['copilot', detectNewCopilotSession],
    ['opencode', detectNewOpencodeSession],
  ] as const)('keeps the %s PTY running after its metadata watcher rejects', async (cliTool, detect) => {
    let reject!: (error: Error) => void;
    const promise = new Promise<string | null>((_resolve, fail) => { reject = fail; });
    vi.mocked(detect).mockReturnValueOnce({ cancel: vi.fn(), finalCheck: vi.fn(), promise });
    const cb = callbacks();
    const session = await manager.createSession({ workingDir: 'C:/projects/tether', cliTool }, cb);
    reject(new Error('metadata unavailable'));
    await promise.catch(() => {});
    await Promise.resolve();
    expect(session.sessionDetect).toBeNull();
    expect(manager.getSession(session.id)).toBe(session);
    expect(transportHarness.state.instances[0].dispose).not.toHaveBeenCalled();
    expect(cb.onData).not.toHaveBeenCalled();
  });

  describe('Codex session id capture', () => {
    const THREAD = '01a267e6-ff81-7fd3-9321-e133cd8dee77';
    const OTHER = '01a267f0-e76c-71c2-aeb9-23953bd5af6d';

    function stubWatcher() {
      let settle!: (id: string | null) => void;
      const promise = new Promise<string | null>(resolve => { settle = resolve; });
      const handle = { cancel: vi.fn(() => settle(null)), finalCheck: vi.fn(), promise };
      vi.mocked(detectNewCodexSession).mockReturnValueOnce(handle);
      return { handle, settle: (id: string | null) => settle(id) };
    }

    const createCodex = (cb = callbacks()) => manager.createSession({ workingDir: 'C:/projects/tether', cliTool: 'codex' }, cb);
    const codexHook = (sessionId: string, type: string, payload: Record<string, unknown>) =>
      manager.handleHookEvent({ tetherSessionId: sessionId, source: 'codex', type: type as 'session_start', payload });

    it('ends the watcher with one last look when the CLI exits', async () => {
      const watcher = stubWatcher();
      await createCodex();
      transportHarness.state.instances[0].onExit.mock.calls[0][0]({ exitCode: 0 });
      expect(watcher.handle.finalCheck).toHaveBeenCalledOnce();
    });

    it('attaches the id the watcher finds and tracks its usage', async () => {
      const watcher = stubWatcher();
      const cb = callbacks();
      const session = await createCodex(cb);
      watcher.settle(THREAD);
      await vi.waitFor(() => expect(session.toolSessionId).toBe(THREAD));
      expect(usageService.trackSession).toHaveBeenCalledWith(THREAD, session.workingDir, 'codex', undefined);
      expect(cb.onUpdate).toHaveBeenCalledWith(session.id, expect.objectContaining({ id: session.id }));
      expect(session.sessionDetect).toBeNull();
    });

    it('takes the thread id from the pane\'s own hook while the watcher is still waiting', async () => {
      const watcher = stubWatcher();
      const session = await createCodex();
      codexHook(session.id, 'session_start', { toolSessionId: THREAD });
      expect(session.toolSessionId).toBe(THREAD);
      expect(claimCodexSessionId).toHaveBeenCalledWith(THREAD);
      expect(watcher.handle.cancel).toHaveBeenCalledOnce();
      expect(usageService.trackSession).toHaveBeenCalledWith(THREAD, session.workingDir, 'codex', undefined);

      // Later events for the same thread are accepted; another thread's are not adopted.
      codexHook(session.id, 'turn_start', { toolSessionId: OTHER, turnId: 'turn-1' });
      expect(session.toolSessionId).toBe(THREAD);
    });

    it.each([
      ['a turn end, which a nested codex exec can send first', 'turn_complete', { toolSessionId: THREAD }],
      ['a spawned agent thread', 'turn_start', { toolSessionId: THREAD, agentId: 'agent-1' }],
      ['an id that is not a UUID', 'session_start', { toolSessionId: '--dangerously-bypass' }],
    ])('does not take the id from %s', async (_label, type, payload) => {
      stubWatcher();
      const session = await createCodex();
      codexHook(session.id, type, payload);
      expect(session.toolSessionId).toBeNull();
      expect(claimCodexSessionId).not.toHaveBeenCalled();
    });

    it('leaves the id alone when another pane already claimed it', async () => {
      const watcher = stubWatcher();
      vi.mocked(claimCodexSessionId).mockReturnValueOnce(false);
      const session = await createCodex();
      codexHook(session.id, 'session_start', { toolSessionId: THREAD });
      expect(session.toolSessionId).toBeNull();
      expect(watcher.handle.cancel).not.toHaveBeenCalled();
    });

    it('does not adopt from hooks once the watcher has ended', async () => {
      const watcher = stubWatcher();
      const session = await createCodex();
      watcher.settle(null);
      await vi.waitFor(() => expect(session.sessionDetect).toBeNull());
      codexHook(session.id, 'session_start', { toolSessionId: THREAD });
      expect(session.toolSessionId).toBeNull();
    });

    it('releases a watcher capture that lost the race to a hook', async () => {
      const watcher = stubWatcher();
      const session = await createCodex();
      watcher.settle(OTHER);
      codexHook(session.id, 'session_start', { toolSessionId: THREAD });
      await vi.waitFor(() => expect(releaseCodexSessionClaim).toHaveBeenCalledWith(OTHER));
      expect(session.toolSessionId).toBe(THREAD);
    });
  });

  it('captures only selected Codex launch metadata after inherited flags are disabled', async () => {
    dbState.defaultCliFlagsPerTool.codex = ['--model=old-model', '--profile=work'];
    const cliArgs = ['--model', 'new-model', '-c model_reasoning_effort=xhigh', '-c private_value=SECRET'];
    const session = await manager.createSession({
      workingDir: 'C:/projects/tether', cliTool: 'codex', cliArgs,
      disabledInheritedFlags: ['--model=old-model'],
    }, callbacks());
    expect(session.toInfo().codexLaunch).toEqual({ model: 'new-model', profile: 'work', reasoningEffort: 'xhigh' });
    expect(JSON.stringify(session.toInfo())).not.toContain('SECRET');
    expect(cliArgs).toEqual(['--model', 'new-model', '-c model_reasoning_effort=xhigh', '-c private_value=SECRET']);
  });

  it('uses the resolved local launch environment for OpenCode identity and usage discovery', async () => {
    vi.mocked(detectNewOpencodeSession).mockReturnValueOnce({ cancel: vi.fn(), finalCheck: vi.fn(), promise: Promise.resolve('ses_native') });
    const env = { OPENCODE_DB: 'custom.db' };
    const session = await manager.createSession({ workingDir: 'C:/projects/tether', cliTool: 'opencode', env }, callbacks());
    await Promise.resolve();
    expect(detectNewOpencodeSession).toHaveBeenCalledWith(expect.objectContaining({ workingDir: session.workingDir, env: expect.objectContaining(env) }));
    expect(usageService.trackSession).toHaveBeenCalledWith('ses_native', session.workingDir, 'opencode', undefined, { env: expect.objectContaining(env) });
  });

  it('validates and tracks a resumed local OpenCode ID in the same launch source', async () => {
    vi.mocked(opencodeTranscriptExists).mockResolvedValueOnce(true);
    const env = { OPENCODE_DB: 'custom.db' };
    const session = await manager.createSession({ workingDir: 'C:/projects/tether', cliTool: 'opencode', env, resumeToolSessionId: 'ses_saved' }, callbacks());
    expect(opencodeTranscriptExists).toHaveBeenCalledWith(session.workingDir, 'ses_saved', expect.objectContaining(env));
    expect(usageService.trackSession).toHaveBeenCalledWith('ses_saved', session.workingDir, 'opencode', undefined, { env: expect.objectContaining(env) });
  });

  it('stores launch overrides only in an opaque encrypted snapshot id', async () => {
    const session = await manager.createSession({
      workingDir: 'C:/projects/tether',
      cliTool: 'codex',
      env: { ARBITRARY_SECRET: 'plain-secret' },
      cliArgs: ['-c private_value=SECRET'],
      disabledInheritedFlags: ['--profile=old'],
    }, callbacks());
    const info = session.toInfo();
    expect(info.launchSnapshotId).toBeTruthy();
    expect(JSON.stringify(info)).not.toContain('plain-secret');
    expect(JSON.stringify(info)).not.toContain('private_value');
    expect(JSON.stringify(dbState.launchSnapshots)).not.toContain('plain-secret');
    expect(JSON.stringify(dbState.launchSnapshots)).not.toContain('private_value');
    expect(dbState.saveCount).toBe(1);
  });

  it('restores encrypted launch overrides while preserving caller metadata and native resume id', async () => {
    const original = await manager.createSession({
      workingDir: 'C:/projects/original',
      label: 'Original',
      cliTool: 'codex',
      env: { FEATURE_TOKEN: 'secret-token' },
      cliArgs: ['--model', 'gpt-5'],
      disabledInheritedFlags: ['--model=gpt-4'],
    }, callbacks());
    const restored = await manager.createSession({
      workingDir: 'C:/projects/new',
      label: 'Restored',
      cliTool: 'codex',
      launchSnapshotId: original.toInfo().launchSnapshotId,
      resumeToolSessionId: 'native-id',
    }, callbacks());
    const start = transportHarness.state.instances[1].start.mock.calls[0][0];
    expect(restored.toInfo()).toMatchObject({
      workingDir: 'C:/projects/new',
      label: 'Restored',
      launchSnapshotId: original.toInfo().launchSnapshotId,
    });
    expect(start.env.FEATURE_TOKEN).toBe('secret-token');
    expect(start.cliArgs).toEqual(['--model', 'gpt-5']);
    expect(start.resumeToolSessionId).toBeUndefined();
  });

  it('creates a new snapshot when callers override a saved launch intent', async () => {
    const original = await manager.createSession({
      workingDir: 'C:/projects/original',
      env: { TOKEN: 'old' },
      cliArgs: ['--model', 'old'],
    }, callbacks());
    const sourceId = original.toInfo().launchSnapshotId;
    const duplicate = await manager.createSession({
      workingDir: 'C:/projects/duplicate',
      launchSnapshotId: sourceId,
      env: { TOKEN: 'new' },
      cliArgs: ['--model', 'new'],
    }, callbacks());
    const start = transportHarness.state.instances[1].start.mock.calls[0][0];
    expect(duplicate.toInfo().launchSnapshotId).toBeTruthy();
    expect(duplicate.toInfo().launchSnapshotId).not.toBe(sourceId);
    expect(start.env.TOKEN).toBe('new');
    expect(start.cliArgs).toEqual(['--model', 'new']);
    expect(Object.keys(dbState.launchSnapshots)).toHaveLength(2);
  });

  it('drops the snapshot reference when callers explicitly clear all saved launch overrides', async () => {
    const original = await manager.createSession({
      workingDir: 'C:/projects/original',
      env: { TOKEN: 'old' },
      cliArgs: ['--model', 'old'],
      disabledInheritedFlags: ['--profile=old'],
    }, callbacks());
    const cleared = await manager.createSession({
      workingDir: 'C:/projects/cleared',
      launchSnapshotId: original.toInfo().launchSnapshotId,
      env: {},
      cliArgs: [],
      disabledInheritedFlags: [],
    }, callbacks());
    const start = transportHarness.state.instances[1].start.mock.calls[0][0];
    expect(cleared.toInfo().launchSnapshotId).toBeUndefined();
    expect(start.env.TOKEN).toBeUndefined();
    expect(start.cliArgs).toBeUndefined();
    expect(Object.keys(dbState.launchSnapshots)).toHaveLength(1);
  });

  it('fails before transport start when saved launch settings cannot be read', async () => {
    const original = await manager.createSession({
      workingDir: 'C:/projects/original',
      env: { TOKEN: 'secret' },
    }, callbacks());
    safeStorageState.available = false;
    await expect(manager.createSession({
      workingDir: 'C:/projects/restored',
      launchSnapshotId: original.toInfo().launchSnapshotId,
    }, callbacks())).rejects.toThrow(/could not be decrypted/);
    expect(transportHarness.state.instances).toHaveLength(1);
  });

  it('fails before transport start when a saved launch profile was deleted', async () => {
    profileState.profiles = [{ id: 'profile-1', name: 'Work', env_vars: '{}', cli_flags: '[]', cli_flags_per_tool: '{}' }];
    const original = await manager.createSession({
      workingDir: 'C:/projects/original',
      profileId: 'profile-1',
    }, callbacks());
    profileState.profiles = [];
    await expect(manager.createSession({
      workingDir: 'C:/projects/restored',
      launchSnapshotId: original.toInfo().launchSnapshotId,
    }, callbacks())).rejects.toThrow(/profile no longer exists/);
    expect(transportHarness.state.instances).toHaveLength(1);
  });

  it('does not require keychain or persist a snapshot for empty ordinary launches', async () => {
    safeStorageState.available = false;
    const session = await manager.createSession({
      workingDir: 'C:/projects/plain', env: {}, cliArgs: [], disabledInheritedFlags: [],
    }, callbacks());
    expect(session.toInfo().launchSnapshotId).toBeUndefined();
    expect(dbState.launchSnapshots).toEqual({});
    expect(transportHarness.state.instances[0].start).toHaveBeenCalledOnce();
  });

  it('does not persist a prepared launch snapshot when transport start fails', async () => {
    transportHarness.state.startImpl.mockRejectedValueOnce(new Error('launch failed'));
    await expect(manager.createSession({
      workingDir: 'C:/projects/fail',
      env: { TOKEN: 'secret' },
    }, callbacks())).rejects.toThrow('launch failed');
    expect(dbState.launchSnapshots).toEqual({});
    expect(dbState.saveCount).toBe(0);
  });

  it('does not replay cloneUrl from a saved launch snapshot', async () => {
    const original = await manager.createSession({
      workingDir: 'C:/projects/original',
      env: { TOKEN: 'secret' },
      cloneUrl: 'https://example.test/repo.git',
    }, callbacks());
    const restored = await manager.createSession({
      workingDir: 'C:/projects/restored',
      launchSnapshotId: original.toInfo().launchSnapshotId,
    }, callbacks());
    const start = transportHarness.state.instances[1].start.mock.calls[0][0];
    expect(restored.toInfo().launchSnapshotId).toBe(original.toInfo().launchSnapshotId);
    expect(start.env.TOKEN).toBe('secret');
    expect(start.cloneUrl).toBeUndefined();
  });

  it('Vault preflight sees refs inside rehydrated launch snapshots', async () => {
    const original = await manager.createSession({
      workingDir: 'C:/projects/original',
      env: { API_TOKEN: 'vault://secret/tether#token' },
    }, callbacks());
    await expect(findVaultRefInSession({
      workingDir: 'C:/projects/restored',
      launchSnapshotId: original.toInfo().launchSnapshotId,
    })).resolves.toBe('env var API_TOKEN');
  });

  it('combines restored launch settings with SSH native resume ids', async () => {
    envState.type = 'ssh';
    const original = await manager.createSession({
      environmentId: 'env',
      cliTool: 'codex',
      workingDir: '/work',
      env: { CODEX_HOME: '/custom/codex' },
    }, callbacks());
    const restored = await manager.createSession({
      environmentId: 'env',
      cliTool: 'codex',
      workingDir: '/work',
      launchSnapshotId: original.toInfo().launchSnapshotId,
      resumeToolSessionId: 'remote-native-id',
    }, callbacks());
    const start = transportHarness.state.instances[1].start.mock.calls[0][0];
    expect(start.env.CODEX_HOME).toBe('/custom/codex');
    expect(start.resumeToolSessionId).toBe('remote-native-id');
    expect(start.toolSessionId).toBe('remote-native-id');
    expect(restored.toInfo()).toMatchObject({ toolSessionId: 'remote-native-id', resumeOutcome: 'requested', resumed: undefined });
  });

  it.each([
    ['ssh', 'claude'], ['ssh', 'codex'], ['coder', 'claude'], ['coder', 'codex'],
  ] as const)('collects %s/%s usage with hooks off and leaves terminal bytes unchanged', async (transport, cli) => {
    envState.type = transport;
    const cb = callbacks();
    const session = await manager.createSession({ environmentId: 'env', cliTool: cli,
      workingDir: transport === 'coder' ? 'workspace::/work' : '/work',
      env: { CODEX_HOME: '/custom/codex', CLAUDE_CONFIG_DIR: '/custom/claude' },
    }, cb);
    const start = transportHarness.state.instances[0].start.mock.calls[0][0];
    expect(start.env.TETHER_USAGE_SESSION_ID).toBe(session.id);
    expect(start.toolSessionId !== undefined).toBe(cli === 'claude');
    expect(remoteUsageService.start).toHaveBeenCalledOnce();
    const options = vi.mocked(remoteUsageService.start).mock.calls[0][0];
    expect(options).toMatchObject({ cli, workingDir: '/work', workspace: transport === 'coder' ? 'workspace' : '',
      claudeHome: '/custom/claude', codexHome: '/custom/codex' });
    // The subagent rows reach the same host through the same target.
    expect(session.remoteProbe).toEqual({ environmentId: 'env', workingDir: '/work', workspace: transport === 'coder' ? 'workspace' : '',
      home: undefined, claudeHome: '/custom/claude', codexHome: '/custom/codex' });
    options.onSource('remote:scoped-id', 'actual-native-id');
    expect(session.toInfo().usageSessionId).toBe('remote:scoped-id');
    expect(session.toolSessionId).toBe('actual-native-id');
    const raw = '\x1b[31mraw\r\n\x1b[0m';
    transportHarness.state.instances[0].onData.mock.calls[0][0](raw);
    expect(cb.onData).toHaveBeenLastCalledWith(session.id, raw);
    transportHarness.state.instances[0].onExit.mock.calls[0][0]({ exitCode: 0 });
    expect(remoteUsageService.stop).toHaveBeenCalledWith(session.id);
  });

  it.each([['ssh', false], ['coder', false], ['local', true]] as const)('forwards %s output from before the launch finished: %s', async (type, forwarded) => {
    envState.type = type;
    const cb = callbacks();
    transportHarness.state.startImpl.mockImplementationOnce(async () => {
      transportHarness.state.instances.at(-1)!.onData.mock.calls[0][0]('early');
    });
    await manager.createSession({ environmentId: 'env', cliTool: 'codex', workingDir: '/work' }, cb);
    expect(cb.onData).toHaveBeenCalledTimes(forwarded ? 1 : 0);
  });

  it('does not start collection when a remote CLI launch fails', async () => {
    envState.type = 'ssh';
    transportHarness.state.startImpl.mockRejectedValueOnce(new Error('launch failed'));
    await expect(manager.createSession({ environmentId: 'env', cliTool: 'codex', workingDir: '/work' }, callbacks())).rejects.toThrow('launch failed');
    expect(remoteUsageService.start).not.toHaveBeenCalled();
  });

  it.each(['claude', 'codex'] as const)('keeps a starting SSH %s duplicate alive when the original is removed', async cliTool => {
    envState.type = 'ssh';
    const opts = { environmentId: 'env', cliTool, workingDir: '/work' };
    const original = await manager.createSession(opts, callbacks());
    let connected!: () => void;
    transportHarness.state.startImpl.mockImplementationOnce(() => new Promise<void>(resolve => { connected = resolve; }));
    const cb = callbacks();
    const creation = manager.createSession({ ...opts, label: 'work (copy)' }, cb);
    await vi.waitFor(() => expect(transportHarness.state.instances[1]?.start).toHaveBeenCalled());

    manager.removeSession(original.id);
    expect(transportHarness.state.instances[0].dispose).toHaveBeenCalledOnce();
    expect(transportHarness.state.instances[1].dispose).not.toHaveBeenCalled();
    connected();
    const duplicate = await creation;
    expect(manager.getSession(original.id)).toBeUndefined();
    expect(manager.getSession(duplicate.id)).toBe(duplicate);
    expect(duplicate.transport).not.toBeNull();
    const raw = '\x1b[32mduplicate ready\x1b[0m\r\n';
    transportHarness.state.instances[1].onData.mock.calls[0][0](raw);
    expect(cb.onData).toHaveBeenCalledWith(duplicate.id, raw);
  });

  it.each([
    ['ssh', 'claude'], ['ssh', 'codex'], ['coder', 'claude'], ['coder', 'codex'],
  ] as const)('resumes the exact %s/%s conversation after disconnect, with hooks off', async (transport, cli) => {
    envState.type = transport;
    const workingDir = transport === 'coder' ? 'workspace::/work' : '/work';
    const original = await manager.createSession({ environmentId: 'env', cliTool: cli, workingDir }, callbacks());
    const nativeId = cli === 'claude' ? original.toolSessionId! : '019a0000-0000-7000-8000-000000000001';
    vi.mocked(remoteUsageService.start).mock.calls[0][0].onSource('remote:original', nativeId);
    transportHarness.state.instances[0].onExit.mock.calls[0][0]({ exitCode: 1 });

    // Another conversation in the same directory must not affect recovery.
    await manager.createSession({ environmentId: 'env', cliTool: cli, workingDir }, callbacks());
    const restarted = await manager.createSession(buildSessionRestartOptions(original.toInfo()), callbacks());
    const start = transportHarness.state.instances[2].start.mock.calls[0][0];
    expect(restarted.id).not.toBe(original.id);
    expect(start.resumeToolSessionId).toBe(nativeId);
    expect(start.toolSessionId).toBe(nativeId);
    expect(start.resumeClaudeSessionId).toBe(cli === 'claude' ? nativeId : undefined);
    expect(restarted.toInfo()).toMatchObject({ toolSessionId: nativeId, resumeOutcome: 'requested', resumed: undefined });
    expect(vi.mocked(remoteUsageService.start).mock.calls[2][0].nativeSessionId).toBe(nativeId);
  });

  it.each(['ssh', 'coder'] as const)('restarts and restores the exact known OpenCode conversation on %s without reading local history', async transport => {
    envState.type = transport;
    const workingDir = transport === 'coder' ? 'workspace::/work' : '/work';
    const nativeId = 'ses_known_remote_conversation';
    const original = await manager.createSession({ environmentId: 'env', cliTool: 'opencode', workingDir,
      resumeToolSessionId: nativeId }, callbacks());
    transportHarness.state.instances[0].onExit.mock.calls[0][0]({ exitCode: 1 });

    // A fresh conversation in the same directory must not replace the saved id.
    await manager.createSession({ environmentId: 'env', cliTool: 'opencode', workingDir }, callbacks());
    const restarted = await manager.createSession(buildSessionRestartOptions(original.toInfo()), callbacks());
    const restored = await manager.createSession({ environmentId: 'env', cliTool: 'opencode', workingDir,
      launchSnapshotId: original.toInfo().launchSnapshotId, resumeToolSessionId: nativeId }, callbacks());

    for (const index of [0, 2, 3]) {
      const start = transportHarness.state.instances[index].start.mock.calls[0][0];
      expect(start.toolSessionId).toBe(nativeId);
      expect(start.resumeToolSessionId).toBe(nativeId);
      expect(start.resumeClaudeSessionId).toBeUndefined();
      expect(start.env.TETHER_USAGE_SESSION_ID).toBeUndefined();
    }
    for (const session of [original, restarted, restored]) {
      expect(session.toInfo()).toMatchObject({ toolSessionId: nativeId, resumeOutcome: 'requested', resumed: undefined });
      expect(session.usageSessionId).toBeUndefined();
      expect(session.remoteUsageStatus).toBeUndefined();
    }
    expect(opencodeTranscriptExists).not.toHaveBeenCalled();
    expect(detectNewOpencodeSession).not.toHaveBeenCalled();
    expect(remoteUsageService.start).not.toHaveBeenCalled();
  });

  it.each(['ssh', 'coder'] as const)('keeps a fresh remote OpenCode conversation id unknown on %s', async transport => {
    envState.type = transport;
    const session = await manager.createSession({ environmentId: 'env', cliTool: 'opencode',
      workingDir: transport === 'coder' ? 'workspace::/work' : '/work' }, callbacks());
    const start = transportHarness.state.instances[0].start.mock.calls[0][0];
    expect(start.toolSessionId).toBeUndefined();
    expect(start.resumeToolSessionId).toBeUndefined();
    expect(session.toInfo().toolSessionId).toBeUndefined();
    expect(session.toInfo().resumed).toBeUndefined();
    expect(opencodeTranscriptExists).not.toHaveBeenCalled();
    expect(detectNewOpencodeSession).not.toHaveBeenCalled();
    expect(remoteUsageService.start).not.toHaveBeenCalled();
  });

  it.each(['ssh', 'coder'] as const)('restores a legacy Claude conversation id on %s', async transport => {
    envState.type = transport;
    const nativeId = '019a0000-0000-7000-8000-000000000002';
    const session = await manager.createSession({ environmentId: 'env', workingDir: '/work',
      resumeClaudeSessionId: nativeId }, callbacks());
    expect(transportHarness.state.instances[0].start.mock.calls[0][0].resumeToolSessionId).toBe(nativeId);
    expect(session.toInfo()).toMatchObject({ claudeSessionId: nativeId, toolSessionId: nativeId, resumeOutcome: 'requested', resumed: undefined });
  });

  it('cleans up a session when transport.start rejects', async () => {
    transportHarness.state.startImpl.mockRejectedValue(new Error('spawn failed'));
    const cb = callbacks();

    await expect(manager.createSession({
      workingDir: 'C:\\repo\\missing',
      cliTool: 'claude',
    }, cb)).rejects.toThrow(/spawn failed/);

    expect(manager.listSessions()).toEqual([]);
    expect(transportHarness.state.instances).toHaveLength(1);
    expect(transportHarness.state.instances[0].dispose).toHaveBeenCalled();
    expect(cb.onExit).not.toHaveBeenCalled();
  });

  describe('parking', () => {
    it.each((['local', 'ssh', 'coder'] as const).flatMap(environment =>
      (['claude', 'codex', 'opencode', 'copilot', 'custom'] as const).map(cliTool => ({ environment, cliTool })),
    ))('keeps the $cliTool terminal live and byte-exact on $environment', async ({ environment, cliTool }) => {
      envState.type = environment;
      const watcher = { cancel: vi.fn(), finalCheck: vi.fn(), promise: Promise.resolve(null) };
      if (environment === 'local' && cliTool === 'opencode') vi.mocked(detectNewOpencodeSession).mockReturnValueOnce(watcher);
      if (environment === 'local' && cliTool === 'copilot') vi.mocked(detectNewCopilotSession).mockReturnValueOnce(watcher);
      const cb = callbacks();
      const session = await manager.createSession({ workingDir: '/repo', cliTool, environmentId: 'env' }, cb);
      const { id, toolSessionId, transport } = session;
      const source = transportHarness.state.instances[0];
      cb.onUpdate.mockClear();
      manager.setParked(id, true);
      manager.setParked(id, true);
      expect(cb.onUpdate).toHaveBeenCalledExactlyOnceWith(id, expect.objectContaining({ parked: true }));
      const raw = '\x1b[32mread later\x1b[0m\r\n\x07';
      source.onData.mock.calls[0][0](raw);
      expect(cb.onData).toHaveBeenCalledWith(id, raw);
      expect(manager.listSessions()[0].toInfo().parked).toBe(true);
      manager.writeToSession(id, 'input\r');
      expect(transport?.write).toHaveBeenCalledWith('input\r');
      expect(session.parked).toBe(true);
      manager.setParked(id, false);
      expect(cb.onUpdate).toHaveBeenLastCalledWith(id, expect.objectContaining({ parked: undefined }));
      expect(session.toolSessionId).toBe(toolSessionId);
      expect(session.transport).toBe(transport);
      expect(source.start).toHaveBeenCalledOnce();
      expect(source.stop).not.toHaveBeenCalled();
      expect(source.kill).not.toHaveBeenCalled();
      expect(source.dispose).not.toHaveBeenCalled();
    });

    it('tracks permission changes, suppresses early bells and waits, and never replays them on unpark', async () => {
      const show = vi.fn();
      manager.setNotifier(new NotificationService({
        getPrefs: () => ({ ...DEFAULT_NOTIFICATION_PREFS, onBell: true, onWaiting: true, onError: true }),
        isSupported: () => true, getWindow: () => null, onSessionSelect: vi.fn(),
        createNotification: () => ({ show, on: vi.fn() }),
      }));
      transportHarness.state.startImpl.mockImplementationOnce(async () => {
        transportHarness.state.instances[0].onData.mock.calls[0][0]('\x07');
      });
      const cb = callbacks();
      const { id } = await manager.createSession({ workingDir: '/repo', parked: true }, cb);
      statusDetector.setHookCapable(id, true);
      manager.handleHookEvent(id, 'turn_complete');
      manager.handleHookEvent(id, 'permission_prompt');
      expect(manager.getSession(id)?.toInfo()).toMatchObject({ parked: true, state: 'waiting', waitingReason: 'permission' });
      cb.onStateChange.mockClear();
      manager.setParked(id, false);
      expect(cb.onStateChange).not.toHaveBeenCalled();
      expect(cb.onUpdate).toHaveBeenLastCalledWith(id, expect.objectContaining({ state: 'waiting', waitingReason: 'permission' }));
      expect(show).not.toHaveBeenCalled();
      manager.handleHookEvent(id, 'turn_start');
      manager.handleHookEvent(id, 'turn_complete');
      expect(show).toHaveBeenCalledOnce();
      manager.setParked(id, true);
      transportHarness.state.instances[0].onExit.mock.calls[0][0]({ exitCode: 1 });
      expect(manager.getSession(id)?.state).toBe('dead');
      expect(show).toHaveBeenCalledOnce();
    });

    it('moves a session between sidebar groups without touching its process or folder', async () => {
      const cb = callbacks();
      const session = await manager.createSession({ workingDir: '/repo', groupId: 'g1' }, cb);
      expect(session.toInfo().groupId).toBe('g1');
      cb.onUpdate.mockClear();
      manager.setGroup(session.id, 'g1');
      expect(cb.onUpdate).not.toHaveBeenCalled();
      manager.setGroup(session.id, undefined);
      expect(cb.onUpdate).toHaveBeenCalledExactlyOnceWith(session.id, expect.objectContaining({ groupId: undefined, workingDir: '/repo' }));
      expect(transportHarness.state.instances[0].stop).not.toHaveBeenCalled();
    });

    it('preserves manual mute and supports restored stopped rows without launching a process', async () => {
      const cb = callbacks();
      const session = await manager.createSession({ workingDir: '/repo', restoreStopped: true, parked: true }, cb);
      manager.setNotificationsMuted(session.id, true);
      manager.setParked(session.id, false);
      expect(cb.onUpdate).toHaveBeenLastCalledWith(session.id, expect.objectContaining({
        notificationsMuted: true, parked: undefined, state: 'stopped',
      }));
      manager.setParked(session.id, true);
      manager.setNotificationsMuted(session.id, false);
      expect(session.toInfo()).toMatchObject({ parked: true, notificationsMuted: undefined });
      expect(transportHarness.state.instances).toHaveLength(0);
    });
  });

  describe('Claude status hook handling', () => {
    async function createClaudeSession() {
      const cb = callbacks();
      const session = await manager.createSession({ workingDir: 'C:/repo/claude-hooks', cliTool: 'claude' }, cb);
      statusDetector.setHookCapable(session.id, true);
      return { session, cb };
    }

    it.each(['tool_start', 'tool_complete', 'elicitation_complete', 'elicitation_response'] as const)(
      'resumes work after %s rather than declaring the turn complete', async (type) => {
        const { session, cb } = await createClaudeSession();
        manager.handleHookEvent({ tetherSessionId: session.id, source: 'claude', type: 'permission_prompt' });
        expect(session.waitingReason).toBe('permission');
        manager.handleHookEvent({ tetherSessionId: session.id, source: 'claude', type });
        expect(cb.onStateChange).toHaveBeenLastCalledWith(session.id, 'running', undefined, undefined, expect.any(Number));
      },
    );

    it('tracks parent completion separately from multiple subagent completions', async () => {
      const { session } = await createClaudeSession();
      const event = (type: 'subagent_start' | 'subagent_stop', agentId: string) => manager.handleHookEvent({
        tetherSessionId: session.id, source: 'claude', type, payload: { agent_id: agentId },
      });
      event('subagent_start', 'agent-a');
      event('subagent_start', 'agent-b');
      manager.handleHookEvent({ tetherSessionId: session.id, source: 'claude', type: 'turn_complete' });
      expect(session.state).toBe('running');
      event('subagent_stop', 'agent-a');
      expect(session.state).toBe('running');
      event('subagent_stop', 'agent-b');
      expect(session.state).toBe('waiting');
      expect(session.waitingReason).toBe('done');
    });

    it('tells lifecycle observers when a subagent starts or stops, but not on its routine activity', async () => {
      const { session } = await createClaudeSession();
      const onSubagentEvent = vi.fn();
      manager.addLifecycleObserver({ onSubagentEvent });
      const send = (type: string, agentId?: string) => manager.handleHookEvent({
        tetherSessionId: session.id, source: 'claude', type: type as 'subagent_start',
        payload: agentId ? { agent_id: agentId } : undefined,
      });
      send('subagent_start', 'agent-a');
      send('tool_start', 'agent-a');
      send('turn_complete');
      expect(onSubagentEvent).toHaveBeenCalledTimes(1);
      send('turn_complete', 'agent-a');
      expect(onSubagentEvent).toHaveBeenCalledTimes(2);
      send('subagent_stop', 'agent-a');
      expect(onSubagentEvent).toHaveBeenCalledTimes(3);
      expect(onSubagentEvent).toHaveBeenLastCalledWith(session);
    });

    it('keeps hook completion through raw transport output without modifying the stream', async () => {
      vi.useFakeTimers();
      try {
        const { session, cb } = await createClaudeSession();
        manager.handleHookEvent({ tetherSessionId: session.id, source: 'claude', type: 'turn_complete' });
        const transport = transportHarness.state.instances.at(-1)!;
        const raw = '\x1b[2Jfinal flush\x07prompt';
        (transport.onData.mock.calls[0][0] as (data: string) => void)(raw);
        vi.advanceTimersByTime(31_000);
        expect(session.waitingReason).toBe('done');
        expect(cb.onData).toHaveBeenCalledWith(session.id, raw);
      } finally {
        vi.useRealTimers();
      }
    });

    it('keeps parent completion pending through inherited subagent tool hooks', async () => {
      const { session } = await createClaudeSession();
      manager.handleHookEvent({
        tetherSessionId: session.id, source: 'claude', type: 'subagent_start', payload: { agent_id: 'agent-a' },
      });
      manager.handleHookEvent({ tetherSessionId: session.id, source: 'claude', type: 'turn_complete' });
      for (const type of ['tool_start', 'tool_complete', 'idle_prompt'] as const) {
        manager.handleHookEvent({
          tetherSessionId: session.id, source: 'claude', type, payload: { agent_id: 'agent-a' },
        });
        expect(session.state).toBe('running');
      }
      manager.handleHookEvent({
        tetherSessionId: session.id, source: 'claude', type: 'subagent_stop', payload: { agent_id: 'agent-a' },
      });
      expect(session.waitingReason).toBe('done');
    });

    it('does not treat a subagent Stop as completion of its still-running parent', async () => {
      const { session } = await createClaudeSession();
      manager.handleHookEvent({
        tetherSessionId: session.id, source: 'claude', type: 'subagent_start', payload: { agent_id: 'agent-a' },
      });
      manager.handleHookEvent({
        tetherSessionId: session.id, source: 'claude', type: 'turn_complete', payload: { agent_id: 'agent-a' },
      });
      expect(session.state).toBe('running');
    });

    it('rejects another Claude native session and Claude events sent to Codex sessions', async () => {
      const { session, cb } = await createClaudeSession();
      session.toolSessionId = 'claude-parent';
      cb.onStateChange.mockClear();
      manager.handleHookEvent({
        tetherSessionId: session.id, source: 'claude', type: 'turn_complete', payload: { session_id: 'other-session' },
      });
      expect(cb.onStateChange).not.toHaveBeenCalled();
      const codex = await manager.createSession({ workingDir: 'C:/repo/codex-hooks', cliTool: 'codex' }, cb);
      cb.onStateChange.mockClear();
      manager.handleHookEvent({ tetherSessionId: codex.id, source: 'claude', type: 'turn_complete' });
      expect(cb.onStateChange).not.toHaveBeenCalled();
    });

    it('treats a parent idle prompt as proof that no subagent is still running', async () => {
      const { session } = await createClaudeSession();
      const onSubagentEvent = vi.fn();
      manager.addLifecycleObserver({ onSubagentEvent });
      const send = (type: 'subagent_start' | 'turn_start' | 'turn_complete' | 'idle_prompt', agentId?: string) => manager.handleHookEvent({
        tetherSessionId: session.id, source: 'claude', type, payload: agentId ? { agent_id: agentId } : undefined,
      });
      // Its SubagentStop never arrives (interrupted, or the helper lost its race).
      send('subagent_start', 'ghost');
      send('turn_complete');
      expect(session.state).toBe('running');
      onSubagentEvent.mockClear();

      send('idle_prompt');
      expect(session.state).toBe('waiting');
      expect(session.waitingReason).toBe('done');
      expect(statusDetector.getActiveSubagentIds(session.id)).toEqual([]);
      expect(onSubagentEvent).toHaveBeenCalledWith(session);

      send('turn_start');
      send('turn_complete');
      expect(session.waitingReason).toBe('done');
    });

    describe('conversation switches inside a pane', () => {
      const OLD_ID = '11111111-1111-4111-8111-111111111111';
      const NEW_ID = '22222222-2222-4222-8222-222222222222';
      type SwitchEvent = 'session_end' | 'session_start' | 'subagent_start' | 'turn_start' | 'turn_complete';

      async function createPinnedSession() {
        const { session, cb } = await createClaudeSession();
        session.toolSessionId = OLD_ID;
        session.claudeSessionId = OLD_ID;
        const send = (type: SwitchEvent, payload: Record<string, unknown>) => manager.handleHookEvent({
          tetherSessionId: session.id, source: 'claude', type, payload,
        });
        return { session, cb, send };
      }

      it.each(['clear', 'resume'] as const)('follows the pane to its new conversation after an in-pane %s', async (how) => {
        const { session, cb, send } = await createPinnedSession();
        send('subagent_start', { session_id: OLD_ID, agent_id: 'left-behind' });
        expect(session.state).toBe('running');
        vi.mocked(usageService.trackSession).mockClear();
        cb.onUpdate.mockClear();

        send('session_end', { session_id: OLD_ID, reason: how });
        expect(session.toolSessionId).toBe(OLD_ID);
        send('session_start', { session_id: NEW_ID, source: how });

        expect(session.toolSessionId).toBe(NEW_ID);
        expect(session.claudeSessionId).toBe(NEW_ID);
        expect(cb.onUpdate).toHaveBeenLastCalledWith(session.id, expect.objectContaining({ toolSessionId: NEW_ID, claudeSessionId: NEW_ID }));
        expect(usageService.untrackSession).toHaveBeenCalledWith(OLD_ID);
        expect(usageService.trackSession).toHaveBeenCalledWith(NEW_ID, session.workingDir, 'claude', undefined);
        // The old conversation's turn and subagents ended with it.
        expect(session.state).toBe('waiting');
        expect(session.waitingReason).toBe('idle');
        expect(statusDetector.getActiveSubagentIds(session.id)).toEqual([]);

        // The new conversation's hooks drive status; the old one is now foreign.
        send('turn_start', { session_id: NEW_ID });
        expect(session.state).toBe('running');
        send('turn_complete', { session_id: OLD_ID });
        expect(session.state).toBe('running');
        send('turn_complete', { session_id: NEW_ID });
        expect(session.waitingReason).toBe('done');
      });

      it('never adopts a session start it was not told to expect', async () => {
        vi.useFakeTimers();
        try {
          const { session, cb, send } = await createPinnedSession();
          cb.onStateChange.mockClear();
          cb.onUpdate.mockClear();

          // Nothing pending: a nested `claude -p` or `claude --resume` announcing itself.
          send('session_start', { session_id: NEW_ID, source: 'startup' });
          send('session_start', { session_id: NEW_ID, source: 'resume' });
          // Another conversation ending says nothing about this pane.
          send('session_end', { session_id: NEW_ID, reason: 'clear' });
          send('session_start', { session_id: NEW_ID, source: 'clear' });
          // Pending, but not the kind of start that end announced, or not a session id.
          send('session_end', { session_id: OLD_ID, reason: 'clear' });
          send('session_start', { session_id: NEW_ID, source: 'resume' });
          send('session_start', { session_id: '../../not-a-session-id', source: 'clear' });
          send('session_start', { session_id: NEW_ID, source: 'clear', agent_id: 'agent-a' });
          // Too late.
          vi.advanceTimersByTime(30_001);
          send('session_start', { session_id: NEW_ID, source: 'clear' });
          // The pane's Claude is exiting, not switching.
          send('session_end', { session_id: OLD_ID, reason: 'prompt_input_exit' });
          send('session_start', { session_id: NEW_ID, source: 'clear' });

          expect(session.toolSessionId).toBe(OLD_ID);
          expect(session.claudeSessionId).toBe(OLD_ID);
          expect(cb.onStateChange).not.toHaveBeenCalled();
          expect(cb.onUpdate).not.toHaveBeenCalled();
          expect(usageService.untrackSession).not.toHaveBeenCalled();
        } finally {
          vi.useRealTimers();
        }
      });

      it('ignores a session start for the conversation the pane is already in', async () => {
        const { session, cb, send } = await createPinnedSession();
        cb.onStateChange.mockClear();
        // Launch, launch with --resume, and compaction: none of them starts a turn.
        for (const source of ['startup', 'resume', 'compact']) {
          send('session_start', { session_id: OLD_ID, source });
        }
        expect(cb.onStateChange).not.toHaveBeenCalled();

        // Picking the same conversation in /resume closes the window again.
        send('session_end', { session_id: OLD_ID, reason: 'resume' });
        send('session_start', { session_id: OLD_ID, source: 'resume' });
        send('session_start', { session_id: NEW_ID, source: 'resume' });
        expect(session.toolSessionId).toBe(OLD_ID);
      });

      it('points the remote usage reader at the new conversation and drops replies for the old one', async () => {
        envState.type = 'ssh';
        const cb = callbacks();
        const session = await manager.createSession({ environmentId: 'env', cliTool: 'claude', workingDir: '/work' }, cb);
        statusDetector.setHookCapable(session.id, true);
        const send = (type: SwitchEvent, payload: Record<string, unknown>) => manager.handleHookEvent({
          tetherSessionId: session.id, source: 'claude', type, payload,
        });
        const first = vi.mocked(remoteUsageService.start).mock.calls[0][0];
        first.onSource('remote:old', OLD_ID);
        expect(session.toolSessionId).toBe(OLD_ID);

        send('session_end', { session_id: OLD_ID, reason: 'clear' });
        send('session_start', { session_id: NEW_ID, source: 'clear' });

        expect(session.toolSessionId).toBe(NEW_ID);
        expect(remoteUsageService.start).toHaveBeenCalledTimes(2);
        const second = vi.mocked(remoteUsageService.start).mock.calls[1][0];
        expect(second).toMatchObject({ sessionId: session.id, cli: 'claude', workingDir: '/work', nativeSessionId: NEW_ID });
        expect(session.toInfo().usageSessionId).toBe(`remote-pending:${session.id}`);
        expect(usageService.trackSession).not.toHaveBeenCalled();
        expect(usageService.untrackSession).not.toHaveBeenCalled();

        // A reply still in flight for the old reader must not put the old id back.
        first.onSource('remote:old', OLD_ID);
        expect(session.toolSessionId).toBe(NEW_ID);
        second.onSource('remote:new', NEW_ID);
        expect(session.toInfo().usageSessionId).toBe('remote:new');
      });
    });
  });

  describe('Codex lifecycle hook handling', () => {
    async function createCodexSession() {
      const cb = callbacks();
      const session = await manager.createSession({
        workingDir: 'C:\\repo\\codex-hooks',
        cliTool: 'codex',
      }, cb);
      session.toolSessionId = 'native-codex-1';
      cb.onStateChange.mockClear();
      cb.onUpdate.mockClear();
      return { session, cb };
    }

    it('treats Codex SessionStart as a ready prompt until a turn starts', async () => {
      const { session } = await createCodexSession();
      manager.handleHookEvent({
        tetherSessionId: session.id, source: 'codex', type: 'session_start',
        payload: { toolSessionId: 'native-codex-1' },
      });
      expect(session.waitingReason).toBe('idle');
      manager.handleHookEvent({
        tetherSessionId: session.id, source: 'codex', type: 'turn_start',
        payload: { toolSessionId: 'native-codex-1', turnId: 'turn-1' },
      });
      expect(session.state).toBe('running');
    });

    it('rejects a wrong native Codex session id before status mutation', async () => {
      const { session, cb } = await createCodexSession();

      manager.handleHookEvent({
        tetherSessionId: session.id,
        source: 'codex',
        type: 'permission_prompt',
        payload: {
          toolSessionId: 'someone-else',
          at: '2026-09-07T00:00:01.000Z',
        },
      });

      expect(session.activity).toBeNull();
      expect(cb.onUpdate).not.toHaveBeenCalled();
      expect(cb.onStateChange).not.toHaveBeenCalled();
    });

    it('rejects Codex lifecycle events for non-Codex sessions before status mutation', async () => {
      const cb = callbacks();
      const session = await manager.createSession({
        workingDir: 'C:\\repo\\claude-hooks',
        cliTool: 'claude',
      }, cb);
      cb.onStateChange.mockClear();
      cb.onUpdate.mockClear();

      manager.handleHookEvent({
        tetherSessionId: session.id,
        source: 'codex',
        type: 'permission_prompt',
        payload: {
          toolSessionId: 'native-codex-1',
          at: '2026-09-07T00:00:01.000Z',
        },
      });

      expect(session.activity).toBeNull();
      expect(cb.onUpdate).not.toHaveBeenCalled();
      expect(cb.onStateChange).not.toHaveBeenCalled();
    });

    describe('codex exec runs started from a Claude session', () => {
      async function createClaude() {
        const cb = callbacks();
        const session = await manager.createSession({ workingDir: 'C:\\repo\\exec-parent', cliTool: 'claude' }, cb);
        cb.onStateChange.mockClear();
        cb.onUpdate.mockClear();
        return { session, cb };
      }
      const codexEvent = (sessionId: string, type: string, payload: Record<string, unknown> = { toolSessionId: 'codex-thread-1' }) =>
        ({ tetherSessionId: sessionId, source: 'codex' as const, type: type as 'session_start', payload });

      it('hands the event to lifecycle observers and leaves the Claude session status alone', async () => {
        const { session, cb } = await createClaude();
        const onCodexExecEvent = vi.fn();
        manager.addLifecycleObserver({ onCodexExecEvent });
        statusDetector.markTurnStarted(session.id);
        cb.onStateChange.mockClear();
        const before = session.state;
        for (const type of ['session_start', 'turn_start', 'tool_complete', 'turn_complete', 'turn_interrupted', 'session_end']) {
          manager.handleHookEvent(codexEvent(session.id, type));
        }
        expect(onCodexExecEvent).toHaveBeenCalledTimes(6);
        expect(onCodexExecEvent).toHaveBeenCalledWith(session, expect.objectContaining({ source: 'codex', type: 'turn_complete' }));
        expect(session.state).toBe(before);
        expect(session.activity).toBeNull();
        expect(cb.onStateChange).not.toHaveBeenCalled();
        expect(cb.onUpdate).not.toHaveBeenCalled();
      });

      it('does not let a finished exec run complete a Claude turn that is still running', async () => {
        const { session } = await createClaude();
        statusDetector.markTurnStarted(session.id);
        expect(session.state).toBe('running');
        manager.handleHookEvent(codexEvent(session.id, 'turn_complete'));
        manager.handleHookEvent(codexEvent(session.id, 'session_end'));
        expect(session.state).toBe('running');
      });

      it('does not tell observers about a Codex event sent to a Codex session', async () => {
        const cb = callbacks();
        const codex = await manager.createSession({ workingDir: 'C:\\repo\\codex-own', cliTool: 'codex' }, cb);
        codex.toolSessionId = 'native-codex-1';
        const onCodexExecEvent = vi.fn();
        manager.addLifecycleObserver({ onCodexExecEvent });
        manager.handleHookEvent(codexEvent(codex.id, 'session_start', { toolSessionId: 'native-codex-1' }));
        expect(onCodexExecEvent).not.toHaveBeenCalled();
        expect(codex.waitingReason).toBe('idle');
      });

      it('does not tell observers about Claude-sourced events', async () => {
        const { session } = await createClaude();
        const onCodexExecEvent = vi.fn();
        manager.addLifecycleObserver({ onCodexExecEvent });
        manager.handleHookEvent({ tetherSessionId: session.id, source: 'claude', type: 'turn_start' });
        expect(onCodexExecEvent).not.toHaveBeenCalled();
      });

      it('keeps working when an observer throws', async () => {
        const { session } = await createClaude();
        manager.addLifecycleObserver({ onCodexExecEvent: () => { throw new Error('boom'); } });
        expect(() => manager.handleHookEvent(codexEvent(session.id, 'turn_start'))).not.toThrow();
      });
    });

    it('rejects stale Codex lifecycle events before status mutation', async () => {
      const { session, cb } = await createCodexSession();

      manager.handleHookEvent({
        tetherSessionId: session.id,
        source: 'codex',
        type: 'turn_start',
        payload: {
          toolSessionId: 'native-codex-1',
          at: '2026-09-07T00:00:02.000Z',
        },
      });
      cb.onStateChange.mockClear();
      cb.onUpdate.mockClear();

      manager.handleHookEvent({
        tetherSessionId: session.id,
        source: 'codex',
        type: 'permission_prompt',
        payload: {
          toolSessionId: 'native-codex-1',
          at: '2026-09-07T00:00:01.000Z',
        },
      });

      expect(session.activity?.phase).toBe('running');
      expect(cb.onUpdate).not.toHaveBeenCalled();
      expect(cb.onStateChange).not.toHaveBeenCalled();
    });

    it('rejects older turn permission and stop events after a newer turn starts', async () => {
      const { session, cb } = await createCodexSession();

      manager.handleHookEvent({
        tetherSessionId: session.id,
        source: 'codex',
        type: 'turn_start',
        payload: {
          toolSessionId: 'native-codex-1',
          turnId: 'turn-old',
          at: '2026-09-07T00:00:01.000Z',
        },
      });
      manager.handleHookEvent({
        tetherSessionId: session.id,
        source: 'codex',
        type: 'turn_start',
        payload: {
          toolSessionId: 'native-codex-1',
          turnId: 'turn-new',
          at: '2026-09-07T00:00:02.000Z',
        },
      });
      cb.onStateChange.mockClear();
      cb.onUpdate.mockClear();

      manager.handleHookEvent({
        tetherSessionId: session.id,
        source: 'codex',
        type: 'permission_prompt',
        payload: {
          toolSessionId: 'native-codex-1',
          turnId: 'turn-old',
          at: '2026-09-07T00:00:03.000Z',
        },
      });
      manager.handleHookEvent({
        tetherSessionId: session.id,
        source: 'codex',
        type: 'turn_complete',
        payload: {
          toolSessionId: 'native-codex-1',
          turnId: 'turn-old',
          at: '2026-09-07T00:00:04.000Z',
        },
      });

      expect(session.activity?.currentTurnId).toBe('turn-new');
      expect(session.activity?.phase).toBe('running');
      expect(cb.onUpdate).not.toHaveBeenCalled();
      expect(cb.onStateChange).not.toHaveBeenCalled();
    });

    it('clears a resolved permission wait when Codex reports tool completion', async () => {
      const { session, cb } = await createCodexSession();

      manager.handleHookEvent({
        tetherSessionId: session.id,
        source: 'codex',
        type: 'permission_prompt',
        payload: {
          toolSessionId: 'native-codex-1',
          turnId: 'turn-1',
          at: '2026-09-07T00:00:01.000Z',
        },
      });
      expect(cb.onStateChange).toHaveBeenLastCalledWith(session.id, 'waiting', 'permission', undefined, expect.any(Number));
      cb.onStateChange.mockClear();

      manager.handleHookEvent({
        tetherSessionId: session.id,
        source: 'codex',
        type: 'tool_complete',
        payload: {
          toolSessionId: 'native-codex-1',
          turnId: 'turn-1',
          at: '2026-09-07T00:00:02.000Z',
        },
      });

      expect(session.activity?.phase).toBe('running');
      expect(cb.onStateChange).toHaveBeenCalledWith(session.id, 'running', undefined, undefined, expect.any(Number));
    });

    it.each(['turn_interrupted', 'session_end'] as const)(
      'maps accepted Codex %s events to waiting idle status',
      async (type) => {
        const { session, cb } = await createCodexSession();

        manager.handleHookEvent({
          tetherSessionId: session.id,
          source: 'codex',
          type: 'turn_start',
          payload: {
            toolSessionId: 'native-codex-1',
            turnId: 'turn-1',
            at: '2026-09-07T00:00:01.000Z',
          },
        });
        cb.onStateChange.mockClear();

        manager.handleHookEvent({
          tetherSessionId: session.id,
          source: 'codex',
          type,
          payload: {
            toolSessionId: 'native-codex-1',
            turnId: 'turn-1',
            at: '2026-09-07T00:00:02.000Z',
          },
        });

        expect(cb.onStateChange).toHaveBeenCalledWith(session.id, 'waiting', 'idle', undefined, expect.any(Number));
      },
    );

    it('clears activity before exit state observers run', async () => {
      const { session } = await createCodexSession();
      manager.handleHookEvent({
        tetherSessionId: session.id,
        source: 'codex',
        type: 'turn_start',
        payload: {
          toolSessionId: 'native-codex-1',
          turnId: 'turn-1',
          at: '2026-09-07T00:00:01.000Z',
        },
      });
      expect(session.activity).not.toBeNull();
      const observedActivity: Array<unknown> = [];
      manager.addLifecycleObserver({
        onStateChanged: (changed) => observedActivity.push(changed.activity),
      });

      const transport = transportHarness.state.instances[transportHarness.state.instances.length - 1];
      const exitHandler = transport?.onExit.mock.calls[0][0] as (info: TransportExitInfo) => void;
      exitHandler({ exitCode: 0 });

      expect(observedActivity).toEqual([null]);
    });

    it('answers a status support query on the same terminal, and shows what the CLI reports', async () => {
      const cb = callbacks();
      const session = await manager.createSession({ workingDir: 'C:/repo/reported', cliTool: 'claude' }, cb);
      const transport = transportHarness.state.instances.at(-1)!;
      const output = transport.onData.mock.calls[0][0] as (data: string) => void;
      output('\x1b]7501;?\x07');
      expect(transport.write).toHaveBeenCalledExactlyOnceWith(PROGRAM_STATUS_REPLY);

      const message = Buffer.from('approve Bash: ls').toString('base64');
      const report = `\x1b]7501;state=blocked:kind=permission:msg=${message}\x1b\\`;
      output(report);
      expect(session.toInfo()).toMatchObject({
        state: 'waiting', waitingReason: 'permission', statusDetail: 'approve Bash: ls', statusSource: 'reported',
      });
      expect(cb.onStateChange).toHaveBeenLastCalledWith(session.id, 'waiting', 'permission', 'approve Bash: ls', expect.any(Number));
      expect(cb.onData).toHaveBeenLastCalledWith(session.id, report);
    });

    it('keeps the legacy handleHookEvent(id, type) call shape working', async () => {
      const cb = callbacks();
      const session = await manager.createSession({
        workingDir: 'C:\\repo\\legacy-hooks',
        cliTool: 'claude',
      }, cb);
      cb.onStateChange.mockClear();

      manager.handleHookEvent(session.id, 'permission_prompt');

      expect(cb.onStateChange).toHaveBeenCalledWith(session.id, 'waiting', 'permission', undefined, expect.any(Number));
    });
  });

  describe('shutdown', () => {
    it('disposes sessions and waits for their PTYs to exit', async () => {
      await manager.createSession({ workingDir: '/work', cliTool: 'custom' }, callbacks());
      const transport = transportHarness.state.instances[0] as unknown as { dispose: ReturnType<typeof vi.fn>; waitForExit?: (ms: number) => Promise<boolean> };
      const waitForExit = vi.fn(async () => true);
      transport.waitForExit = waitForExit;

      await expect(manager.shutdown(1500)).resolves.toBe(0);
      expect(transport.dispose).toHaveBeenCalled();
      expect(waitForExit).toHaveBeenCalledWith(1500);
      expect(manager.listSessions()).toEqual([]);
      await expect(manager.createSession({ workingDir: '/work', cliTool: 'custom' }, callbacks())).rejects.toThrow('Session manager is disposed');
    });

    it('reports PTYs that outlive the timeout and tolerates transports without waitForExit', async () => {
      await manager.createSession({ workingDir: '/a', cliTool: 'custom' }, callbacks());
      await manager.createSession({ workingDir: '/b', cliTool: 'custom' }, callbacks());
      const [slow] = transportHarness.state.instances as unknown as Array<{ waitForExit?: (ms: number) => Promise<boolean> }>;
      slow.waitForExit = vi.fn(async () => false);

      await expect(manager.shutdown(10)).resolves.toBe(1);
      await expect(manager.shutdown(10)).resolves.toBe(0);
    });
  });

  describe('forceKill', () => {
    async function createRunningSession(cb: ReturnType<typeof callbacks>) {
      await manager.createSession({
        workingDir: 'C:\\repo\\victim',
        cliTool: 'claude',
      }, cb);
      return { id: manager.listSessions()[0].id };
    }

    it('runs exit cleanup itself when the transport exits asynchronously', async () => {
      const cb = callbacks();
      const { id } = await createRunningSession(cb);
      const transport = transportHarness.state.instances[0];

      manager.forceKill(id);

      expect(transport.kill).toHaveBeenCalled();
      expect(cb.onExit).toHaveBeenCalledTimes(1);
      expect(cb.onExit).toHaveBeenCalledWith(id, { exitCode: 1 });

      // The PTY's real exit lands later: the transport's onExit handler fires
      // after forceKill already nulled the transport. It must not double-fire
      // the exit event.
      const exitHandler = transport.onExit.mock.calls[0][0] as (info: TransportExitInfo) => void;
      exitHandler({ exitCode: 1 });

      expect(cb.onExit).toHaveBeenCalledTimes(1);
    });

    it('defers to the exit handler when kill() fires onExit synchronously', async () => {
      const cb = callbacks();
      const { id } = await createRunningSession(cb);
      const transport = transportHarness.state.instances[0];
      const exitHandler = transport.onExit.mock.calls[0][0] as (info: TransportExitInfo) => void;
      transport.kill.mockImplementation(() => exitHandler({ exitCode: 0 }));

      manager.forceKill(id);

      // The synchronous onExit ran the normal cleanup path; forceKill must not
      // repeat it with its own exitCode.
      expect(cb.onExit).toHaveBeenCalledTimes(1);
      expect(cb.onExit).toHaveBeenCalledWith(id, { exitCode: 0, signal: undefined });
    });
  });

  it.each(['claude', 'codex', 'opencode', 'copilot', 'custom'] as const)('restores a stopped %s row without starting any transport', async cliTool => {
    const session = await manager.createSession({ workingDir: '/work', cliTool, environmentId: 'env',
      restoreStopped: true, launchSnapshotId: 'protected', resumeToolSessionId: 'saved' }, callbacks());
    expect(session.toInfo()).toMatchObject({ state: 'stopped', toolSessionId: 'saved', launchSnapshotId: 'protected' });
    expect(transportHarness.state.instances).toHaveLength(0);
    expect(remoteUsageService.start).not.toHaveBeenCalled();
    manager.renameSession(session.id, 'Renamed');
    expect(manager.listSessions()[0].label).toBe('Renamed');
    manager.removeSession(session.id);
    expect(manager.listSessions()).toHaveLength(0);
  });

  describe('stopSession', () => {
    async function start(cb = callbacks()) {
      await manager.createSession({ workingDir: 'C:\\repo\\stop', cliTool: 'claude' }, cb);
      const transport = transportHarness.state.instances[0];
      const exit = transport.onExit.mock.calls[0][0] as (info: TransportExitInfo) => void;
      return { id: manager.listSessions()[0].id, transport, exit, cb };
    }

    afterEach(() => { vi.useRealTimers(); });

    it('keeps a requested stop distinct from an unexpected nonzero exit', async () => {
      const { id, transport, exit, cb } = await start();
      transport.stop.mockImplementation(async () => { exit({ exitCode: 1 }); });
      await manager.stopSession(id);
      expect(manager.getSession(id)?.state).toBe('stopped');
      expect(cb.onExit).toHaveBeenCalledWith(id, expect.objectContaining({ exitCode: 1 }));
    });

    it('ignores unknown and already-exited sessions', async () => {
      await manager.stopSession('missing');
      const { id, transport, exit } = await start();
      exit({ exitCode: 0 });
      await manager.stopSession(id);
      expect(transport.stop).not.toHaveBeenCalled();
    });

    it('finishes without killing when the CLI exits during the grace period', async () => {
      vi.useFakeTimers();
      const { id, transport, exit, cb } = await start();
      const stopping = manager.stopSession(id);
      await vi.advanceTimersByTimeAsync(0);
      exit({ exitCode: 0 });
      await vi.advanceTimersByTimeAsync(100);
      await stopping;
      expect(transport.stop).toHaveBeenCalledTimes(1);
      expect(transport.kill).not.toHaveBeenCalled();
      expect(cb.onExit).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(5000);
      expect(transport.kill).not.toHaveBeenCalled();
    });

    it('returns at once when the transport disconnects during the graceful stop', async () => {
      const { id, transport, exit } = await start();
      transport.stop.mockImplementation(async () => { exit({ exitCode: 0 }); });
      await manager.stopSession(id);
      expect(transport.kill).not.toHaveBeenCalled();
    });

    it('force-kills a session that is still alive after three seconds', async () => {
      vi.useFakeTimers();
      const { id, transport, cb } = await start();
      const stopping = manager.stopSession(id);
      await vi.advanceTimersByTimeAsync(2900);
      expect(transport.kill).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(100);
      await stopping;
      expect(transport.kill).toHaveBeenCalledTimes(1);
      expect(cb.onExit).toHaveBeenCalledWith(id, { exitCode: 1 });
    });

    it('force-kills at once on a second stop during the grace period', async () => {
      vi.useFakeTimers();
      const { id, transport } = await start();
      const first = manager.stopSession(id);
      await vi.advanceTimersByTimeAsync(0);
      await manager.stopSession(id);
      expect(transport.kill).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(3000);
      await first;
      expect(transport.kill).toHaveBeenCalledTimes(1);
    });

    it('force-kills when the graceful stop throws', async () => {
      const { id, transport } = await start();
      transport.stop.mockRejectedValueOnce(new Error('channel closed'));
      await manager.stopSession(id);
      expect(transport.kill).toHaveBeenCalledTimes(1);
    });
  });

  describe('sessions that keep running', () => {
    const ID = 'f86fae88';
    const SESSION_ID = 'f86fae88-72dd-4e87-bcbd-0dc27ed6d7b3';
    const report = `\x1b]777;TETHER_KEEP=${ID};${SESSION_ID}\x07`;
    const claude = { jobs: new Map<string, { sessionId: string; pid?: number }>(), calls: [] as string[][], stopFails: false };
    const startOptions = () => transportHarness.state.startImpl.mock.lastCall?.[0] as TransportStartOptions;
    const last = () => transportHarness.state.instances.at(-1)!;
    const exit = (transport = last(), info: TransportExitInfo = { exitCode: 0 }) => transport.onExit.mock.calls[0][0](info);
    const settle = () => vi.waitFor(() => Promise.resolve());

    beforeEach(() => {
      claude.jobs.clear();
      claude.calls = [];
      claude.stopFails = false;
      claudeCli.run.mockReset().mockImplementation(async args => {
        claude.calls.push(args);
        if (args[0] === '--bg') {
          claude.jobs.set(ID, { sessionId: SESSION_ID, pid: 42 });
          return { code: 0, output: `backgrounded · ${ID} · notes\n` };
        }
        if (args[0] === 'agents') return { code: 0, output: JSON.stringify([...claude.jobs].map(([id, job]) => ({ id, ...job }))) };
        if (claude.stopFails) return { code: 1, output: '' };
        delete claude.jobs.get(args[1])?.pid;
        return { code: 0, output: '' };
      });
    });
    const stops = () => claude.calls.filter(args => args[0] === 'stop').length;
    const create = (extra = {}, cb = callbacks()) => manager.createSession({ workingDir: '/work', cliTool: 'claude', keepRunning: true, ...extra }, cb);

    it('starts in the background, shows it, and knows its conversation', async () => {
      const session = await create({ label: 'notes' });
      expect(startOptions().command).toEqual({ file: 'claude', args: ['attach', ID] });
      expect(session.toInfo()).toMatchObject({ backgroundId: ID, toolSessionId: SESSION_ID, claudeSessionId: SESSION_ID });
      expect(claude.calls[0].slice(0, 3)).toEqual(['--bg', '--name', 'notes']);
    });

    it('remembers the choice for a restart, without copying the running session', async () => {
      const session = await create();
      const copy = await manager.createSession({ workingDir: '/work', cliTool: 'claude', launchSnapshotId: session.launchSnapshotId }, callbacks());
      expect(copy.backgroundId).toBe(ID);
      expect(claude.calls.filter(args => args[0] === '--bg')).toHaveLength(2);
    });

    it('leaves the session running when Tether quits', async () => {
      await create();
      await manager.shutdown(10);
      expect(last().dispose).toHaveBeenCalled();
      expect(stops()).toBe(0);
    });

    it('shows a saved one again', async () => {
      claude.jobs.set(ID, { sessionId: SESSION_ID, pid: 42 });
      const session = await create({ keepRunning: undefined, backgroundId: ID });
      expect(claude.calls.some(args => args[0] === '--bg')).toBe(false);
      expect(session.toInfo()).toMatchObject({ backgroundId: ID, resumed: true });
    });

    it('starts normally, and says why, when the session has variables', async () => {
      const session = await create({ env: { API_KEY: 'x' } });
      expect(startOptions().command).toBeUndefined();
      expect(startOptions().env).toMatchObject({ API_KEY: 'x' });
      expect(session.toInfo()).toMatchObject({ keepRunningIssue: 'environment', backgroundId: undefined });
      expect(claude.calls).toEqual([]);
    });

    it('ends it on Stop, and keeps it when Claude does not', async () => {
      const session = await create();
      claude.stopFails = true;
      await expect(manager.stopSession(session.id)).rejects.toThrow('did not stop it');
      expect(session.transport).not.toBeNull();
      claude.stopFails = false;
      last().stop.mockImplementationOnce(async () => { exit(); });
      await manager.stopSession(session.id);
      expect(session.state).toBe('stopped');
      await settle();
      expect(session.detached).toBe(false);
    });

    it('ends it on Remove, but not when a restart is already showing it', async () => {
      const first = await create();
      const again = await manager.createSession(buildSessionRestartOptions(first.toInfo()), callbacks());
      await manager.removeSession(first.id);
      expect(stops()).toBe(0);
      await manager.removeSession(again.id);
      expect(stops()).toBe(1);
    });

    it('waits for an ending session before showing it again', async () => {
      const session = await create();
      const info = session.toInfo();
      const stopping = deferred<{ code: number; output: string }>();
      claudeCli.run.mockImplementationOnce(() => stopping.promise);
      const removed = manager.removeSession(session.id);
      const reopened = manager.createSession(buildSessionRestartOptions(info), callbacks());
      await settle();
      expect(transportHarness.state.startImpl).toHaveBeenCalledTimes(1);
      stopping.resolve({ code: 0, output: '' });
      await removed;
      expect((await reopened).backgroundId).toBe(ID);
    });

    it('says that it goes on when only its terminal ended', async () => {
      const cb = callbacks();
      const session = await create({}, cb);
      exit();
      await vi.waitFor(() => expect(cb.onUpdate).toHaveBeenCalledWith(session.id, expect.objectContaining({ detached: true })));
    });

    it('does not say so when the session itself ended', async () => {
      const session = await create();
      delete claude.jobs.get(ID)!.pid;
      exit();
      await vi.waitFor(() => expect(claude.calls.at(-1)?.[0]).toBe('agents'));
      await settle();
      expect(session.detached).toBe(false);
    });

    it.each(['ssh', 'coder'])('takes the ids from a %s machine and ends the session there', async type => {
      envState.type = type;
      const cb = callbacks();
      const session = await create({ environmentId: 'env', workingDir: 'ws::/work' }, cb);
      const terminal = last();
      expect(startOptions().keepRunning).toMatchObject({ start: true, id: undefined });
      terminal.onData.mock.calls[0][0](report);
      expect(cb.onUpdate).toHaveBeenLastCalledWith(session.id, expect.objectContaining({ backgroundId: ID, toolSessionId: SESSION_ID }));
      expect(vi.mocked(remoteUsageService.start).mock.lastCall?.[0]).toMatchObject({ nativeSessionId: SESSION_ID });
      // The stream reaches the terminal as it came.
      expect(cb.onData).toHaveBeenLastCalledWith(session.id, report);

      const removed = manager.removeSession(session.id);
      await vi.waitFor(() => expect(last()).not.toBe(terminal));
      await vi.waitFor(() => expect(last().start).toHaveBeenCalled());
      expect(startOptions().command?.args.slice(-2)).toEqual(['claude', ID]);
      expect(startOptions().workingDir).toBe(type === 'coder' ? 'ws' : '~');
      exit();
      await removed;
      expect(claude.calls).toEqual([]);
    });

    it('does not end a remote session that a restart is reopening, even before the machine reports', async () => {
      envState.type = 'ssh';
      const first = await create({ environmentId: 'env' });
      last().onData.mock.calls[0][0](report);
      const again = await manager.createSession(buildSessionRestartOptions(first.toInfo()), callbacks());
      expect(startOptions().command).toBeUndefined();
      expect(startOptions().keepRunning?.id).toBe(ID);
      await manager.removeSession(first.id);
      await settle();
      expect(transportHarness.state.instances).toHaveLength(2);

      // It was gone after all, so it runs normally and there is nothing to end.
      last().onData.mock.calls[0][0]('\x1b]777;TETHER_KEEP=none;failed\x07');
      expect(again.toInfo()).toMatchObject({ backgroundId: undefined, keepRunningIssue: 'failed' });
    });

    it('reports a remote session that had to start normally', async () => {
      envState.type = 'ssh';
      const session = await create({ environmentId: 'env' });
      last().onData.mock.calls[0][0]('\x1b]777;TETHER_KEEP=none;untrusted\x07');
      expect(session.toInfo()).toMatchObject({ keepRunningIssue: 'untrusted', backgroundId: undefined });
    });

    it('applies to Claude only', async () => {
      const session = await create({ cliTool: 'custom', customCliBinary: 'x' });
      expect(session.backgroundId).toBeUndefined();
      expect(claude.calls).toEqual([]);
    });
  });

  describe('transport selection', () => {
    it.each([
      ['', 'FakeLocalTransport'],
      ['local', 'FakeLocalTransport'],
      ['ssh', 'FakeSshTransport'],
      ['coder', 'FakeCoderTransport'],
      ['mystery', 'FakeLocalTransport'],
    ])('uses the right transport for environment type %j', async (type, transportName) => {
      envState.type = type;
      await manager.createSession({ workingDir: '/work', cliTool: 'custom', environmentId: type ? 'env' : undefined }, callbacks());
      expect(transportHarness.state.instances[0].constructor.name).toBe(transportName);
      if (type === 'ssh') expect(resolveSshConfig).toHaveBeenCalledWith({});
    });
  });
});
