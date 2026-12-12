import type { LayoutNode, PaneId } from '../../shared/layout-types';
import type { SessionState } from '../../shared/types';
import { getLeaves } from './layout-tree';

export interface BroadcastSessionLike {
  id: string;
  state: SessionState;
  parked?: boolean;
  environmentId: string | null;
}

export type BroadcastEnvironmentId = string | null;

export function isBroadcastableSession(session: BroadcastSessionLike | undefined): boolean {
  return !!session && !session.parked && session.state !== 'dead' && session.state !== 'stopped';
}

export function getDistinctBroadcastEnvironmentIds(
  targets: ReadonlyArray<Pick<BroadcastSessionLike, 'environmentId'>>,
): BroadcastEnvironmentId[] {
  return Array.from(new Set(targets.map(target => target.environmentId)));
}

export function wouldAddingSessionCrossBroadcastEnvironments(
  targetEnvironmentIds: ReadonlyArray<BroadcastEnvironmentId>,
  session: Pick<BroadcastSessionLike, 'environmentId'>,
): boolean {
  return targetEnvironmentIds.some(environmentId => environmentId !== session.environmentId);
}

export function getBroadcastSessionIds(
  root: LayoutNode | null,
  selectedSessionIds: ReadonlySet<string>,
  sessions: ReadonlyArray<BroadcastSessionLike>,
): string[] {
  if (!root || selectedSessionIds.size === 0) return [];

  const sessionById = new Map(sessions.map(s => [s.id, s]));
  const seen = new Set<string>();
  const out: string[] = [];

  for (const leaf of getLeaves(root)) {
    if (!leaf.sessionId || !selectedSessionIds.has(leaf.sessionId)) continue;
    if (!isBroadcastableSession(sessionById.get(leaf.sessionId))) continue;
    if (seen.has(leaf.sessionId)) continue;
    seen.add(leaf.sessionId);
    out.push(leaf.sessionId);
  }

  return out;
}

export function getBroadcastPaneIds(root: LayoutNode | null, sessionIds: ReadonlySet<string>): Set<PaneId> {
  return new Set(getLeaves(root).filter(leaf => leaf.sessionId && sessionIds.has(leaf.sessionId)).map(leaf => leaf.id));
}
