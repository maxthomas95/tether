import { useCallback, useEffect, useState } from 'react';
import type { ITheme } from '@xterm/xterm';
import type { CreateSessionOptions, SessionInfo } from '../../shared/types';
import type { TranscriptPreview, TranscriptSearchHit } from '../../shared/workflows';
import { CLI_TOOL_REGISTRY } from '../../shared/cli-tools';
import type { RightDrawerTab } from '../components/SessionRightDrawer';
import type { HandoffLaunchRequest } from '../components/HandoffDialog';
import { encodeSendOncePaste } from '../utils/send-once';
import { pathBasename } from '../utils/paths';

export interface PaneWorkflowProps {
  changesSessionId: string | null;
  onToggleChanges: (sessionId: string) => void;
  mountedShellSessionIds: ReadonlySet<string>;
  visibleShellSessionIds: ReadonlySet<string>;
  onToggleShell: (sessionId: string) => void;
  onHideShell: (sessionId: string) => void;
  onKillShell: (sessionId: string) => void;
  xtermTheme: ITheme;
  terminalFontFamily: string;
  compactSinglePane?: boolean;
}

interface UseWorkflowModalsOptions {
  sessions: readonly SessionInfo[];
  createSession: (opts: CreateSessionOptions) => Promise<SessionInfo | null>;
  openSideBySide: (sessionId: string) => void;
  openNormal: (sessionId: string) => void;
  notifyError: (title: string, err: unknown) => void;
  notifyInfo: (title: string, message?: string) => void;
}

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && (value[end - 1] === '/' || value[end - 1] === '\\')) {
    end--;
  }
  return value.slice(0, end);
}

function sanitizeBranchSlug(branch: string): string {
  let out = '';
  let lastDash = true;
  for (const ch of branch) {
    if (/[a-zA-Z0-9._-]/.test(ch)) {
      out += ch;
      lastDash = ch === '-';
    } else if (!lastDash) {
      out += '-';
      lastDash = true;
    }
  }
  let start = 0;
  while (start < out.length && out[start] === '-') start++;
  let end = out.length;
  while (end > start && out[end - 1] === '-') end--;
  return out.slice(start, end) || 'handoff';
}

function siblingWorktreePath(sourceRepo: string, branch: string): string {
  const normalized = trimTrailingSlashes(sourceRepo);
  const sep = normalized.includes('\\') ? '\\' : '/';
  const lastSep = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
  const parent = lastSep > 0 ? normalized.slice(0, lastSep) : normalized;
  const repoName = pathBasename(normalized) || 'repo';
  const safeBranch = sanitizeBranchSlug(branch);
  return `${parent}${sep}${repoName}-${safeBranch}`;
}

function scheduleSafePaste(sessionId: string, prompt: string): void {
  const payload = encodeSendOncePaste(prompt);
  let settled = false;
  let deliverTimer: ReturnType<typeof setTimeout> | null = null;
  let offData: (() => void) | null = null;

  const deliver = () => {
    if (settled) return;
    settled = true;
    if (deliverTimer) clearTimeout(deliverTimer);
    clearTimeout(fallbackTimer);
    offData?.();
    offData = null;
    window.electronAPI.session.sendInput(sessionId, payload);
  };

  offData = window.electronAPI.session.onData((id, data) => {
    if (id !== sessionId || settled || !data.trim()) return;
    if (deliverTimer) return;
    deliverTimer = setTimeout(deliver, 500);
  });

  const fallbackTimer = setTimeout(deliver, 3_500);
}

export function useWorkflowModals({
  sessions,
  createSession,
  openSideBySide,
  openNormal,
  notifyError,
  notifyInfo,
}: UseWorkflowModalsOptions) {
  const [changesSessionId, setChangesSessionId] = useState<string | null>(null);
  const [rightDrawerTab, setRightDrawerTab] = useState<RightDrawerTab>('changes');
  const [handoffSessionId, setHandoffSessionId] = useState<string | null>(null);
  const [sendOnceOpen, setSendOnceOpen] = useState(false);
  const [mountedShellIds, setMountedShellIds] = useState<Set<string>>(() => new Set());
  const [visibleShellIds, setVisibleShellIds] = useState<Set<string>>(() => new Set());
  const [transcriptPreview, setTranscriptPreview] = useState<TranscriptPreview | null>(null);
  const [transcriptPreviewLoading, setTranscriptPreviewLoading] = useState(false);
  const [transcriptPreviewError, setTranscriptPreviewError] = useState<string | null>(null);

  // Prune drawer/shell state when sessions disappear
  useEffect(() => {
    const aliveIds = new Set(sessions.map(s => s.id));
    setChangesSessionId(prev => (prev && aliveIds.has(prev) ? prev : null));
    setHandoffSessionId(prev => (prev && aliveIds.has(prev) ? prev : null));
    setMountedShellIds(prev => {
      let changed = false;
      for (const id of prev) {
        if (!aliveIds.has(id)) changed = true;
      }
      if (!changed) return prev;
      return new Set([...prev].filter(id => aliveIds.has(id)));
    });
    setVisibleShellIds(prev => {
      let changed = false;
      for (const id of prev) {
        if (!aliveIds.has(id)) changed = true;
      }
      if (!changed) return prev;
      return new Set([...prev].filter(id => aliveIds.has(id)));
    });
  }, [sessions]);

  const toggleChanges = useCallback((sessionId: string) => {
    setChangesSessionId(prev => {
      if (prev === sessionId && rightDrawerTab === 'changes') return null;
      setRightDrawerTab('changes');
      return sessionId;
    });
  }, [rightDrawerTab]);

  const openChanges = useCallback((sessionId: string) => {
    setChangesSessionId(sessionId);
    setRightDrawerTab('changes');
  }, []);

  const closeChanges = useCallback(() => {
    setChangesSessionId(null);
  }, []);

  const toggleShell = useCallback((sessionId: string) => {
    setVisibleShellIds(prev => {
      const next = new Set(prev);
      if (next.has(sessionId)) {
        next.delete(sessionId);
      } else {
        next.add(sessionId);
        setMountedShellIds(mounted => (mounted.has(sessionId) ? mounted : new Set([...mounted, sessionId])));
      }
      return next;
    });
  }, []);

  const hideShell = useCallback((sessionId: string) => {
    setVisibleShellIds(prev => {
      if (!prev.has(sessionId)) return prev;
      const next = new Set(prev);
      next.delete(sessionId);
      return next;
    });
  }, []);

  const killShell = useCallback((sessionId: string) => {
    setVisibleShellIds(prev => {
      if (!prev.has(sessionId)) return prev;
      const next = new Set(prev);
      next.delete(sessionId);
      return next;
    });
    setMountedShellIds(prev => {
      if (!prev.has(sessionId)) return prev;
      const next = new Set(prev);
      next.delete(sessionId);
      return next;
    });
  }, []);

  const handleLaunchHandoff = useCallback(async (request: HandoffLaunchRequest) => {
    let workingDir = request.workingDir;
    let worktreeOf: string | undefined;
    if (request.createWorktreeBranch) {
      const targetPath = siblingWorktreePath(request.workingDir, request.createWorktreeBranch);
      workingDir = await window.electronAPI.git.worktreeAdd({
        sourceRepo: request.workingDir,
        worktreePath: targetPath,
        branch: request.createWorktreeBranch,
      });
      worktreeOf = request.workingDir;
    }

    const source = sessions.find(s => s.id === request.sourceSessionId);
    const cliName = CLI_TOOL_REGISTRY[request.targetCli]?.displayName ?? request.targetCli;
    const label = source ? `${source.label} (${cliName})` : `${pathBasename(workingDir)} (${cliName})`;

    const created = await createSession({
      workingDir,
      environmentId: request.environmentId ?? undefined,
      cliTool: request.targetCli,
      label,
      worktreeOf,
    });
    if (!created) return;

    if (request.openSplit) openSideBySide(created.id);
    else openNormal(created.id);

    if (request.prompt.trim()) {
      scheduleSafePaste(created.id, request.prompt);
      notifyInfo('Handoff ready', `Pasted handoff prompt into ${created.label}. Press Enter to send.`);
    }
  }, [sessions, createSession, openSideBySide, openNormal, notifyInfo]);

  const handlePreviewTranscript = useCallback((hit: TranscriptSearchHit) => {
    setTranscriptPreview(null);
    setTranscriptPreviewError(null);
    setTranscriptPreviewLoading(true);
    void window.electronAPI.transcripts.preview(hit.cliTool, hit.workingDir, hit.sessionId)
      .then(result => {
        if (!result) {
          setTranscriptPreviewError('Could not read transcript contents for this conversation.');
        } else {
          setTranscriptPreview(result);
        }
      })
      .catch(err => {
        setTranscriptPreviewError(err instanceof Error ? err.message : 'Could not load transcript preview.');
      })
      .finally(() => {
        setTranscriptPreviewLoading(false);
      });
  }, []);

  const closeTranscriptPreview = useCallback(() => {
    setTranscriptPreview(null);
    setTranscriptPreviewLoading(false);
    setTranscriptPreviewError(null);
  }, []);

  const handleResumeTranscript = useCallback((target: {
    cliTool: TranscriptSearchHit['cliTool'];
    workingDir: string;
    sessionId: string;
    title?: string;
  }) => {
    const workingDir = target.workingDir || window.electronAPI.homeDir;
    const label = pathBasename(workingDir) || target.title || 'Resumed session';
    void createSession({
      workingDir,
      cliTool: target.cliTool,
      label,
      resumeToolSessionId: target.sessionId,
      resumeClaudeSessionId: target.cliTool === 'claude' ? target.sessionId : undefined,
    })
      .then(created => {
        if (created) openNormal(created.id);
      })
      .catch(err => notifyError('Could not resume conversation', err));
  }, [createSession, openNormal, notifyError]);

  return {
    changesSessionId,
    rightDrawerTab,
    setRightDrawerTab,
    toggleChanges,
    openChanges,
    closeChanges,
    handoffSessionId,
    openHandoff: setHandoffSessionId,
    closeHandoff: () => setHandoffSessionId(null),
    sendOnceOpen,
    openSendOnce: () => setSendOnceOpen(true),
    closeSendOnce: () => setSendOnceOpen(false),
    mountedShellIds,
    visibleShellIds,
    toggleShell,
    hideShell,
    killShell,
    handleLaunchHandoff,
    transcriptPreview,
    transcriptPreviewLoading,
    transcriptPreviewError,
    handlePreviewTranscript,
    closeTranscriptPreview,
    handleResumeTranscript,
  };
}
