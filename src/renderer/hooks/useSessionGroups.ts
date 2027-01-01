import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';
import type { RepoGroupPref, SessionInfo } from '../../shared/types';
import { namedGroupId, namedGroupKey } from '../../shared/session-groups';
import { namedGroupsFor } from '../utils/sidebar-order';

export const MAX_GROUP_NAME_LENGTH = 80;

export interface MoveToGroupTarget { environmentId: string; sessionId: string }

/** Create, fill and remove the named sidebar groups. Name, pin and order live in the shared group prefs. */
export function useSessionGroups(
  sessions: SessionInfo[],
  prefs: RepoGroupPref[],
  setPrefs: Dispatch<SetStateAction<RepoGroupPref[]>>,
  notifyError: (title: string, error: unknown) => void,
) {
  const [moveTarget, setMoveTarget] = useState<MoveToGroupTarget | null>(null);
  const closeMove = useCallback(() => setMoveTarget(null), []);

  const savePrefs = useCallback(async (environmentId: string, updated: RepoGroupPref[]) => {
    await window.electronAPI.repoGroup.setPrefs(environmentId, updated);
    setPrefs(previous => [...previous.filter(pref => pref.environmentId !== environmentId), ...updated]);
  }, [setPrefs]);

  /** Main publishes the new group over session.onUpdated. A null group returns the session to its folder. */
  const moveSession = useCallback(async (sessionId: string, groupId: string | null): Promise<boolean> => {
    try {
      await window.electronAPI.session.setGroup(sessionId, groupId);
      return true;
    } catch (error) {
      notifyError('Failed to move session', error);
      return false;
    }
  }, [notifyError]);

  /** A name already used in this environment means that group, not a second one. */
  const moveToNewGroup = useCallback(async (environmentId: string, sessionId: string, rawName: string): Promise<boolean> => {
    const name = rawName.trim().slice(0, MAX_GROUP_NAME_LENGTH);
    if (!name) return false;
    const existing = namedGroupsFor(environmentId, prefs).find(group => group.name.toLowerCase() === name.toLowerCase());
    if (existing) return moveSession(sessionId, existing.id);
    const id = crypto.randomUUID();
    try {
      await savePrefs(environmentId, [
        ...prefs.filter(pref => pref.environmentId === environmentId),
        { environmentId, workingDir: namedGroupKey(id), pinned: false, displayName: name },
      ]);
    } catch (error) {
      notifyError('Failed to create group', error);
      return false;
    }
    return moveSession(sessionId, id);
  }, [prefs, savePrefs, moveSession, notifyError]);

  /** Sessions stay open and go back under their folders; only then is the group forgotten. */
  const removeGroup = useCallback(async (environmentId: string, groupKey: string) => {
    const groupId = namedGroupId(groupKey);
    if (!groupId) return;
    for (const session of sessions.filter(candidate => candidate.groupId === groupId)) {
      if (!await moveSession(session.id, null)) return;
    }
    try {
      await savePrefs(environmentId, prefs.filter(pref => pref.environmentId === environmentId && pref.workingDir !== groupKey));
    } catch (error) {
      notifyError('Failed to remove group', error);
    }
  }, [sessions, prefs, moveSession, savePrefs, notifyError]);

  return { moveTarget, openMove: setMoveTarget, closeMove, moveSession, moveToNewGroup, removeGroup };
}
