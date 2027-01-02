import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreateSessionOptions, SessionState } from '../../shared/types';
import type { Session, SessionLifecycleObserver } from '../session/session-manager';

const electronState = vi.hoisted(() => {
  const nodeFs = require('node:fs') as typeof import('node:fs');
  const nodeOs = require('node:os') as typeof import('node:os');
  const nodePath = require('node:path') as typeof import('node:path');
  return { userData: nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'tether-always-on-')) };
});
vi.mock('electron', () => ({
  app: { getPath: () => electronState.userData, getVersion: () => '0.0.0' },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from([...value].reverse().join(''), 'utf8'),
    decryptString: (value: Buffer) => [...value.toString('utf8')].reverse().join(''),
  },
}));

vi.mock('../logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }));

import { closeDb, getDb } from '../db/database';
import { pruneLaunchSnapshots } from '../session/launch-snapshots';
import { AlwaysOnService } from './service';
import { normalizeAlwaysOnSessions } from './normalize';

interface FakeSession { id: string; state: SessionState; alwaysOnId?: string; toolSessionId: string | null; resumed: boolean; resumeOutcome?: string }

function setup() {
  let observer: SessionLifecycleObserver = {};
  const live = new Map<string, FakeSession>();
  const launched: CreateSessionOptions[] = [];
  const setState = (session: FakeSession, state: SessionState) => {
    session.state = state;
    observer.onStateChanged?.(session as unknown as Session);
  };
  const launch = vi.fn(async (opts: CreateSessionOptions) => {
    launched.push(opts);
    const id = `s${launched.length}`;
    const session: FakeSession = {
      id, state: 'running', alwaysOnId: opts.alwaysOnId,
      toolSessionId: opts.resumeToolSessionId ?? `native-${launched.length}`, resumed: !!opts.resumeToolSessionId,
    };
    live.set(id, session);
    return { ...session, toInfo: () => ({ id, label: opts.label }) } as unknown as Session;
  });
  const manager = {
    addLifecycleObserver: (next: SessionLifecycleObserver) => { observer = next; return () => { observer = {}; }; },
    getSession: (id: string) => live.get(id) as unknown as Session,
    removeSession: vi.fn((id: string) => { if (live.delete(id)) observer.onRemoved?.(id); return Promise.resolve(); }),
    renameSession: vi.fn(),
    stopSession: vi.fn(async (id: string) => { setState(live.get(id)!, 'stopped'); }),
  };
  const onSession = vi.fn();
  const service = new AlwaysOnService({ manager, launch, onChanged: vi.fn(), onSession });
  return { service, launch, launched, manager, onSession, live, end: (id: string, state: SessionState) => setState(live.get(id)!, state) };
}

const worker = { name: 'PC Worker', reachable: true, launch: { workingDir: 'C:/repo', cliArgs: ['--model opus'], env: { TOKEN: 'secret' } } };

beforeEach(() => {
  fs.mkdirSync(electronState.userData, { recursive: true });
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  closeDb();
  fs.rmSync(electronState.userData, { recursive: true, force: true });
});

describe('always-on sessions', () => {
  it('saves the launch settings encrypted and adds the messaging flags at launch', async () => {
    const { service, launched } = setup();
    await service.create(worker);
    expect(launched[0]).toMatchObject({
      label: 'PC Worker', env: { TOKEN: 'secret' },
      cliArgs: ['--model opus', '--name PC-Worker', '--remote-control PC-Worker'],
    });
    expect(JSON.stringify(getDb())).not.toContain('secret');
    expect(pruneLaunchSnapshots()).toBe(0);
    expect(service.list()).toEqual([expect.objectContaining({ status: 'running', sessionId: 's1' })]);
  });

  it('runs any CLI, but only offers messaging to Claude Code', async () => {
    const { service, launched } = setup();
    await service.create({ name: 'watcher', reachable: true, launch: { workingDir: '/repo', cliTool: 'codex' } });
    expect(launched[0].cliArgs).toEqual([]);
    expect(service.list()[0].reachable).toBe(false);
  });

  it('refuses names that would share a row or an address', async () => {
    const { service } = setup();
    await service.create(worker);
    await expect(service.create({ ...worker, reachable: false, name: 'pc worker' })).rejects.toThrow('already exists');
    await expect(service.create({ ...worker, name: 'pc-worker' })).rejects.toThrow('already exists');
    await expect(service.create({ ...worker, name: '---' })).rejects.toThrow('letter or number');
    expect(service.list()).toHaveLength(1);
  });

  it('keeps nothing when a new one cannot start', async () => {
    const { service, launch } = setup();
    launch.mockRejectedValueOnce(new Error('claude was not found'));
    await expect(service.create(worker)).rejects.toThrow('claude was not found');
    expect(service.list()).toEqual([]);
  });

  it('starts everything once per app launch, with a new conversation', async () => {
    const first = setup();
    await first.service.create(worker);
    first.service.dispose();

    const next = setup();
    await next.service.startAll();
    await next.service.startAll();
    expect(next.launch).toHaveBeenCalledTimes(1);
    expect(next.launched[0].resumeToolSessionId).toBeUndefined();
  });

  it('resumes the same conversation after a crash and replaces the ended session', async () => {
    const { service, launched, manager, onSession, end } = setup();
    await service.create(worker);
    await vi.advanceTimersByTimeAsync(60_000);
    end('s1', 'dead');
    expect(service.list()[0].status).toBe('retrying');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(launched[1].resumeToolSessionId).toBe('native-1');
    expect(onSession).toHaveBeenLastCalledWith(expect.objectContaining({ id: 's2' }), 's1');
    expect(manager.removeSession).toHaveBeenCalledWith('s1');
    expect(service.list()[0]).toMatchObject({ status: 'running', sessionId: 's2' });

    // The resumed conversation fails at once, so the next try starts a new one.
    end('s2', 'dead');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(launched[2].resumeToolSessionId).toBeUndefined();
  });

  it('gives up on a session that keeps crashing, until the user starts it', async () => {
    const { service, launched, end } = setup();
    await service.create(worker);
    for (let crash = 1; crash <= 6; crash++) {
      end(`s${crash}`, 'dead');
      await vi.advanceTimersByTimeAsync(300_000 - 1);
      await vi.advanceTimersByTimeAsync(1);
      // Each run ends right after it starts, so none counts as healthy.
      if (service.list()[0].status === 'failed') break;
      vi.setSystemTime(Date.now() - 300_000);
    }
    expect(service.list()[0].status).toBe('failed');
    const attempts = launched.length;
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(launched).toHaveLength(attempts);
    await service.start(service.list()[0].id);
    expect(service.list()[0].status).toBe('running');
  });

  it('leaves a session the user stopped alone, and picks its conversation up on Start', async () => {
    const { service, launched } = setup();
    await service.create(worker);
    await service.stop(service.list()[0].id);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(service.list()[0].status).toBe('stopped');
    expect(launched).toHaveLength(1);
    await service.start(service.list()[0].id);
    expect(launched[1].resumeToolSessionId).toBe('native-1');
  });

  it('keeps trying a remote machine it cannot reach, but not a refused sign-in', async () => {
    const { service, launch } = setup();
    getDb().environments.push({ id: 'vm', name: 'VM', type: 'ssh', config: '{}', env_vars: '{}' } as never);
    await service.create({ ...worker, launch: { workingDir: '/repo', environmentId: 'vm' } });
    const { id } = service.list()[0];
    await service.stop(id);

    launch.mockRejectedValue(new Error('connect ETIMEDOUT'));
    await service.start(id);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(service.list()[0].status).toBe('retrying');

    launch.mockRejectedValue(new Error('All configured authentication methods failed'));
    await vi.advanceTimersByTimeAsync(300_000);
    expect(service.list()[0].status).toBe('failed');
  });

  it('discards a session whose start was overtaken by a stop', async () => {
    const { service, launch, manager } = setup();
    await service.create(worker);
    const { id } = service.list()[0];
    await service.stop(id);
    const settle = launch.getMockImplementation()!;
    let release = () => {};
    launch.mockImplementationOnce(async opts => { await new Promise<void>(resolve => { release = resolve; }); return settle(opts); });
    const starting = service.start(id);
    await service.stop(id);
    release();
    await expect(starting).resolves.toBeNull();
    expect(manager.removeSession).toHaveBeenLastCalledWith('s2');
    expect(service.list()[0]).toMatchObject({ status: 'stopped', sessionId: 's1' });
  });

  it('stops restarting once it is disposed or removed', async () => {
    const { service, launched, manager, end } = setup();
    await service.create(worker);
    await service.create({ ...worker, name: 'other' });
    end('s1', 'dead');
    service.remove(service.list()[0].id);
    expect(manager.removeSession).toHaveBeenCalledWith('s1');
    end('s2', 'dead');
    service.dispose();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(launched).toHaveLength(2);
  });

  it('removes the sessions of a deleted environment', async () => {
    const { service } = setup();
    await service.create({ ...worker, launch: { workingDir: '/repo', environmentId: 'vm' } });
    await service.create({ ...worker, name: 'local one' });
    service.removeForEnvironment('vm');
    expect(service.list().map(row => row.name)).toEqual(['local one']);
  });
});

it('drops saved rows that cannot be started', () => {
  const good = { id: 'a', name: 'ok', workingDir: '/repo', cliTool: 'codex', reachable: true, createdAt: '2027-01-01T00:00:00.000Z' };
  const rows = normalizeAlwaysOnSessions([good, good, null, { ...good, id: 'b', name: ' ' }, { ...good, id: 'c', cliTool: 'toString' }, { ...good, id: 'd', cliTool: 'custom' }]);
  expect(rows).toEqual([expect.objectContaining({ id: 'a', reachable: false })]);
  expect(normalizeAlwaysOnSessions(undefined)).toEqual([]);
});
