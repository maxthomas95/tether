import { describe, expect, it } from 'vitest';
import type { EnvironmentInfo, SessionInfo } from '../../shared/types';
import { classifySendOnceTarget, encodeSendOncePaste } from './send-once';

const envs = new Map<string, EnvironmentInfo>([
  ['ssh-1', { id: 'ssh-1', name: 'Build VM', type: 'ssh', config: {}, envVars: {}, sessionCount: 1 }],
]);

const makeSession = (over: Partial<SessionInfo> = {}): SessionInfo => ({
  id: 's1',
  environmentId: null,
  label: 'tether',
  workingDir: '/repo',
  state: 'idle',
  createdAt: '2027-01-01T00:00:00.000Z',
  ...over,
});

describe('send-once utils', () => {
  it('marks blocked permission, question, auth, error, parked, and ended sessions as guarded', () => {
    expect(classifySendOnceTarget(makeSession({ state: 'waiting', waitingReason: 'permission' }), envs).ready).toBe(false);
    expect(classifySendOnceTarget(makeSession({ state: 'waiting', waitingReason: 'question' }), envs).ready).toBe(false);
    expect(classifySendOnceTarget(makeSession({ state: 'waiting', waitingReason: 'auth' }), envs).ready).toBe(false);
    expect(classifySendOnceTarget(makeSession({ state: 'waiting', waitingReason: 'error' }), envs).ready).toBe(false);
    expect(classifySendOnceTarget(makeSession({ state: 'idle', parked: true }), envs).ready).toBe(false);
    expect(classifySendOnceTarget(makeSession({ state: 'stopped' }), envs).ready).toBe(false);
    expect(classifySendOnceTarget(makeSession({ state: 'dead' }), envs).ready).toBe(false);
  });

  it('allows live idle, done, and running sessions and resolves environment names', () => {
    expect(classifySendOnceTarget(makeSession({ state: 'idle' }), envs)).toMatchObject({ ready: true, environmentName: 'Local' });
    expect(classifySendOnceTarget(makeSession({ state: 'waiting', waitingReason: 'done', environmentId: 'ssh-1' }), envs)).toMatchObject({ ready: true, environmentName: 'Build VM' });
    expect(classifySendOnceTarget(makeSession({ state: 'running' }), envs).ready).toBe(true);
  });

  it('wraps multi-line prompts in bracketed paste and leaves single-line prompts plain', () => {
    expect(encodeSendOncePaste('run tests')).toBe('run tests');
    expect(encodeSendOncePaste('line 1\r\nline 2')).toBe('\x1b[200~line 1\nline 2\x1b[201~');
  });
});
