import type { SavedSession, SessionInfo } from '../../shared/types';

interface RestoreCallbacks {
  isMounted(): boolean;
  onReady(): void;
  onError(error: unknown): void;
}

/** Open workspace persistence only after initialization has safely completed. */
export async function initializeWorkspace(restore: () => Promise<void>, callbacks: RestoreCallbacks): Promise<void> {
  try {
    await restore();
  } catch (error) {
    if (callbacks.isMounted()) callbacks.onError(error);
    return;
  }
  if (callbacks.isMounted()) callbacks.onReady();
}

/** Resolve saved slots before assigning lookalike rows to a different conversation on reload. */
export function reconnectWorkspace(saved: SavedSession[], live: SessionInfo[], localId?: string) {
  const remaining = new Set(live);
  const slots: Array<SessionInfo | null> = saved.map(() => null);
  const nativeId = (row: SavedSession | SessionInfo) => row.toolSessionId || row.claudeSessionId;
  // Reserve exact matches first, even if an earlier row has the same folder and label.
  for (const exact of [true, false]) {
    saved.forEach((row, index) => {
      if (row.restorePending || slots[index]) return;
      const found = live.find(candidate => {
        if (!remaining.has(candidate) || candidate.workingDir !== row.workingDir) return false;
        if ((candidate.environmentId ?? localId) !== (row.environmentId ?? localId)) return false;
        if ((candidate.cliTool ?? 'claude') !== (row.cliTool ?? 'claude')) return false;
        if (exact) return !!nativeId(row) && nativeId(candidate) === nativeId(row);
        return candidate.label === row.label && (!nativeId(row) || !nativeId(candidate));
      });
      if (found) {
        slots[index] = found;
        remaining.delete(found);
      }
    });
  }
  return {
    slotIds: slots.map(row => row?.id ?? null),
    orderedSessions: [...slots.filter((row): row is SessionInfo => !!row), ...remaining],
  };
}
