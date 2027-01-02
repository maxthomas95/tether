import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getEnvironment: vi.fn(),
  dbConfig: {} as Record<string, string>,
  isRemoteAuthFailed: vi.fn(() => false),
  acquire: vi.fn(),
  resolveCliExecutable: vi.fn(() => null),
}));

vi.mock('../db/environment-repo', () => ({ getEnvironment: mocks.getEnvironment }));
vi.mock('../db/database', () => ({ getDb: () => ({ config: mocks.dbConfig }) }));
vi.mock('../usage/remote-auth-state', () => ({
  RemoteAuthError: class RemoteAuthError extends Error {},
  isRemoteAuthFailed: mocks.isRemoteAuthFailed,
}));
vi.mock('../usage/remote-probe-channels', () => ({
  remoteProbeChannels: { acquire: mocks.acquire },
}));
vi.mock('../cli/executable-resolver', () => ({
  resolveCliExecutable: mocks.resolveCliExecutable,
}));
vi.mock('../coder/workspace-service', () => ({
  resolveCoderBinary: () => 'coder',
}));

import { checkEnvironmentHealth } from './health-service';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.dbConfig = { cliHooksEnabled: 'true' };
  mocks.isRemoteAuthFailed.mockReturnValue(false);
});

describe('checkEnvironmentHealth', () => {
  it('inspects an SSH host via the shared probe channel and reports runtimes and CLIs', async () => {
    mocks.getEnvironment.mockReturnValue({
      id: 'ssh-1',
      name: 'Build VM',
      type: 'ssh',
      config: JSON.stringify({ host: 'vm.local', remoteCliHooks: true }),
    });
    const release = vi.fn();
    mocks.acquire.mockReturnValue({
      call: vi.fn().mockResolvedValue({
        op: 'health',
        status: 'ready',
        platform: 'linux',
        arch: 'x64',
        nodeVersion: 'v22.14.0',
        sqliteAvailable: true,
        user: 'dev',
        home: '/home/dev',
        gitVersion: 'git version 2.47.0',
        clis: [
          { id: 'claude', binary: 'claude', found: true, path: '/usr/local/bin/claude', version: '2.1.300' },
          { id: 'antigravity', binary: 'agy', found: true, path: '/usr/local/bin/agy', version: '1.6.7' },
        ],
      }),
      release,
    });

    const report = await checkEnvironmentHealth('ssh-1');
    expect(report).toMatchObject({
      environmentId: 'ssh-1',
      environmentType: 'ssh',
      reachable: true,
      platform: 'linux',
      nodeVersion: 'v22.14.0',
      sqliteAvailable: true,
      gitVersion: 'git version 2.47.0',
      hooksConfigured: true,
    });
    expect(report.clis.find(c => c.id === 'claude')).toMatchObject({ found: true, version: '2.1.300', statusCapability: 'reported' });
    expect(report.clis.find(c => c.id === 'antigravity')).toMatchObject({ found: true, version: '1.6.7', statusCapability: 'reported' });
    expect(report.clis.find(c => c.id === 'codex')).toMatchObject({ found: false });
    expect(release).toHaveBeenCalledOnce();
  });

  it('refuses to send another SSH login when remote auth has already failed', async () => {
    mocks.getEnvironment.mockReturnValue({
      id: 'ssh-bad',
      name: 'Locked VM',
      type: 'ssh',
      config: JSON.stringify({ host: 'vm.local' }),
    });
    mocks.isRemoteAuthFailed.mockReturnValue(true);

    const report = await checkEnvironmentHealth('ssh-bad');
    expect(report.reachable).toBe(false);
    expect(report.remoteAuthFailed).toBe(true);
    expect(mocks.acquire).not.toHaveBeenCalled();
  });

  it('inspects a local environment without throwing even when CLIs are absent', async () => {
    mocks.getEnvironment.mockReturnValue({
      id: 'local',
      name: 'This PC',
      type: 'local',
      config: '{}',
    });

    const report = await checkEnvironmentHealth('local');
    expect(report.reachable).toBe(true);
    expect(report.environmentType).toBe('local');
    expect(report.clis).toHaveLength(6);
  });
});
