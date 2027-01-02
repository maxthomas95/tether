import type { WaitingReason } from './types';

const BLOCKED_REASONS: ReadonlySet<string | undefined> = new Set<WaitingReason>(['permission', 'question', 'auth', 'error']);

/** The session cannot go on until the user does something, unlike one that finished or sits at its prompt. */
export function isBlockedReason(reason: string | undefined): boolean {
  return BLOCKED_REASONS.has(reason);
}
