import { useCallback, useEffect, useRef, useState } from 'react';
import type { AlwaysOnInfo, CreateAlwaysOnOptions } from '../../shared/always-on';
import type { SessionInfo } from '../../shared/types';
import type { ConfirmOptions } from '../components/ConfirmDialog';
import type { NotifyOptions } from '../components/Notifications';
import { handoffInstructions } from '../utils/always-on';

interface AlwaysOnDeps {
  /** Show a session main started, in the place of the ended one it replaces. */
  adoptSession: (session: SessionInfo, replacedId?: string) => void;
  /** Drop a session main has removed from the panes and lists. */
  forgetSession: (sessionId: string) => void;
  relabelSession: (sessionId: string, label: string) => void;
  openSession: (sessionId: string) => void;
  /** False when a Vault login was needed and declined. */
  ensureVaultLogin: (launch: CreateAlwaysOnOptions['launch']) => Promise<boolean>;
  confirm: (options: ConfirmOptions) => Promise<{ confirmed: boolean }>;
  notify: (options: NotifyOptions) => string;
  notifyError: (title: string, error: unknown) => void;
}

/** The always-on list as main reports it, plus the actions the sidebar offers. */
export function useAlwaysOn(deps: AlwaysOnDeps) {
  const [rows, setRows] = useState<AlwaysOnInfo[]>([]);
  const depsRef = useRef(deps);
  depsRef.current = deps;
  const rowsRef = useRef<AlwaysOnInfo[]>([]);
  /** The New Session dialog reports its own failure, so the row it made must not. */
  const creating = useRef(false);

  const start = useCallback(async (id: string, open = false) => {
    try {
      const session = await window.electronAPI.alwaysOn.start(id);
      if (session && open) depsRef.current.openSession(session.id);
    } catch (err) {
      depsRef.current.notifyError('Could not start the always-on session', err);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    const apply = (next: AlwaysOnInfo[]) => {
      for (const row of next) {
        const before = rowsRef.current.find(candidate => candidate.id === row.id);
        if (row.status !== 'failed' || !before || before.status === 'failed' || creating.current) continue;
        depsRef.current.notify({
          type: 'error',
          title: `${row.name} is not running`,
          message: row.error,
          action: { label: 'Start', onClick: () => { void start(row.id, true); } },
        });
      }
      rowsRef.current = next;
      setRows(next);
    };
    const removeChanged = window.electronAPI.alwaysOn.onChanged(apply);
    const removeSession = window.electronAPI.alwaysOn.onSession((session, replacedId) => {
      depsRef.current.adoptSession(session, replacedId);
    });
    window.electronAPI.alwaysOn.list().then(list => { if (mounted) apply(list); }).catch(() => {});
    return () => { mounted = false; removeChanged(); removeSession(); };
  }, [start]);

  const create = useCallback(async (options: CreateAlwaysOnOptions): Promise<boolean> => {
    if (!await depsRef.current.ensureVaultLogin(options.launch)) return false;
    creating.current = true;
    try {
      const session = await window.electronAPI.alwaysOn.create(options);
      // Shown once, so a folder trust or sign-in prompt is not left unseen.
      depsRef.current.openSession(session.id);
      return true;
    } catch (err) {
      depsRef.current.notifyError('Could not create the always-on session', err);
      return false;
    } finally {
      creating.current = false;
    }
  }, []);

  const stop = useCallback(async (id: string) => {
    try {
      await window.electronAPI.alwaysOn.stop(id);
    } catch (err) {
      depsRef.current.notifyError('Could not stop the always-on session', err);
    }
  }, []);

  const rename = useCallback(async (id: string, name: string) => {
    try {
      await window.electronAPI.alwaysOn.rename(id, name);
      const sessionId = rowsRef.current.find(row => row.id === id)?.sessionId;
      if (sessionId) depsRef.current.relabelSession(sessionId, name);
    } catch (err) {
      depsRef.current.notifyError('Could not rename the always-on session', err);
    }
  }, []);

  const remove = useCallback(async (id: string) => {
    const row = rowsRef.current.find(candidate => candidate.id === id);
    if (!row) return;
    const { confirmed } = await depsRef.current.confirm({
      title: 'Remove always-on session?',
      message: `"${row.name}" will stop and no longer start with Tether.`,
      confirmLabel: 'Remove',
      danger: true,
    });
    if (!confirmed) return;
    try {
      const sessionId = rowsRef.current.find(candidate => candidate.id === id)?.sessionId;
      await window.electronAPI.alwaysOn.remove(id);
      if (sessionId) depsRef.current.forgetSession(sessionId);
    } catch (err) {
      depsRef.current.notifyError('Could not remove the always-on session', err);
    }
  }, []);

  const copyHandoff = useCallback(async (row: AlwaysOnInfo, machine: string) => {
    try {
      await window.electronAPI.clipboard.writeText(handoffInstructions(row, machine));
      depsRef.current.notify({ type: 'info', title: 'Handoff instructions copied', message: 'Paste them into the Claude Code session that should hand over work.' });
    } catch (err) {
      depsRef.current.notifyError('Could not copy the handoff instructions', err);
    }
  }, []);

  return { rows, create, start, stop, rename, remove, copyHandoff };
}
