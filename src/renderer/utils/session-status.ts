import type { SessionInfo, SessionState, WaitingReason } from '../../shared/types';
import { isBlockedReason, statusPhase } from '../../shared/waiting-reason';

const REASON_TEXT: Partial<Record<WaitingReason, string>> = {
  permission: 'Needs permission',
  question: 'Asks a question',
  auth: 'Needs you to sign in',
  error: 'Stopped on an error',
};

/** What asks for the user: a session that cannot go on, one that may be stuck, or finished work they have not seen. */
export type Attention = 'blocked' | 'maybe' | 'finished';

type StatusFields = Pick<SessionInfo, 'state' | 'waitingReason' | 'statusSource' | 'parked' | 'alwaysOnId' | 'statusDetail' | 'detached'>;

export function attentionFor(session: StatusFields, seen: boolean): Attention | null {
  if (session.parked) return null;
  const phase = statusPhase(session);
  if (phase === 'blocked') return 'blocked';
  // An always-on session rests at its prompt between messages, so that is never news.
  if (seen || session.alwaysOnId) return null;
  if (phase === 'done') return 'finished';
  // Silence from a CLI that does not report its status: done, or stuck on a question.
  return phase === 'rest' && session.statusSource === 'estimated' ? 'maybe' : null;
}

/** How a session's status is shown, the same way everywhere. */
export interface StatusLook {
  dotClass: string;
  text: string;
  /** For screen readers. */
  label: string;
  title?: string;
  attention: Attention | null;
}

/** `seen` is whether the user has looked at the session since this status began. */
export function statusLook(session: StatusFields, seen = true): StatusLook {
  const { state, parked, waitingReason, statusSource, statusDetail } = session;
  if (isEndedState(state)) {
    const ended = session.detached ? DETACHED_STATUS : ENDED_STATUS[state];
    return { ...ended, text: parked ? `Parked · ${ended.text}` : ended.text, attention: null };
  }
  if (parked) {
    return {
      dotClass: 'parked', text: 'Parked', label: 'Status: parked', attention: null,
      title: 'This terminal stays live with alerts off. Use the session menu to unpark.',
    };
  }
  if (state === 'running' || state === 'starting') {
    const text = state === 'starting' ? 'Starting' : 'Working';
    return { dotClass: 'running', text, label: `Status: ${text.toLowerCase()}`, attention: null };
  }
  const attention = attentionFor(session, seen);
  if (attention === 'blocked') {
    const text = REASON_TEXT[waitingReason!] ?? 'Needs you';
    return {
      dotClass: waitingReason === 'question' ? 'question' : 'blocked', text, label: `Status: ${text.toLowerCase()}`, attention,
      title: statusDetail ? `${text}: ${statusDetail}` : `${text}. Switch in to respond.`,
    };
  }
  if (attention === 'finished') {
    return { dotClass: 'finished', text: 'Finished', label: 'Status: finished, not seen yet', attention };
  }
  if (attention === 'maybe') {
    return {
      dotClass: 'waiting', text: 'Possibly waiting', label: 'Status: possibly waiting, not seen yet', attention,
      title: 'This CLI does not report its status. It went quiet, so it finished or needs you.',
    };
  }
  const maybeWaiting = state === 'waiting' && statusSource === 'estimated';
  return { dotClass: 'idle', text: maybeWaiting ? 'Possibly waiting' : 'Idle', label: 'Status: idle', attention: null };
}

/** A short age such as "now", "4m", "2h" or "3d". */
export function formatAge(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/** Sidebar activity counts exclude parked sessions, even if a hook reports a wait. */
export function isSessionActive(session: Pick<SessionInfo, 'state' | 'parked'>): boolean {
  return !session.parked && (session.state === 'running' || session.state === 'waiting');
}

/**
 * How an ended session is presented. A clean stop and a failure are different
 * events: `stopped` is dim gray, `dead` (non-zero exit or transport failure)
 * is red, and each has its own spoken label.
 */
/** Its terminal is gone, but the session goes on without Tether. */
export const DETACHED_STATUS = {
  dotClass: 'stopped', text: 'In background', label: 'Status: still running in the background',
  title: 'This session keeps running, but Tether is not showing it. Restart it to see it again.',
} as const;

export const ENDED_STATUS = {
  stopped: { dotClass: 'stopped', text: 'Stopped', label: 'Status: stopped' },
  dead: { dotClass: 'dead', text: 'Failed', label: 'Status: failed (exited with an error)' },
} as const;

export type EndedState = keyof typeof ENDED_STATUS;

/** The session's process has ended, cleanly or not. */
export function isEndedState(state: SessionState | undefined): state is EndedState {
  return state === 'stopped' || state === 'dead';
}

/**
 * Stopping this session would interrupt something: a turn in flight, or a
 * prompt the CLI is blocked on. A session idling at its prompt can
 * be stopped and resumed without loss.
 */
export function isSessionWorking(session: { state: SessionState; waitingReason?: WaitingReason }): boolean {
  if (session.state === 'starting' || session.state === 'running') return true;
  return session.state === 'waiting' && isBlockedReason(session.waitingReason);
}
