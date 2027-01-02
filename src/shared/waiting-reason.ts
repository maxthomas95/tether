import type { SessionInfo, WaitingReason } from './types';

const BLOCKED_REASONS: ReadonlySet<string | undefined> = new Set<WaitingReason>(['permission', 'question', 'auth', 'error']);

/** The session cannot go on until the user does something, unlike one that finished or sits at its prompt. */
export function isBlockedReason(reason: string | undefined): boolean {
  return BLOCKED_REASONS.has(reason);
}

/**
 * What the user sees a session doing. Entering another phase is news; other
 * words for the same one, or going quiet at the same prompt, is not.
 */
export type StatusPhase = 'working' | 'blocked' | 'done' | 'rest' | 'ended';

export function statusPhase({ state, waitingReason }: Pick<SessionInfo, 'state' | 'waitingReason'>): StatusPhase {
  if (state === 'starting' || state === 'running') return 'working';
  if (state === 'stopped' || state === 'dead') return 'ended';
  if (isBlockedReason(waitingReason)) return 'blocked';
  return waitingReason === 'done' ? 'done' : 'rest';
}
