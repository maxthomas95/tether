import { useCallback, useEffect, useRef, useState } from 'react';
import type { SavedCanvas } from '../../shared/canvas-types';
import type { SavedWorkspace, SessionInfo, TetherAPI } from '../../shared/types';
import type { NotifyOptions } from '../components/Notifications';
import type { ConfirmOptions } from '../components/ConfirmDialog';

export type SavedWorkspaceSession = Parameters<TetherAPI['workspace']['save']>[0][number];
export interface WorkspaceRestoreFailure { label: string; error: string; saved: SavedWorkspaceSession }
interface RecoveryUI {
  notify: (options: NotifyOptions) => string;
  confirm: (options: ConfirmOptions) => Promise<{ confirmed: boolean; checkboxValue: boolean }>;
}

/** Keep failed restore entries recoverable until the user explicitly forgets them. */
export function useWorkspacePersistence(
  sessions: SessionInfo[],
  activeSessionId: string | null,
  canvas: SavedCanvas | undefined,
  ready: boolean,
  recovery: RecoveryUI,
  split?: SavedWorkspace['split'],
) {
  const [failedSessions, setFailedSessions] = useState<SavedWorkspaceSession[]>([]);
  const { notify, confirm } = recovery;
  type Save = SavedWorkspace & { payload: string };
  const submitted = useRef<Save | null>(null);
  const pendingSave = useRef<Save | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);

  const flushPendingSave = useCallback(function flush() {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const pending = pendingSave.current;
    if (!pending) return;
    pendingSave.current = null;
    submitted.current = pending;
    // Coalesce in-flight duplicates. A late failure cannot overwrite a newer edit.
    const save = async () => {
      await window.electronAPI.workspace.save(pending.sessions, pending.activeIndex, pending.canvas, pending.split);
    };
    void save().catch(() => {
      if (!mounted.current || submitted.current !== pending) return;
      submitted.current = null;
      if (pendingSave.current) return;
      pendingSave.current = pending;
      notify({
        type: 'error', title: 'Could not save workspace',
        message: 'Recent changes may be missing on the next launch. Check available disk space and folder permissions.',
        action: { label: 'Retry', onClick: flush },
      });
    });
  }, [notify]);
  const retainFailedSessions = useCallback((saved: SavedWorkspaceSession[]) => {
    setFailedSessions(saved.map(session => ({ ...session, restorePending: true })));
  }, []);
  const forgetFailedSessions = useCallback(() => setFailedSessions([]), []);
  const forgetAction = useCallback(() => {
    void confirm({
      title: 'Forget failed sessions?',
      message: 'Remove the sessions that failed to restore from the saved workspace? They will no longer be retried on launch.',
      confirmLabel: 'Forget sessions',
      danger: true,
    }).then(result => { if (result.confirmed) forgetFailedSessions(); });
  }, [confirm, forgetFailedSessions]);

  const reportRestoreFailures = useCallback((failures: WorkspaceRestoreFailure[]) => {
    if (!failures.length) return;
    retainFailedSessions(failures.map(failure => failure.saved));
    const first = failures[0];
    notify({
      type: 'error',
      title: failures.length === 1 ? `Failed to restore ${first.label}` : `Failed to restore ${failures.length} sessions`,
      message: `${first.error}. Saved entries will be retried on the next launch.`,
      action: { label: 'Forget failed sessions', onClick: forgetAction },
    });
  }, [notify, retainFailedSessions, forgetAction]);

  const retainPendingRestores = useCallback((saved: SavedWorkspaceSession[]) => {
    const pending = saved.filter(session => session.restorePending);
    if (!pending.length) return;
    retainFailedSessions(pending);
    notify({
      type: 'warning',
      title: `${pending.length} saved sessions awaiting restore`,
      message: 'These entries will be retried on the next app launch.',
      action: { label: 'Forget failed sessions', onClick: forgetAction },
    });
  }, [notify, retainFailedSessions, forgetAction]);

  useEffect(() => {
    if (!ready) return;
    const activeIndex = sessions.findIndex(session => session.id === activeSessionId);
    const current: SavedWorkspaceSession[] = sessions.map(session => ({
      workingDir: session.workingDir,
      label: session.label,
      environmentId: session.environmentId || undefined,
      cliTool: session.cliTool,
      customCliBinary: session.customCliBinary,
      toolSessionId: session.toolSessionId || session.claudeSessionId,
      claudeSessionId: session.claudeSessionId,
      worktreeOf: session.worktreeOf,
      launchSnapshotId: session.launchSnapshotId,
      backgroundId: session.backgroundId,
      // One that still runs in the background is shown again on the next launch.
      stopped: session.state === 'stopped' && !session.detached ? true : undefined,
      parked: session.parked || undefined,
      groupId: session.groupId,
    }));
    // Current sessions stay first so Canvas session indices retain their meaning.
    const savedSessions = [...current, ...failedSessions];
    const savedActiveIndex = Math.max(0, activeIndex);
    const payload = JSON.stringify([savedSessions, savedActiveIndex, canvas, split]);
    if (payload === pendingSave.current?.payload) return;
    if (payload === submitted.current?.payload) {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = null;
      pendingSave.current = null;
      return;
    }

    if (saveTimer.current) clearTimeout(saveTimer.current);
    pendingSave.current = { payload, sessions: savedSessions, activeIndex: savedActiveIndex, canvas, split };
    saveTimer.current = setTimeout(flushPendingSave, 250);
  }, [sessions, activeSessionId, canvas, split, ready, failedSessions, flushPendingSave]);

  useEffect(() => {
    mounted.current = true;
    const flush = () => flushPendingSave();
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      mounted.current = false;
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
      flushPendingSave();
    };
  }, [flushPendingSave]);

  return { retainFailedSessions, forgetFailedSessions, reportRestoreFailures, retainPendingRestores };
}
