const MAX_FOCUS_HISTORY = 64;

/**
 * Record the newly focused session at the front of the MRU stack.
 * Returns the original array when nothing changed so React state stays stable.
 */
export function recordSessionFocus(history: readonly string[], sessionId: string | null): readonly string[] {
  if (!sessionId || history[0] === sessionId) return history;
  const next = [sessionId];
  for (const id of history) {
    if (id !== sessionId) next.push(id);
    if (next.length >= MAX_FOCUS_HISTORY) break;
  }
  return next;
}

/** Drop session IDs that are no longer open. */
export function pruneSessionHistory(history: readonly string[], validIds: ReadonlySet<string>): readonly string[] {
  let changed = false;
  for (const id of history) {
    if (!validIds.has(id)) {
      changed = true;
      break;
    }
  }
  return changed ? history.filter(id => validIds.has(id)) : history;
}

/**
 * Return the most recently focused open session other than `currentSessionId`,
 * or null when there is nowhere to jump back to.
 */
export function previousFocusedSession(
  history: readonly string[],
  currentSessionId: string | null,
  validIds: ReadonlySet<string>,
): string | null {
  for (const id of history) {
    if (id !== currentSessionId && validIds.has(id)) return id;
  }
  return null;
}
