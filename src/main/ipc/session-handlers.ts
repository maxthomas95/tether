import { createTrustedIpc } from './trusted-ipc';
import { IPC } from '../../shared/constants';
import { normalizeGroupId } from '../../shared/session-groups';
import { isBackgroundId } from '../../shared/keep-running';
import type {
  CreateSessionOptions,
  SavedSession,
  SavedWorkspace,
  VaultPreflightResult,
  SessionExitInfo,
  SessionState,
  SessionInfo,
  CliToolId,
  WaitingReason,
} from '../../shared/types';
import { sessionManager, findVaultRefInSession, type Session } from '../session/session-manager';
import { usageService } from '../usage/usage-service';
import { getEnvironment } from '../db/environment-repo';
import { getStatus as getVaultStatus } from '../vault/vault-auth';
import { createLogger } from '../logger';
import type { HandlerContext } from './helpers';
import { normalizeSplitNode } from '../workspace-recipes/normalize';

const log = createLogger('ipc:session');

/** Creates a session whose output and state reach the renderer, and tracks its usage. */
export type LaunchSession = (opts: CreateSessionOptions) => Promise<Session>;

export function registerSessionHandlers(ctx: HandlerContext): LaunchSession {
  const ipc = createTrustedIpc(ctx.mainWindow);
  const { send } = ctx;

  const sessionCallbacks = {
    onData(sessionId: string, data: string) {
      send(IPC.SESSION_DATA, sessionId, data);
    },
    onStateChange(sessionId: string, state: SessionState, waitingReason?: WaitingReason, statusDetail?: string, statusSince?: number) {
      send(IPC.SESSION_STATE_CHANGE, sessionId, state, waitingReason, statusDetail, statusSince);
    },
    onUpdate(sessionId: string, info: SessionInfo) {
      send(IPC.SESSION_UPDATED, sessionId, info);
    },
    onExit(sessionId: string, exitInfo: SessionExitInfo) {
      const s = sessionManager.getSession(sessionId);
      send(IPC.SESSION_EXITED, sessionId, s?.parked ? { ...exitInfo, parked: true } : exitInfo);
      if (s?.claudeSessionId && !s.usageSessionId) {
        usageService.untrackSession(s.claudeSessionId);
      }
      if (s?.cliTool && s.cliTool !== 'claude' && s.toolSessionId && !s.usageSessionId &&
        (s.cliTool !== 'opencode' || isLocalEnvironment(s.environmentId))) {
        usageService.untrackSession(s.toolSessionId);
      }
    },
  };

  const launchSession: LaunchSession = async opts => {
    // Callbacks receive sessionId as their first arg — do NOT close over the
    // `session` const below. SSH transports can emit data events between
    // `transport.start()` resolving and the `await` unblocking, which would
    // hit the temporal dead zone on the const binding (v0.1.3 SSH crash).
    const session = await sessionManager.createSession(opts, sessionCallbacks);

    if (opts.restoreStopped) return session;

    // Start tracking usage for Claude sessions
    if (session.claudeSessionId && !session.usageSessionId) {
      usageService.trackSession(session.claudeSessionId, session.workingDir, 'claude', session.environmentId ?? undefined);
    }

    // The OpenCode usage reader is local-only. Fresh local sessions get
    // tracked from the session-manager's detect callback once the id lands.
    if (session.cliTool === 'opencode' && session.toolSessionId && isLocalEnvironment(session.environmentId)) {
      usageService.trackSession(session.toolSessionId, session.workingDir, 'opencode', session.environmentId ?? undefined);
    }

    return session;
  };

  ipc.handle(IPC.SESSION_CREATE, async (_event, opts: CreateSessionOptions) => {
    log.info('IPC session:create', { workingDir: opts.workingDir, environmentId: opts.environmentId });
    return (await launchSession({ ...opts, alwaysOnId: undefined })).toInfo();
  });

  ipc.handle(IPC.SESSION_VAULT_PREFLIGHT, async (_event, opts: CreateSessionOptions): Promise<VaultPreflightResult> => {
    const status = getVaultStatus();
    // If Vault isn't enabled or we're already logged in, skip the scan — nothing to prompt about.
    if (!status.enabled || status.loggedIn) return { needsLogin: false };
    const refSource = await findVaultRefInSession(opts);
    if (!refSource) return { needsLogin: false };
    return { needsLogin: true, reason: refSource };
  });

  ipc.handle(IPC.SESSION_LIST, async () => {
    return sessionManager.listSessions().map(s => s.toInfo());
  });

  ipc.handle(IPC.SESSION_STOP, async (_event, sessionId: string) => {
    await sessionManager.stopSession(sessionId);
  });

  ipc.handle(IPC.SESSION_RENAME, async (_event, sessionId: string, label: string) => {
    sessionManager.renameSession(sessionId, label);
  });

  ipc.handle(IPC.SESSION_SET_PARKED, (_event, sessionId: string, parked: boolean) => {
    if (typeof sessionId !== 'string' || typeof parked !== 'boolean') throw new TypeError('Invalid session parking request');
    sessionManager.setParked(sessionId, parked);
  });

  ipc.handle(IPC.SESSION_SET_GROUP, (_event, sessionId: string, groupId: string | null) => {
    const normalized = normalizeGroupId(groupId);
    if (typeof sessionId !== 'string' || (groupId !== null && !normalized)) throw new TypeError('Invalid session group request');
    sessionManager.setGroup(sessionId, normalized);
  });

  ipc.handle(IPC.SESSION_REMOVE, async (_event, sessionId: string) => {
    await sessionManager.removeSession(sessionId);
  });

  ipc.on(IPC.SESSION_INPUT, (_event, sessionId: string, data: string) => {
    sessionManager.writeToSession(sessionId, data);
  });

  ipc.on(IPC.SESSION_RESIZE, (_event, sessionId: string, cols: number, rows: number) => {
    sessionManager.resizeSession(sessionId, cols, rows);
  });

  // === Workspace save/restore ===

  ipc.handle(IPC.WORKSPACE_SAVE, async (_event, sessions: SavedSession[], activeIndex: number, canvas?: SavedWorkspace['canvas'], split?: SavedWorkspace['split']) => {
    const { getDb, saveDb } = await import('../db/database');
    // Codex toolSessionIds are captured at spawn time via the codex session
    // watcher and pushed to the renderer, so whatever the renderer hands us
    // here is already the real conversation id (or undefined if codex hadn't
    // written its transcript yet — in which case we'd rather not resume than
    // resume a stale/unrelated conversation).
    const next = {
      sessions: sessions.map(projectSavedSession),
      activeIndex,
      ...(canvas ? { canvas } : {}),
      ...(split ? { split: normalizeSplitNode(split, sessions.length).node } : {}),
    };
    const db = getDb();
    const previous = db.savedWorkspace;
    if (JSON.stringify(next) === JSON.stringify(previous)) return;
    db.savedWorkspace = next;
    try {
      saveDb();
    } catch (error) {
      // A failed write must not make an identical retry look redundant.
      db.savedWorkspace = previous;
      throw error;
    }
  });

  ipc.handle(IPC.WORKSPACE_LOAD, async () => {
    const { getDb } = await import('../db/database');
    const saved = getDb().savedWorkspace;
    if (!saved) return null;
    let split: SavedWorkspace['split'];
    if (saved.split) {
      try { split = normalizeSplitNode(saved.split, saved.sessions.length).node; }
      catch { log.warn('Ignoring invalid saved split layout'); }
    }
    return {
      sessions: saved.sessions.map(projectSavedSession),
      activeIndex: saved.activeIndex,
      ...(saved.canvas ? { canvas: saved.canvas } : {}),
      ...(split ? { split } : {}),
    } satisfies SavedWorkspace;
  });

  ipc.handle(IPC.TRANSCRIPTS_LIST, async (_event, workingDir: string, cliTool: CliToolId = 'claude') => {
    if (cliTool === 'codex') {
      const { listCodexTranscripts } = await import('../codex/transcripts');
      return listCodexTranscripts(workingDir);
    }
    if (cliTool === 'copilot') {
      const { listCopilotTranscripts } = await import('../copilot/transcripts');
      return listCopilotTranscripts(workingDir);
    }
    if (cliTool === 'opencode') {
      const { listOpencodeTranscripts } = await import('../opencode/transcripts');
      return listOpencodeTranscripts(workingDir);
    }
    if (cliTool === 'grok') {
      const { listGrokTranscripts } = await import('../grok/transcripts');
      return listGrokTranscripts(workingDir);
    }
    if (cliTool === 'antigravity') {
      const { listAntigravityTranscripts } = await import('../antigravity/transcripts');
      return listAntigravityTranscripts(workingDir);
    }
    const { listTranscripts } = await import('../claude/transcripts');
    return listTranscripts(workingDir);
  });

  return launchSession;
}

function isLocalEnvironment(environmentId: string | null | undefined): boolean {
  return !environmentId || getEnvironment(environmentId)?.type === 'local';
}

function projectSavedSession(input: SavedSession): SavedSession {
  return {
    workingDir: input.workingDir,
    label: input.label,
    environmentId: input.environmentId,
    cliTool: input.cliTool,
    customCliBinary: input.customCliBinary,
    toolSessionId: input.toolSessionId,
    claudeSessionId: input.claudeSessionId,
    worktreeOf: input.worktreeOf,
    launchSnapshotId: input.launchSnapshotId,
    backgroundId: isBackgroundId(input.backgroundId) ? input.backgroundId : undefined,
    restorePending: input.restorePending === true ? true : undefined,
    stopped: input.stopped === true ? true : undefined,
    parked: input.parked === true ? true : undefined,
    groupId: normalizeGroupId(input.groupId),
  };
}
