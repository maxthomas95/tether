import { isBlockedReason } from '../shared/waiting-reason';

/** Sessions that quitting would interrupt. One that keeps running is not among them. */
export function countSessionsInFlight(sessions: Array<{ state: string; waitingReason?: string; backgroundId?: string }>): number {
  return sessions.filter(session => !session.backgroundId && (
    session.state === 'starting'
    || session.state === 'running'
    || (session.state === 'waiting' && isBlockedReason(session.waitingReason))
  )).length;
}

export function shouldConfirmQuit(opts: { configValue: string | undefined; inFlight: number; alreadyConfirmed: boolean }): boolean {
  return opts.configValue !== 'false' && opts.inFlight > 0 && !opts.alreadyConfirmed;
}
