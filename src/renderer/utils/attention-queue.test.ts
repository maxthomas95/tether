import { describe, expect, it } from 'vitest';
import type { SessionInfo } from '../../shared/types';
import { attentionQueue, nextInQueue } from './attention-queue';

const session = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({
  id, label: id, environmentId: null, workingDir: '/', createdAt: '', state: 'waiting', statusSource: 'reported', statusSince: 0, ...over,
});
const none = new Set<string>();
const ids = (sessions: SessionInfo[], seen: ReadonlySet<string> = none) => attentionQueue(sessions, seen).map(item => `${item.session.id}:${item.kind}`);

describe('attentionQueue', () => {
  it('puts blocked sessions first and the longest wait first within a kind', () => {
    expect(ids([
      session('done-new', { waitingReason: 'done', statusSince: 30 }),
      session('quiet', { statusSource: 'estimated', statusSince: 1 }),
      session('ask-new', { waitingReason: 'question', statusSince: 20 }),
      session('done-old', { waitingReason: 'done', statusSince: 5 }),
      session('ask-old', { waitingReason: 'permission', statusSince: 10 }),
    ])).toEqual(['ask-old:blocked', 'ask-new:blocked', 'quiet:maybe', 'done-old:finished', 'done-new:finished']);
  });

  it('drops what was seen, except a session that is still blocked', () => {
    const sessions = [session('ask', { waitingReason: 'auth' }), session('done', { waitingReason: 'done' }), session('quiet', { statusSource: 'estimated' })];
    expect(ids(sessions, new Set(['ask', 'done', 'quiet']))).toEqual(['ask:blocked']);
  });

  it('leaves out parked, working, ended and empty-prompt sessions', () => {
    expect(ids([
      session('parked', { waitingReason: 'permission', parked: true }),
      session('working', { state: 'running' }),
      session('ended', { state: 'dead' }),
      session('prompt', { waitingReason: 'idle' }),
    ])).toEqual([]);
  });

  it('counts an always-on session only when it is blocked', () => {
    expect(ids([session('a', { alwaysOnId: 'x', waitingReason: 'done' }), session('b', { alwaysOnId: 'y', waitingReason: 'permission' })])).toEqual(['b:blocked']);
  });
});

describe('nextInQueue', () => {
  const queue = attentionQueue(['a', 'b', 'c'].map((id, index) => session(id, { waitingReason: 'permission', statusSince: index })), none);
  it.each([[null, 'a'], ['elsewhere', 'a'], ['a', 'b'], ['c', 'a']])('goes from %s to %s', (current, next) => {
    expect(nextInQueue(queue, current)).toBe(next);
  });
  it('has nowhere to go when the queue is empty', () => { expect(nextInQueue([], 'a')).toBeNull(); });
});
