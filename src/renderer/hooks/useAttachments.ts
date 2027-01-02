import { useCallback, useEffect, useRef, useState } from 'react';
import type { EnvironmentInfo, SessionInfo } from '../../shared/types';
import { extractErrorMessage } from '../utils/errors';
import { isEndedState } from '../utils/session-status';
import { PASTED_PICTURE } from './usePaneFiles';

/** Above this, a copy to another machine takes long enough to ask first. */
export const ASK_ABOVE_BYTES = 50 * 1024 * 1024;
/**
 * Codex takes one picture per paste. On Windows it tells pastes apart by the
 * pause between them, so each file is pasted on its own, this far apart.
 */
export const PASTE_GAP_MS = 500;

export interface Transfer {
  id: string;
  sessionId: string;
  phase: 'confirm' | 'copying' | 'failed';
  /** What is being copied, such as "screenshot" or "3 files". */
  subject: string;
  /** The machine it goes to. */
  target: string;
  sentBytes: number;
  totalBytes: number;
  error?: string;
}

interface Job {
  transfer: Transfer;
  files: File[];
  cancelled: boolean;
  /** The delivery in flight, for cancelling it. */
  deliveryId?: string;
  /** Bytes of the files already delivered. */
  doneBytes: number;
}

interface Options {
  sessions: readonly SessionInfo[];
  environments: readonly EnvironmentInfo[];
  pasteInto: (sessionId: string, text: string) => void;
}

function describeFiles(files: readonly File[]): string {
  if (files.length > 1) return `${files.length} files`;
  return files[0].name === PASTED_PICTURE ? 'screenshot' : files[0].name;
}

/**
 * Gives a session files from this PC: pasted pictures and dropped files. For a
 * remote session they are copied to its machine first. What the CLI receives
 * is the same as in any terminal, a pasted path.
 */
export function useAttachments({ sessions, environments, pasteInto }: Options) {
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const jobs = useRef(new Map<string, Job>());
  /** When each session can take its next paste. Shared by all its transfers. */
  const nextPaste = useRef(new Map<string, number>());
  const latest = useRef({ sessions, environments, pasteInto });
  latest.current = { sessions, environments, pasteInto };

  const update = useCallback((id: string, change: Partial<Transfer>) => {
    const job = jobs.current.get(id);
    if (!job) return;
    job.transfer = { ...job.transfer, ...change };
    const next = job.transfer;
    setTransfers(prev => prev.some(t => t.id === id) ? prev.map(t => t.id === id ? next : t) : [...prev, next]);
  }, []);

  const dismiss = useCallback((id: string) => {
    jobs.current.delete(id);
    setTransfers(prev => prev.filter(t => t.id !== id));
  }, []);

  useEffect(() => globalThis.electronAPI.attachments.onProgress((deliveryId, sent) => {
    for (const [id, job] of jobs.current) {
      if (job.deliveryId === deliveryId) update(id, { sentBytes: job.doneBytes + sent });
    }
  }), [update]);

  const run = useCallback(async (id: string, job: Job, remote: boolean) => {
    if (remote) update(id, { phase: 'copying' });
    const { sessionId } = job.transfer;
    try {
      for (const file of job.files) {
        job.deliveryId = crypto.randomUUID();
        const text = await globalThis.electronAPI.attachments.deliver(job.deliveryId, sessionId, file);
        if (job.cancelled) return;
        const now = Date.now();
        const at = Math.max(now, nextPaste.current.get(sessionId) ?? 0);
        nextPaste.current.set(sessionId, at + PASTE_GAP_MS);
        if (at > now) await new Promise(resolve => { setTimeout(resolve, at - now); });
        if (job.cancelled) return;
        const session = latest.current.sessions.find(s => s.id === sessionId);
        if (!session || isEndedState(session.state)) throw new Error('The session ended before the copy finished.');
        latest.current.pasteInto(sessionId, `${text} `);
        job.doneBytes += file.size;
      }
      dismiss(id);
    } catch (error) {
      if (!job.cancelled) update(id, { phase: 'failed', error: extractErrorMessage(error) });
    }
  }, [dismiss, update]);

  const attach = useCallback((sessionId: string, files: readonly File[]) => {
    const session = latest.current.sessions.find(s => s.id === sessionId);
    if (!session || isEndedState(session.state) || files.length === 0) return;
    const environment = latest.current.environments.find(e => e.id === session.environmentId);
    const remote = !!environment && environment.type !== 'local';
    const id = crypto.randomUUID();
    const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
    const job: Job = {
      files: [...files], cancelled: false, doneBytes: 0,
      transfer: {
        id, sessionId, phase: 'copying', subject: describeFiles(files), target: environment?.name ?? 'this PC', sentBytes: 0, totalBytes,
      },
    };
    jobs.current.set(id, job);
    if (remote && totalBytes > ASK_ABOVE_BYTES) update(id, { phase: 'confirm' });
    else void run(id, job, remote);
  }, [run, update]);

  const confirm = useCallback((id: string) => {
    const job = jobs.current.get(id);
    if (job?.transfer.phase === 'confirm') void run(id, job, true);
  }, [run]);

  const cancel = useCallback((id: string) => {
    const job = jobs.current.get(id);
    if (!job) return;
    job.cancelled = true;
    if (job.deliveryId) globalThis.electronAPI.attachments.cancel(job.deliveryId);
    dismiss(id);
  }, [dismiss]);

  return { transfers, attach, confirm, cancel };
}
