import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import type { EnvironmentInfo } from '../../shared/types';
import type { LayoutNode } from '../../shared/layout-types';
import type { ConfirmOptions } from '../components/ConfirmDialog';
import type { TerminalManagerAPI } from './useTerminalManager';
import { findLeaf } from '../lib/layout-tree';
import {
  type BroadcastSessionLike,
  getBroadcastSessionIds,
  getDistinctBroadcastEnvironmentIds,
  getBroadcastPaneIds,
  isBroadcastableSession,
  wouldAddingSessionCrossBroadcastEnvironments,
} from '../lib/broadcast-targets';

interface Options {
  root: LayoutNode | null;
  enabled: boolean;
  sessions: readonly BroadcastSessionLike[];
  environments: readonly Pick<EnvironmentInfo, 'id' | 'name' | 'type'>[];
  confirmDialog: (options: ConfirmOptions) => Promise<{ confirmed: boolean }>;
  termManager: Pick<TerminalManagerAPI, 'setBroadcastTargets'>;
}

export function useBroadcastTargets({ root, enabled, sessions, environments, confirmDialog, termManager }: Options) {
  const [selectedBroadcastIds, setSelectedBroadcastIds] = useState<Set<string>>(new Set());
  // Consent follows the session. Reusing a split slot must never add a new recipient.
  const broadcastSessionIds = useMemo(
    () => !enabled ? []
      : getBroadcastSessionIds(root, selectedBroadcastIds, sessions),
    [root, selectedBroadcastIds, sessions, enabled],
  );
  const broadcastPaneIds = useMemo(
    () => getBroadcastPaneIds(root, new Set(broadcastSessionIds)),
    [root, broadcastSessionIds],
  );
  const broadcastActive = broadcastSessionIds.length > 1;
  // A session with no environment runs on the local one; compare them as equal.
  const localEnvironmentId = useMemo(
    () => environments.find(environment => environment.type === 'local')?.id ?? null,
    [environments],
  );
  const broadcastTargetEnvironmentIds = useMemo(() => {
    const sessionsById = new Map(sessions.map(session => [session.id, session]));
    return getDistinctBroadcastEnvironmentIds(
      broadcastSessionIds.flatMap(sessionId => {
        const session = sessionsById.get(sessionId);
        return session ? [{ environmentId: session.environmentId ?? localEnvironmentId }] : [];
      }),
    );
  }, [broadcastSessionIds, sessions, localEnvironmentId]);

  useLayoutEffect(() => {
    termManager.setBroadcastTargets(broadcastActive ? broadcastSessionIds : []);
    if (broadcastSessionIds.length !== selectedBroadcastIds.size) {
      setSelectedBroadcastIds(new Set(broadcastSessionIds));
    }
  }, [broadcastActive, broadcastSessionIds, selectedBroadcastIds, termManager]);

  const handleToggleBroadcastTarget = useCallback(async (paneId: string) => {
    if (!enabled) return;
    const sessionId = root ? findLeaf(root, paneId)?.sessionId : null;
    const session = sessionId ? sessions.find(candidate => candidate.id === sessionId) : undefined;
    if (!session || !isBroadcastableSession(session)) return;
    if (selectedBroadcastIds.has(session.id)) {
      setSelectedBroadcastIds(prev => {
        const next = new Set(prev);
        next.delete(session.id);
        return next;
      });
      return;
    }

    const sessionEnvironmentId = session.environmentId ?? localEnvironmentId;
    if (wouldAddingSessionCrossBroadcastEnvironments(broadcastTargetEnvironmentIds, { environmentId: sessionEnvironmentId })) {
      const environmentName = (environmentId: string | null) => {
        if (environmentId === null) return environments.find(environment => environment.type === 'local')?.name ?? 'Local';
        return environments.find(environment => environment.id === environmentId)?.name ?? 'Unknown environment';
      };
      const environmentNames = Array.from(new Set([
        ...broadcastTargetEnvironmentIds,
        sessionEnvironmentId,
      ].map(environmentName)));
      const result = await confirmDialog({
        title: 'Broadcast across environments?',
        message: `Input will be sent to sessions on different machines: ${environmentNames.join(', ')}.\n\nContinue?`,
        confirmLabel: 'Broadcast input',
        cancelLabel: 'Cancel',
      });
      if (!result.confirmed) return;
    }

    // Ignore a stale confirmation if the selected recipients changed while it was open.
    setSelectedBroadcastIds(prev => prev === selectedBroadcastIds ? new Set(prev).add(session.id) : prev);
  }, [enabled, selectedBroadcastIds, broadcastTargetEnvironmentIds, confirmDialog, environments, root, localEnvironmentId, sessions]);

  const handleClearBroadcastTargets = useCallback(() => {
    setSelectedBroadcastIds(prev => prev.size === 0 ? prev : new Set());
  }, []);

  return { broadcastPaneIds, broadcastSessionIds, broadcastActive, handleToggleBroadcastTarget, handleClearBroadcastTargets };
}
