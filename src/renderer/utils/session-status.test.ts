import { describe, expect, it } from 'vitest';
import { ENDED_STATUS, attentionFor, formatAge, isEndedState, isSessionActive, isSessionWorking, statusLook } from './session-status';

describe('ended session presentation', () => {
  it('keeps a clean stop and a failure distinct', () => {
    expect(ENDED_STATUS.stopped.dotClass).not.toBe(ENDED_STATUS.dead.dotClass);
    expect(ENDED_STATUS.stopped.text).not.toBe(ENDED_STATUS.dead.text);
    expect(ENDED_STATUS.stopped.label).not.toBe(ENDED_STATUS.dead.label);
  });

  it('shows one that goes on without Tether as neither stopped nor failed', () => {
    for (const state of ['stopped', 'dead'] as const) {
      expect(statusLook({ state, detached: true })).toMatchObject({ text: 'In background', dotClass: 'stopped', attention: null });
    }
  });

  it('recognizes only stopped and dead as ended', () => {
    expect(isEndedState('stopped')).toBe(true);
    expect(isEndedState('dead')).toBe(true);
    for (const state of ['starting', 'running', 'waiting', 'idle', undefined] as const) {
      expect(isEndedState(state)).toBe(false);
    }
  });
});

describe('isSessionWorking', () => {
  it('keeps parked work out of active counts without bypassing stop confirmation', () => {
    for (const state of ['running', 'waiting'] as const) {
      const session = { state, waitingReason: 'permission' as const, parked: true };
      expect(isSessionActive(session)).toBe(false);
      expect(isSessionWorking(session)).toBe(true);
      expect(statusLook(session).dotClass).toBe('parked');
    }
    expect(statusLook({ state: 'dead', parked: true })).toMatchObject({ dotClass: 'dead', text: 'Parked · Failed' });
    expect(statusLook({ state: 'stopped', parked: true }).dotClass).toBe('stopped');
  });

  it('is true while a turn is in flight or a permission prompt is open', () => {
    expect(isSessionWorking({ state: 'starting' })).toBe(true);
    expect(isSessionWorking({ state: 'running' })).toBe(true);
    expect(isSessionWorking({ state: 'waiting', waitingReason: 'permission' })).toBe(true);
  });

  it('is false for a session resting at its prompt or already ended', () => {
    expect(isSessionWorking({ state: 'waiting', waitingReason: 'idle' })).toBe(false);
    expect(isSessionWorking({ state: 'waiting' })).toBe(false);
    expect(isSessionWorking({ state: 'idle' })).toBe(false);
    expect(isSessionWorking({ state: 'stopped' })).toBe(false);
    expect(isSessionWorking({ state: 'dead' })).toBe(false);
  });
});

describe('statusLook', () => {
  const look = (session: Parameters<typeof statusLook>[0], seen?: boolean) => {
    const { dotClass, text, attention } = statusLook(session, seen);
    return [dotClass, text, attention];
  };

  it('calls out a blocked session whether or not it was seen, in the words of its CLI', () => {
    expect(look({ state: 'waiting', waitingReason: 'permission' })).toEqual(['blocked', 'Needs permission', 'blocked']);
    expect(look({ state: 'waiting', waitingReason: 'question' }, false)).toEqual(['question', 'Asks a question', 'blocked']);
    expect(statusLook({ state: 'waiting', waitingReason: 'permission', statusDetail: 'approve Bash: ls' }).title).toBe('Needs permission: approve Bash: ls');
  });

  it('shows finished work until it is seen, then a quiet row', () => {
    expect(look({ state: 'waiting', waitingReason: 'done' }, false)).toEqual(['finished', 'Finished', 'finished']);
    expect(look({ state: 'waiting', waitingReason: 'done' }, true)).toEqual(['idle', 'Idle', null]);
  });

  it('does not call an empty prompt news, and is honest about a guess', () => {
    expect(look({ state: 'waiting', waitingReason: 'idle', statusSource: 'reported' }, false)).toEqual(['idle', 'Idle', null]);
    expect(look({ state: 'waiting', statusSource: 'estimated' }, false)).toEqual(['waiting', 'Possibly waiting', 'maybe']);
    expect(look({ state: 'idle', statusSource: 'estimated' }, true)).toEqual(['idle', 'Idle', null]);
  });

  it('keeps an always-on session quiet at its prompt', () => {
    expect(attentionFor({ state: 'waiting', waitingReason: 'done', alwaysOnId: 'a' }, false)).toBeNull();
    expect(attentionFor({ state: 'waiting', waitingReason: 'auth', alwaysOnId: 'a' }, false)).toBe('blocked');
  });
});

it('formats ages', () => {
  const minute = 60_000;
  expect([0, 59_999, minute, 59 * minute, 60 * minute, 47 * 60 * minute, 48 * 60 * minute].map(formatAge)).toEqual(['now', 'now', '1m', '59m', '1h', '1d', '2d']);
});
