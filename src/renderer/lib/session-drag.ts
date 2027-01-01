import type { SessionInfo } from '../../shared/types';
import { namedGroupId, sidebarGroupKey } from '../../shared/session-groups';

/** Carried by session-row drags that may reorder rows or change group. */
export const SESSION_REORDER_TYPE = 'application/tether-session-reorder';

type DraggedSession = Pick<SessionInfo, 'id' | 'environmentId' | 'workingDir' | 'groupId' | 'alwaysOnId'>;

/**
 * The session row being dragged. Set on dragstart and cleared on dragend.
 * dataTransfer's payload is not readable until drop, and drop targets need to
 * know during dragover whether the session may land on them.
 */
let dragged: DraggedSession | null = null;

export function setDraggedSession(session: DraggedSession | null): void {
  dragged = session;
}

/**
 * The dragged session, if it may be listed under this group: any named group
 * in its own environment, or the group for its own folder.
 */
export function draggedSessionFor(isSameEnvironment: (environmentId: string | null) => boolean, groupKey: string): DraggedSession | null {
  if (!dragged || dragged.alwaysOnId || !isSameEnvironment(dragged.environmentId ?? null)) return null;
  return namedGroupId(groupKey) !== undefined || dragged.workingDir === groupKey ? dragged : null;
}

export function isInGroup(session: DraggedSession, groupKey: string): boolean {
  return sidebarGroupKey(session) === groupKey;
}
