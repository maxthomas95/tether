import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SessionInfo } from '../../shared/types';

/** Whether the user is in this window. A terminal on screen behind another app has not been seen. */
function useWindowFocused(): boolean {
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const update = () => setFocused(document.hasFocus());
    globalThis.addEventListener('focus', update);
    globalThis.addEventListener('blur', update);
    return () => {
      globalThis.removeEventListener('focus', update);
      globalThis.removeEventListener('blur', update);
    };
  }, []);
  return focused;
}

/**
 * Which sessions the user has looked at since their status last changed. A new
 * status has a new start time, so it is unseen without any bookkeeping.
 */
export function useSeenSessions(sessions: readonly SessionInfo[], visibleIds: ReadonlySet<string>) {
  const focused = useWindowFocused();
  const [seenSince, setSeenSince] = useState<ReadonlyMap<string, number | undefined>>(new Map());

  const markSeen = useCallback((ids: ReadonlySet<string>) => {
    setSeenSince(previous => {
      const fresh = sessions.filter(s => ids.has(s.id) && !(previous.has(s.id) && previous.get(s.id) === s.statusSince));
      if (fresh.length === 0) return previous;
      const open = new Set(sessions.map(s => s.id));
      return new Map([...[...previous].filter(([id]) => open.has(id)), ...fresh.map(s => [s.id, s.statusSince] as const)]);
    });
  }, [sessions]);

  useEffect(() => { if (focused) markSeen(visibleIds); }, [focused, visibleIds, markSeen]);

  const seenIds = useMemo(() => new Set(sessions
    .filter(s => (focused && visibleIds.has(s.id)) || (seenSince.has(s.id) && seenSince.get(s.id) === s.statusSince))
    .map(s => s.id)), [sessions, seenSince, focused, visibleIds]);

  return { seenIds, markSeen };
}
