import type { SessionInfo } from '../../shared/types';
import { attentionFor, type Attention } from './session-status';

/**
 * The sessions that ask for the user. The sidebar pill, its list and the
 * keyboard shortcut all use this queue, so they agree on count and order.
 */
export interface AttentionItem {
  session: SessionInfo;
  kind: Attention;
}

const RANK: Record<Attention, number> = { blocked: 0, maybe: 1, finished: 2 };

/** Blocked sessions first, because they cannot go on. Within a kind, the one that has waited longest. */
export function attentionQueue(sessions: readonly SessionInfo[], seenIds: ReadonlySet<string>): AttentionItem[] {
  return sessions
    .flatMap(session => {
      const kind = attentionFor(session, seenIds.has(session.id));
      return kind ? [{ session, kind }] : [];
    })
    .sort((a, b) => RANK[a.kind] - RANK[b.kind] || (a.session.statusSince ?? 0) - (b.session.statusSince ?? 0));
}

/** The session to jump to: the one after the current session in the queue, wrapping around. */
export function nextInQueue(queue: readonly AttentionItem[], currentSessionId: string | null): string | null {
  const index = queue.findIndex(item => item.session.id === currentSessionId);
  return queue.length === 0 ? null : queue[(index + 1) % queue.length].session.id;
}
