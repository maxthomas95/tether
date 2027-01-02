import type { EnvironmentInfo, SessionInfo } from '../../shared/types';
import { isEndedState } from './session-status';

export interface SendOnceSnippet {
  id: string;
  label: string;
  text: string;
}

export const SEND_ONCE_SNIPPETS: readonly SendOnceSnippet[] = [
  {
    id: 'wrap-up',
    label: 'Status wrap-up',
    text: 'Please summarize your current progress, open blockers, and uncommitted changes without editing any files.',
  },
  {
    id: 'run-tests',
    label: 'Run tests only',
    text: 'Run the test suite and report any failures without modifying code.',
  },
  {
    id: 'review-diff',
    label: 'Review diff',
    text: 'Stop editing and review your current diff for bugs, edge cases, or security regressions.',
  },
];

export interface ClassifiedSendOnceTarget {
  session: SessionInfo;
  environmentName: string;
  ready: boolean;
  reason: string;
}

export function classifySendOnceTarget(
  session: SessionInfo,
  environments: ReadonlyMap<string, EnvironmentInfo>,
): ClassifiedSendOnceTarget {
  const env = session.environmentId ? environments.get(session.environmentId) : undefined;
  const environmentName = env?.name ?? 'Local';

  if (isEndedState(session.state)) {
    return { session, environmentName, ready: false, reason: 'Session has ended — skipped' };
  }
  if (session.parked) {
    return { session, environmentName, ready: false, reason: 'Session is parked — unpark to send' };
  }
  if (session.waitingReason === 'permission') {
    return { session, environmentName, ready: false, reason: 'Blocked waiting for permission approval — skipped for safety' };
  }
  if (session.waitingReason === 'question') {
    return { session, environmentName, ready: false, reason: 'Blocked waiting for an answer — skipped for safety' };
  }
  if (session.waitingReason === 'auth') {
    return { session, environmentName, ready: false, reason: 'Blocked waiting for sign-in — skipped for safety' };
  }
  if (session.waitingReason === 'error') {
    return { session, environmentName, ready: false, reason: 'Stopped on an error — inspect before sending' };
  }
  if (session.waitingReason === 'done') {
    return { session, environmentName, ready: true, reason: 'Finished last turn' };
  }
  if (session.state === 'waiting') {
    return { session, environmentName, ready: true, reason: 'Possibly waiting at prompt' };
  }
  if (session.state === 'running' || session.state === 'starting') {
    return { session, environmentName, ready: true, reason: 'Currently working (will queue input)' };
  }
  return { session, environmentName, ready: true, reason: 'Idle at prompt' };
}

/** Bracketed paste keeps multi-line prompts intact without triggering accidental mid-prompt submits. */
export function encodeSendOncePaste(text: string): string {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (normalized.includes('\n')) {
    return `\x1b[200~${normalized}\x1b[201~`;
  }
  return normalized;
}
