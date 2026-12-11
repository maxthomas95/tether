import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EnvironmentRow } from '../../db/database';

const state = vi.hoisted(() => ({
  config: { cliHooksEnabled: 'true' } as Record<string, string>,
  bridge: null as null | Record<string, unknown>,
  environments: new Map<string, { id: string; type: string; config: string }>(),
  agents: [] as FakeAgentShape[],
  warn: vi.fn(),
  setHookCapable: vi.fn(),
  connectSshControl: vi.fn(),
  resolveSshConfig: vi.fn(),
  readFileSync: vi.fn(() => 'helper source'),
}));

interface FakeAgentShape {
  options: Record<string, unknown>;
  currentState: string;
  sessionCount: number;
  lastFailureAt: number;
  envForSession: ReturnType<typeof vi.fn>;
  detachSession: ReturnType<typeof vi.fn>;
  hasSession: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
}

vi.mock('node:fs', () => ({ default: { readFileSync: state.readFileSync } }));
vi.mock('../../db/database', () => ({ getDb: () => ({ config: state.config }) }));
vi.mock('../../db/environment-repo', () => ({ getEnvironment: (id: string) => state.environments.get(id) }));
vi.mock('../../status/status-detector', () => ({ statusDetector: { setHookCapable: state.setHookCapable } }));
vi.mock('../hook-service', () => ({ getHookBridge: () => state.bridge, getHelperPath: () => 'helper.js' }));
vi.mock('../../ssh/resolve-ssh-config', () => ({ resolveSshConfig: state.resolveSshConfig }));
vi.mock('../../logger', () => ({ createLogger: () => ({ warn: state.warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() }) }));
vi.mock('./ssh-control-connection', () => ({ connectSshControl: state.connectSshControl }));
vi.mock('./remote-hook-agent', () => ({
  RemoteHookAgent: class implements FakeAgentShape {
    currentState = 'idle';
    sessionCount = 0;
    lastFailureAt = 0;
    envForSession = vi.fn(async () => ({ TETHER_HOOK_ENV_FILE: '/run/env' }));
    detachSession = vi.fn(async () => undefined);
    hasSession = vi.fn(() => false);
    dispose = vi.fn(async () => undefined);
    constructor(public options: Record<string, unknown>) { state.agents.push(this); }
  },
}));

type Service = typeof import('./remote-hook-service');
let service: Service;

function bridge() {
  return {
    dispatchEvent: vi.fn(),
    validate: vi.fn(),
    issueSessionToken: vi.fn((id: string) => `token-${id}`),
    revokeSessionToken: vi.fn(),
  };
}

function envRow(id: string, config: Record<string, unknown> | string = { remoteCliHooks: true }, type: EnvironmentRow['type'] = 'ssh'): EnvironmentRow {
  return { id, name: id, type, config: typeof config === 'string' ? config : JSON.stringify(config) } as EnvironmentRow;
}

beforeEach(async () => {
  vi.resetModules();
  state.config = { cliHooksEnabled: 'true' };
  state.bridge = bridge();
  state.environments.clear();
  state.agents.length = 0;
  state.warn.mockClear();
  service = await import('./remote-hook-service');
});
afterEach(() => { vi.useRealTimers(); });

describe('remoteHooksEligible', () => {
  it.each([
    ['local', { remoteCliHooks: true }, 'claude', false],
    ['ssh', {}, 'claude', false],
    ['ssh', { remoteCliHooks: 'true' }, 'claude', false],
    ['ssh', { remoteCliHooks: true, useSudo: true }, 'claude', false],
    ['ssh', { remoteCliHooks: true }, 'opencode', false],
    ['ssh', { remoteCliHooks: true }, 'claude', true],
    ['ssh', { remoteCliHooks: true }, 'codex', true],
  ] as const)('%s %j %s → %s', (type, config, tool, expected) => {
    expect(service.remoteHooksEligible(type, config, tool)).toBe(expected);
  });
});

describe('envForRemoteSession', () => {
  it.each([
    ['global hooks are off', () => { state.config = {}; }, envRow('e1')],
    ['the bridge is not running', () => { state.bridge = null; }, envRow('e1')],
    ['the config is not JSON', () => {}, envRow('e1', '{broken')],
    ['the environment did not opt in', () => {}, envRow('e1', {})],
  ])('returns no env when %s', async (_name, arrange, row) => {
    arrange();
    await expect(service.envForRemoteSession('s1', row, 'claude')).resolves.toEqual({});
    expect(state.agents).toHaveLength(0);
  });

  it('creates one agent per environment wired to the bridge', async () => {
    const b = state.bridge!;
    await expect(service.envForRemoteSession('s1', envRow('e1'), 'claude')).resolves.toEqual({ TETHER_HOOK_ENV_FILE: '/run/env' });
    await service.envForRemoteSession('s2', envRow('e1'), 'codex');
    expect(state.agents).toHaveLength(1);
    const [agent] = state.agents;
    expect(agent.envForSession).toHaveBeenCalledWith('s2', 'codex');

    const options = agent.options as Record<string, (...args: unknown[]) => unknown>;
    expect(options.environmentId).toBe('e1');
    expect(options.onEvent).toBe(b.dispatchEvent);
    expect(options.validate).toBe(b.validate);
    expect(options.issueToken('s1')).toBe('token-s1');
    options.revokeToken('s1');
    expect(b.revokeSessionToken).toHaveBeenCalledWith('s1');
    options.setSessionHookCapable('s1', true);
    expect(state.setHookCapable).toHaveBeenCalledWith('s1', true);
    expect(options.readHelperSource()).toBe('helper source');
    expect(state.readFileSync).toHaveBeenCalledWith('helper.js', 'utf8');
    expect(typeof options.bootId).toBe('string');
  });

  it('connects through the current environment config', async () => {
    await service.envForRemoteSession('s1', envRow('e1'), 'claude');
    const connect = state.agents[0].options.connect as () => Promise<unknown>;

    await expect(connect()).rejects.toThrow('Environment no longer exists or is not SSH');
    state.environments.set('e1', { id: 'e1', type: 'local', config: '{}' });
    await expect(connect()).rejects.toThrow('not SSH');

    state.environments.set('e1', { id: 'e1', type: 'ssh', config: JSON.stringify({ host: 'vm' }) });
    state.resolveSshConfig.mockResolvedValue({ host: 'vm', resolved: true });
    state.connectSshControl.mockReturnValue('connection');
    await expect(connect()).resolves.toBe('connection');
    expect(state.resolveSshConfig).toHaveBeenCalledWith({ host: 'vm' });
    expect(state.connectSshControl).toHaveBeenCalledWith({ host: 'vm', resolved: true });
  });

  it('degrades to no env and logs once per environment when setup fails', async () => {
    await service.envForRemoteSession('s1', envRow('e1'), 'claude');
    const [agent] = state.agents;
    agent.envForSession.mockRejectedValueOnce(new Error('no node')).mockRejectedValueOnce('flat');
    await expect(service.envForRemoteSession('s2', envRow('e1'), 'claude')).resolves.toEqual({});
    await expect(service.envForRemoteSession('s3', envRow('e1'), 'claude')).resolves.toEqual({});
    expect(state.warn).toHaveBeenCalledTimes(1);
    expect(state.warn.mock.calls[0][1]).toMatchObject({ environmentId: 'e1', error: 'no node' });
    await Promise.resolve();
    expect(agent.detachSession).not.toHaveBeenCalled();
  });

  it('logs a non-Error failure', async () => {
    const row = envRow('e2');
    await service.envForRemoteSession('s1', row, 'claude');
    state.agents[0].envForSession.mockRejectedValueOnce('string failure');
    await service.envForRemoteSession('s2', row, 'claude');
    expect(state.warn.mock.calls[0][1]).toMatchObject({ error: 'string failure' });
  });

  it('times out slow setup and undoes the late attach', async () => {
    vi.useFakeTimers();
    await service.envForRemoteSession('warm', envRow('e1'), 'claude');
    const [agent] = state.agents;
    let finish!: (env: Record<string, string>) => void;
    agent.envForSession.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const result = service.envForRemoteSession('slow', envRow('e1'), 'claude');
    await vi.advanceTimersByTimeAsync(8000);
    await expect(result).resolves.toEqual({});
    expect(state.warn.mock.calls[0][1]).toMatchObject({ error: 'Remote hook setup exceeded 8000ms' });
    finish({ TETHER_HOOK_ENV_FILE: '/late' });
    await vi.advanceTimersByTimeAsync(0);
    expect(agent.detachSession).toHaveBeenCalledWith('slow');
  });

  it('replaces disposed agents and failed ones after the cooldown', async () => {
    await service.envForRemoteSession('s1', envRow('e1'), 'claude');
    state.agents[0].currentState = 'disposed';
    await service.envForRemoteSession('s2', envRow('e1'), 'claude');
    expect(state.agents).toHaveLength(2);

    Object.assign(state.agents[1], { currentState: 'failed', sessionCount: 0, lastFailureAt: Date.now() });
    await service.envForRemoteSession('s3', envRow('e1'), 'claude');
    expect(state.agents).toHaveLength(2);

    Object.assign(state.agents[1], { lastFailureAt: Date.now() - 61_000, sessionCount: 1 });
    await service.envForRemoteSession('s4', envRow('e1'), 'claude');
    expect(state.agents).toHaveLength(2);

    state.agents[1].sessionCount = 0;
    await service.envForRemoteSession('s5', envRow('e1'), 'claude');
    expect(state.agents).toHaveLength(3);
  });

  it('degrades when the bridge stops before a replacement agent is made', async () => {
    await service.envForRemoteSession('s1', envRow('e1'), 'claude');
    state.agents[0].currentState = 'disposed';
    const b = state.bridge;
    let calls = 0;
    Object.defineProperty(state, 'bridge', {
      configurable: true,
      get: () => (++calls === 1 ? b : null),
      set: () => {},
    });
    await expect(service.envForRemoteSession('s2', envRow('e1'), 'claude')).resolves.toEqual({});
    expect(state.warn.mock.calls[0][1]).toMatchObject({ error: 'Hook bridge is not running' });
    Object.defineProperty(state, 'bridge', { configurable: true, writable: true, value: b });
  });
});

describe('agent lifecycle', () => {
  it('detaches a session from the agent that holds it', async () => {
    await service.envForRemoteSession('s1', envRow('e1'), 'claude');
    await service.envForRemoteSession('s2', envRow('e2'), 'claude');
    const [first, second] = state.agents;
    second.hasSession.mockImplementation((id: string) => id === 's2');

    service.detachRemoteSession('nobody');
    expect(first.detachSession).not.toHaveBeenCalled();

    service.detachRemoteSession('s2');
    await Promise.resolve();
    expect(second.detachSession).toHaveBeenCalledWith('s2');

    second.detachSession.mockImplementationOnce(async () => { second.currentState = 'disposed'; });
    service.detachRemoteSession('s2');
    await new Promise(resolve => setTimeout(resolve, 0));
    second.currentState = 'idle';
    service.detachRemoteSession('s2');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(second.detachSession).toHaveBeenCalledTimes(2);
  });

  it('logs detach failures', async () => {
    await service.envForRemoteSession('s1', envRow('e1'), 'claude');
    const [agent] = state.agents;
    agent.hasSession.mockReturnValue(true);
    agent.detachSession.mockRejectedValueOnce(new Error('ssh closed')).mockRejectedValueOnce('flat');
    service.detachRemoteSession('s1');
    service.detachRemoteSession('s1');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(state.warn.mock.calls.map(c => c[1].error)).toEqual(['ssh closed', 'flat']);
  });

  it('reports live agents and disposes them all on shutdown', async () => {
    expect(service.hasLiveRemoteAgents()).toBe(false);
    await service.envForRemoteSession('s1', envRow('e1'), 'claude');
    await service.envForRemoteSession('s2', envRow('e2'), 'claude');
    expect(service.hasLiveRemoteAgents()).toBe(false);
    state.agents[1].currentState = 'ready';
    expect(service.hasLiveRemoteAgents()).toBe(true);

    state.agents[0].dispose.mockRejectedValue(new Error('ignored'));
    await service.stopRemoteHookService();
    expect(state.agents.every(a => a.dispose.mock.calls.length === 1)).toBe(true);
    expect(service.hasLiveRemoteAgents()).toBe(false);
  });
});
