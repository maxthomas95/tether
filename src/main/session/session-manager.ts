import os from 'node:os';
import { v4 as uuidv4 } from 'uuid';
import { LocalTransport } from '../transport/local-transport';
import { SSHTransport } from '../transport/ssh-transport';
import { CoderTransport } from '../transport/coder-transport';
import type { SessionTransport } from '../transport/types';
import { resolveSshConfig } from '../ssh/resolve-ssh-config';
import { statusDetector } from '../status/status-detector';
import { PROGRAM_STATUS_REPLY } from '../status/program-status';
import { StatusClock } from '../status/status-clock';
import { statusPhase } from '../../shared/waiting-reason';
import { refreshWindowsPath } from '../cli/windows-path';
import { classifyExit, classifyTransition, type NotificationService, type NotifiedSession } from '../notifications/notification-service';
import { getEnvironment } from '../db/environment-repo';
import { getProfile } from '../db/profile-repo';
import { decryptEnvVarsRecord } from '../db/secret-storage';
import { isVaultRef, resolveAll } from '../vault/vault-resolver';
import { transcriptExists } from '../claude/transcripts';
import { codexTranscriptExists } from '../codex/transcripts';
import { claimCodexSessionId, detectNewCodexSession, releaseCodexSessionClaim } from '../codex/session-watcher';
import { copilotTranscriptExists } from '../copilot/transcripts';
import { detectNewCopilotSession, releaseCopilotSessionClaim } from '../copilot/session-watcher';
import { getGrokHome, grokTranscriptExists } from '../grok/transcripts';
import { antigravityTranscriptExists } from '../antigravity/transcripts';
import { detectNewAntigravitySession, releaseAntigravitySessionClaim } from '../antigravity/session-watcher';
import { opencodeTranscriptExists } from '../opencode/transcripts';
import { detectNewOpencodeSession, releaseOpencodeSessionClaim } from '../opencode/session-watcher';
import type { SessionState, SessionInfo, CreateSessionOptions, CliToolId, SessionExitInfo, WaitingReason } from '../../shared/types';
import { CLI_TOOL_REGISTRY, getCliBinary, getCodexLaunchSettings, toolSupportsResume } from '../../shared/cli-tools';
import { normalizeGroupId } from '../../shared/session-groups';
import { isBackgroundId, type KeepRunningIssue } from '../../shared/keep-running';
import type { CodexLifecycleEventType, CodexLifecycleMetadata, CodexSessionActivity } from '../../shared/codex-activity';
import { reduceCodexSessionActivity } from '../codex/activity';
import type { HookEvent } from '../cli-config/hook-frame-server';
import { envForSession as hookEnvForSession, revokeSessionToken as revokeHookSessionToken } from '../cli-config/hook-service';
import { envForRemoteSession, detachRemoteSession } from '../cli-config/remote/remote-hook-service';
import { usageService } from '../usage/usage-service';
import { remoteUsageService } from '../usage/remote-usage-service';
import { remoteProbeChannels } from '../usage/remote-probe-channels';
import { clearRemoteAuthFailure } from '../usage/remote-auth-state';
import { remoteShells } from '../remote-files/remote-shell';
import type { RemoteProbeTarget } from '../usage/remote-protocol';
import { createLogger } from '../logger';
import { applyLaunchIntent, captureLaunchIntent, persistLaunchSnapshot, prepareLaunchSnapshot, readLaunchIntent } from './launch-snapshots';
import type { LaunchSnapshotRow } from '../db/database';
import {
  KeepRunningReportReader, backgroundArgs, findKeepRunningIssue, findLocalSession, localClaude, openLocalSession,
  stopLocalSession, stopRemoteSession, type KeepRunningReport,
} from './keep-running';

const log = createLogger('session');
const CLI_TOOL_IDS: CliToolId[] = ['claude', 'codex', 'grok', 'antigravity', 'opencode', 'copilot', 'custom'];

function parseStringArray(value: string | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function parseCliFlagsPerTool(value: string | undefined): Partial<Record<CliToolId, string[]>> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const result: Partial<Record<CliToolId, string[]>> = {};
    for (const toolId of CLI_TOOL_IDS) {
      const flags = parsed[toolId];
      if (Array.isArray(flags)) {
        result[toolId] = flags.filter((item): item is string => typeof item === 'string');
      }
    }
    return result;
  } catch {
    return {};
  }
}

const CODEX_LIFECYCLE_TYPES: ReadonlySet<CodexLifecycleEventType> = new Set([
  'session_start',
  'turn_start',
  'permission_prompt',
  'tool_complete',
  'compact_start',
  'compact_complete',
  'subagent_start',
  'subagent_stop',
  'turn_complete',
  'turn_interrupted',
  'session_end',
]);

/**
 * `SessionEnd` reasons after which the SAME Claude process carries on in a
 * different conversation: `/clear`, and `/resume` used inside a session.
 */
const CLAUDE_SWITCH_REASONS: ReadonlySet<string> = new Set(['clear', 'resume']);
/** How long after such an end the conversation that replaces it may claim the pane. */
const CLAUDE_SWITCH_WINDOW_MS = 30_000;
/**
 * Claude session ids and Codex thread ids are UUIDs. An adopted id later
 * becomes a resume argument and a transcript file name.
 */
const NATIVE_SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CODEX_METADATA_STRING_LIMITS: Record<Exclude<keyof CodexLifecycleMetadata, 'at'>, number> = {
  toolSessionId: 256,
  turnId: 256,
  agentId: 256,
  model: 128,
};

function boundedMetadataString(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value.slice(0, max);
}

function sanitizeCodexLifecycleMetadata(payload: Record<string, unknown> | undefined): CodexLifecycleMetadata | null {
  const metadata: CodexLifecycleMetadata = {};
  if (!payload) return metadata;
  for (const [key, max] of Object.entries(CODEX_METADATA_STRING_LIMITS) as Array<[Exclude<keyof CodexLifecycleMetadata, 'at'>, number]>) {
    const value = boundedMetadataString(payload[key], max);
    if (value) metadata[key] = value;
  }
  if (payload.at !== undefined) {
    if (typeof payload.at !== 'string') return null;
    const ms = Date.parse(payload.at);
    if (!Number.isFinite(ms)) return null;
    metadata.at = new Date(ms).toISOString();
  }
  return metadata;
}

function isStaleCodexLifecycleEvent(
  current: CodexSessionActivity | null,
  type: CodexLifecycleEventType,
  metadata: CodexLifecycleMetadata,
): boolean {
  if (!current) return false;
  if (metadata.turnId && type !== 'turn_start' && type !== 'session_start') {
    if (current.completedTurnIds?.includes(metadata.turnId)) return true;
    if (current.currentTurnId && metadata.turnId !== current.currentTurnId) return true;
  }
  if (!current.lastHookAt || !metadata.at) return false;
  return Date.parse(metadata.at) < Date.parse(current.lastHookAt);
}

export interface SessionCallbacks {
  onData(sessionId: string, data: string): void;
  onStateChange(sessionId: string, state: SessionState, waitingReason?: WaitingReason, statusDetail?: string, statusSince?: number): void;
  onExit(sessionId: string, exitInfo: SessionExitInfo): void;
  /**
   * Fired when non-state session metadata changes (currently: the codex
   * toolSessionId captured after spawn). Renderer uses this to keep its
   * SessionInfo in sync so the next workspace save has the real id.
   */
  onUpdate?(sessionId: string, info: SessionInfo): void;
}

export class Session {
  /** The always-on entry that owns this session, if any. */
  alwaysOnId: string | undefined;
  /** Main-only, resolved launch env without Tether hook overlays; never persisted or sent over IPC. */
  maintenanceEnv: Record<string, string> = {};
  readonly id: string;
  label: string;
  readonly workingDir: string;
  readonly environmentId: string | null;
  readonly cliTool: CliToolId;
  readonly customCliBinary: string | undefined;
  readonly createdAt: string;
  state: SessionState = 'starting';
  statusSource: NonNullable<SessionInfo['statusSource']> = 'estimated';
  waitingReason: WaitingReason | undefined = undefined;
  statusDetail: string | undefined = undefined;
  readonly statusClock = new StatusClock();
  transport: SessionTransport | null = null;
  /** Tool-native session id used for resume. */
  toolSessionId: string | null = null;
  /** Legacy Claude Code session id alias. */
  claudeSessionId: string | null = null;
  /** True when this session was launched by resuming prior tool history. */
  resumed = false;
  resumeOutcome: SessionInfo['resumeOutcome'];
  /**
   * When true, desktop notifications for this session are suppressed
   * regardless of the global prefs. Toggle via SessionManager#setNotificationsMuted.
   * Runtime-only — fresh sessions start unmuted (sessions are re-created on
   * app launch, and persisting a per-session preference would require an id
   * stable across launches, which today only `savedWorkspace` provides).
   */
  notificationsMuted = false;
  /** Independent of detector state and the user's separate notification mute. */
  parked = false;
  groupId: string | undefined;
  /** Active codex session-id watcher, so we can cancel on removal. */
  codexDetectCancel: (() => void) | null = null;
  /** Ends the codex watcher after one last look, once the CLI has exited. */
  codexDetectFinalCheck: (() => void) | null = null;
  /** Passive lifecycle metadata from Codex hooks. */
  activity: CodexSessionActivity | null = null;
  /** Active copilot session-id watcher, so we can cancel on removal. */
  copilotDetectCancel: (() => void) | null = null;
  /** Active antigravity session-id watcher; only used when hooks can't report the id. */
  antigravityDetect: ReturnType<typeof detectNewAntigravitySession> | null = null;
  /** Active opencode session-id watcher, so we can cancel on removal. */
  opencodeDetectCancel: (() => void) | null = null;
  readonly worktreeOf: string | null;
  /** Allowlisted launch metadata; never retain arbitrary flags or environment values. */
  launchProfileName?: string;
  launchSnapshotId?: string;
  /** Claude's id for this session when it keeps running after Tether closes. */
  backgroundId?: string;
  /** Its terminal ended here, but nobody stopped it. */
  detached = false;
  keepRunningIssue?: KeepRunningIssue;
  codexLaunch?: SessionInfo['codexLaunch'];
  usageSessionId?: string;
  remoteUsageStatus?: 'pending' | 'collecting' | 'unavailable';
  /** Main-only: the remote host whose resident reader serves this session's side-channel reads. */
  remoteProbe?: RemoteProbeTarget;
  /**
   * Main-only: Claude reported that this pane's conversation ended by `/clear`
   * or an in-pane `/resume`, so the session start that follows may move the
   * pane to a new native session id. Short-lived and consumed on use.
   */
  claudeSwitchPending: { reason: string; expiresAt: number } | null = null;
  /** Main-only: point the remote usage reader at the conversation the pane moved to. */
  restartRemoteUsage: ((nativeSessionId: string) => void) | null = null;

  constructor(id: string, label: string, workingDir: string, options: {
    environmentId?: string;
    cliTool?: CliToolId;
    customCliBinary?: string;
    worktreeOf?: string | null;
  } = {}) {
    this.id = id;
    this.label = label;
    this.workingDir = workingDir;
    this.environmentId = options.environmentId || null;
    this.cliTool = options.cliTool || 'claude';
    this.customCliBinary = options.customCliBinary;
    this.createdAt = new Date().toISOString();
    this.worktreeOf = options.worktreeOf || null;
  }

  toInfo(): SessionInfo {
    return {
      id: this.id,
      alwaysOnId: this.alwaysOnId,
      environmentId: this.environmentId,
      cliTool: this.cliTool !== 'claude' ? this.cliTool : undefined,
      customCliBinary: this.customCliBinary,
      label: this.label,
      workingDir: this.workingDir,
      state: this.state,
      statusSource: this.state === 'dead' || this.state === 'stopped' ? undefined : this.statusSource,
      waitingReason: this.waitingReason,
      statusDetail: this.statusDetail,
      statusSince: this.statusClock.since,
      createdAt: this.createdAt,
      toolSessionId: this.toolSessionId || undefined,
      usageSessionId: this.usageSessionId,
      remoteUsageStatus: this.remoteUsageStatus,
      claudeSessionId: this.claudeSessionId || undefined,
      resumed: this.resumed || undefined,
      resumeOutcome: this.resumeOutcome,
      activity: this.activity || undefined,
      worktreeOf: this.worktreeOf || undefined,
      notificationsMuted: this.notificationsMuted || undefined,
      parked: this.parked || undefined,
      groupId: this.groupId,
      launchProfileName: this.launchProfileName,
      launchSnapshotId: this.launchSnapshotId,
      backgroundId: this.backgroundId,
      detached: this.detached || undefined,
      keepRunningIssue: this.keepRunningIssue,
      codexLaunch: this.codexLaunch,
    };
  }
}

/** The folder's name. The home folder has none worth showing, so its sessions are named after their CLI. */
function defaultSessionLabel(workingDir: string, cliTool: CliToolId): string {
  const folder = workingDir.split(/[\\/]/).pop();
  return folder && folder !== '~' ? folder : CLI_TOOL_REGISTRY[cliTool]?.displayName ?? 'Untitled';
}

function hasInlineLaunchIntent(opts: CreateSessionOptions): boolean {
  return !!(
    opts.profileId ||
    Object.prototype.hasOwnProperty.call(opts, 'env') && opts.env !== undefined ||
    Object.prototype.hasOwnProperty.call(opts, 'cliArgs') && opts.cliArgs !== undefined ||
    Object.prototype.hasOwnProperty.call(opts, 'disabledInheritedFlags') && opts.disabledInheritedFlags !== undefined
  );
}

function resolveLaunchOptions(opts: CreateSessionOptions, prepareSnapshot: boolean): { opts: CreateSessionOptions; snapshotId?: string; snapshotRow?: LaunchSnapshotRow } {
  if (!opts.launchSnapshotId) {
    const row = prepareSnapshot ? prepareLaunchSnapshot(captureLaunchIntent(opts)) : null;
    return { opts, snapshotId: row?.id, snapshotRow: row ?? undefined };
  }
  const saved = readLaunchIntent(opts.launchSnapshotId);
  if (!hasInlineLaunchIntent(opts)) {
    return { opts: applyLaunchIntent(opts, saved), snapshotId: opts.launchSnapshotId };
  }
  const restored = applyLaunchIntent(opts, saved);
  const merged = {
    ...restored,
    profileId: opts.profileId ?? restored.profileId,
    env: opts.env ? { ...opts.env } : restored.env,
    cliArgs: opts.cliArgs ? [...opts.cliArgs] : restored.cliArgs,
    disabledInheritedFlags: opts.disabledInheritedFlags ? [...opts.disabledInheritedFlags] : restored.disabledInheritedFlags,
    keepRunning: opts.keepRunning ?? restored.keepRunning,
  };
  const row = prepareSnapshot ? prepareLaunchSnapshot(captureLaunchIntent(merged)) : null;
  return { opts: merged, snapshotId: row?.id, snapshotRow: row ?? undefined };
}

/**
 * Scans the merged env cascade and SSH password that a session would use and
 * returns a short description of the first `vault://` reference found, or
 * null if none. Mirrors the assembly done in `createSession` / `createTransport`
 * but only inspects — no resolution, no side effects. Used by the preflight
 * IPC so the renderer can prompt for Vault login before `session.create` runs.
 */
export async function findVaultRefInSession(opts: CreateSessionOptions): Promise<string | null> {
  const { opts: launchOpts } = resolveLaunchOptions(opts, false);
  opts = launchOpts;
  const { getDb } = await import('../db/database');
  const appEnvVars = decryptEnvVarsRecord(getDb().defaultEnvVars || {});
  let envEnvVars: Record<string, string> = {};
  let sshPassword: string | undefined;
  if (opts.environmentId) {
    const envRow = getEnvironment(opts.environmentId);
    if (envRow?.env_vars) {
      try { envEnvVars = JSON.parse(envRow.env_vars); } catch { /* ignore */ }
    }
    if (envRow?.type === 'ssh' && envRow.config) {
      try {
        const raw = JSON.parse(envRow.config) as Record<string, unknown>;
        if (typeof raw.password === 'string') sshPassword = raw.password;
      } catch { /* ignore */ }
    }
  }
  let profileEnvVars: Record<string, string> = {};
  if (opts.profileId) {
    const profile = getProfile(opts.profileId);
    if (profile?.env_vars) {
      try { profileEnvVars = JSON.parse(profile.env_vars); } catch { /* ignore */ }
    }
  }
  const merged: Record<string, string> = {
    ...appEnvVars,
    ...envEnvVars,
    ...profileEnvVars,
    ...(opts.env || {}),
  };
  for (const [key, value] of Object.entries(merged)) {
    if (typeof value === 'string' && isVaultRef(value)) return `env var ${key}`;
  }
  if (sshPassword && isVaultRef(sshPassword)) return 'SSH password';
  return null;
}

async function createTransport(environmentId?: string): Promise<SessionTransport> {
  const env = environmentId ? getEnvironment(environmentId) : undefined;
  // Local CLIs and the coder CLI are both found through this process's PATH.
  if (env?.type !== 'ssh') await refreshWindowsPath();
  if (!env || env.type === 'local') return new LocalTransport();

  if (env.type === 'ssh') {
    const raw = JSON.parse(env.config) as Record<string, unknown>;
    return new SSHTransport(await resolveSshConfig(raw));
  }

  if (env.type === 'coder') {
    const raw = JSON.parse(env.config) as Record<string, unknown>;
    return new CoderTransport({
      binaryPath: typeof raw.binaryPath === 'string' ? raw.binaryPath : undefined,
    });
  }

  return new LocalTransport();
}

/**
 * Passive lifecycle taps for cross-cutting integrations (outbound webhooks,
 * child-agent trackers). Unlike SessionCallbacks (one bundle per session,
 * wired to IPC), observers are global, optional, and must never affect the
 * session flow — every notification is wrapped in try/catch.
 */
export interface SessionLifecycleObserver {
  onCreated?(session: Session): void;
  /** Fired after the session's state field has been updated. */
  onStateChanged?(session: Session): void;
  /** Fired after the status detector coalesces a terminal bell event. */
  onBell?(session: Session): void;
  /** Fired when a Claude subagent starts or stops, as reported by hooks. */
  onSubagentEvent?(session: Session): void;
  /**
   * Fired for a Codex lifecycle hook tagged with a Claude session: a `codex
   * exec` run its Bash tool started inherited the pane's Tether env. The
   * event never touches the Claude session's own status.
   */
  onCodexExecEvent?(session: Session, event: HookEvent): void;
  onRemoved?(sessionId: string): void;
}

export class SessionManager {
  private sessions = new Map<string, Session>();
  private callbacksMap = new Map<string, SessionCallbacks>();
  private lifecycleObservers = new Set<SessionLifecycleObserver>();
  private creatingSessions = new Set<Session>();
  private disposed = false;
  /**
   * Optional notification sink. Wired by the main process after both the
   * session manager and the notification service exist. Left null during
   * tests so the SessionManager has zero coupling to Electron's Notification
   * API by default.
   */
  private notifier: NotificationService | null = null;

  constructor() {
    statusDetector.onProgramStatusQuery((id) => {
      this.sessions.get(id)?.transport?.write(PROGRAM_STATUS_REPLY);
    });
    statusDetector.onSourceChange((id, source) => {
      const session = this.sessions.get(id);
      if (!session || session.statusSource === source) return;
      session.statusSource = source;
      this.callbacksMap.get(id)?.onUpdate?.(id, session.toInfo());
    });
    statusDetector.onStateChange((sessionId, state, waitingReason, detail) => {
      const session = this.sessions.get(sessionId);
      if (!session) return;
      const previous = { state: session.state, waitingReason: session.waitingReason };
      session.state = state;
      session.waitingReason = state === 'waiting' ? waitingReason : undefined;
      session.statusDetail = detail;
      session.statusClock.enter(statusPhase(session), session.statusSource === 'estimated');
      this.callbacksMap.get(sessionId)?.onStateChange(sessionId, state, session.waitingReason, detail, session.statusClock.since);
      // New wording for the same status is not news.
      if (previous.state === state && previous.waitingReason === session.waitingReason) return;

      // Fire desktop notification for the transition, if the notifier is
      // wired. Classification + filtering live in the service — we just
      // forward the projected session.
      const kind = classifyTransition(previous, session);
      if (kind && this.notifier) {
        this.notifier.fire(kind, this.projectForNotification(session), session.waitingReason);
      }

      this.notifyLifecycle(o => o.onStateChanged?.(session));
    });

    statusDetector.onBell((sessionId) => {
      const session = this.sessions.get(sessionId);
      if (!session) return;
      if (this.notifier) this.notifier.fire('bell', this.projectForNotification(session));
      this.notifyLifecycle(o => o.onBell?.(session));
    });
  }

  /**
   * Inject the notification sink. Called once at boot from `main/index.ts`
   * after the BrowserWindow exists and `createNotificationService` has run.
   * Idempotent — passing the same service twice is a no-op.
   */
  setNotifier(notifier: NotificationService | null): void {
    this.notifier = notifier;
  }

  /** Register a global lifecycle tap. Returns an unsubscribe function. */
  addLifecycleObserver(observer: SessionLifecycleObserver): () => void {
    this.lifecycleObservers.add(observer);
    return () => this.lifecycleObservers.delete(observer);
  }

  private notifyLifecycle(fn: (observer: SessionLifecycleObserver) => void): void {
    for (const observer of this.lifecycleObservers) {
      try { fn(observer); } catch { /* observers never break session flow */ }
    }
  }

  private projectForNotification(session: Session): NotifiedSession {
    // Resolve the environment name lazily so the notification body can
    // include "SSH: prod-vm" etc. without dragging the full env row into
    // the service. Done at fire-time so renamed envs don't show stale labels.
    let environmentName: string | undefined;
    if (session.environmentId) {
      try {
        // Local import to keep the service decoupled from the DB layer's
        // module-init side effects in tests.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const repo = require('../db/environment-repo') as typeof import('../db/environment-repo');
        const env = repo.getEnvironment(session.environmentId);
        if (env && env.name !== 'Local') environmentName = env.name;
      } catch { /* ignore — degrade to label-only */ }
    }
    return {
      id: session.id,
      label: session.label,
      workingDir: session.workingDir,
      environmentName,
      notificationsMuted: session.notificationsMuted,
      parked: session.parked,
    };
  }

  /**
   * Flip the per-session notification mute. Takes effect immediately —
   * any in-flight notifications already fired stay visible (the OS owns
   * them at that point), but the next state transition is suppressed.
   * Pushes the new SessionInfo through the update callback so the sidebar
   * context-menu label flips ("Mute" ↔ "Unmute") without a refetch.
   */
  setNotificationsMuted(id: string, muted: boolean): void {
    const session = this.sessions.get(id);
    if (!session || session.notificationsMuted === muted) return;
    session.notificationsMuted = muted;
    this.callbacksMap.get(id)?.onUpdate?.(id, session.toInfo());
  }

  /** Only publish metadata. The detector and transport keep running without replaying alerts on unpark. */
  setParked(id: string, parked: boolean): void {
    const session = this.sessions.get(id);
    if (!session || session.parked === parked) return;
    session.parked = parked;
    this.callbacksMap.get(id)?.onUpdate?.(id, session.toInfo());
  }

  /** Sidebar metadata only; the working directory and the running process are untouched. */
  setGroup(id: string, groupId: string | undefined): void {
    const session = this.sessions.get(id);
    if (!session || session.groupId === groupId) return;
    session.groupId = groupId;
    this.callbacksMap.get(id)?.onUpdate?.(id, session.toInfo());
  }

  /**
   * Bridge entrypoint: a CLI hook fired and the bridge routed it here.
   * Translates the event type into a detector call. Silently no-ops when
   * the session id is unknown — the user may have killed the session
   * between the CLI firing and the helper reaching us, or this could be
   * a stray hook from a non-Tether process that happens to share the
   * env var (defense in depth: we filter by known sessions).
   *
   * Mapping rationale:
   *   - permission_prompt + elicitation_dialog → "user must act now". Plan
   *     mode confirmations and similar input boxes fire elicitation_dialog,
   *     which reads as a question. Both block Claude until the user answers.
   *   - turn_complete → "Claude is paused, your turn", unless subagents still
   *     have work outstanding. Claude's StopFailure (the turn ended on an API
   *     error) arrives as turn_complete too.
   *   - idle_prompt → the same pause, but Claude only raises it once nothing
   *     is running in the background, so it also retires subagents whose stop
   *     event never arrived.
   *   - session_end + session_start (Claude) → `/clear` or an in-pane
   *     `/resume` moved the pane to another conversation; follow its new id.
   *   - elicitation_complete/response → resume work after the user's answer.
   *   - auth_success → informational, no state change.
   */
  handleHookEvent(event: HookEvent): void;
  handleHookEvent(tetherSessionId: string, type: string): void;
  handleHookEvent(eventOrSessionId: HookEvent | string, maybeType?: string): void {
    const event: HookEvent = typeof eventOrSessionId === 'string'
      ? { tetherSessionId: eventOrSessionId, type: maybeType as HookEvent['type'], source: 'unknown' }
      : eventOrSessionId;
    if (event.source === 'grok') {
      this.handleGrokEvent(event);
      return;
    }
    if (event.source === 'antigravity') {
      this.handleAntigravityEvent(event);
      return;
    }
    const { tetherSessionId, type } = event;
    const session = this.sessions.get(tetherSessionId);
    if (!session || session.state === 'stopped' || session.state === 'dead') return;
    if (event.source === 'claude' && this.handleClaudeAgentEvent(session, event)) return;
    if (event.source === 'codex' && this.handleCodexStatusEvent(session, event)) return;
    if (type === 'session_start' || type === 'turn_start' || type === 'tool_start' || type === 'tool_complete' ||
      type === 'elicitation_complete' || type === 'elicitation_response') {
      statusDetector.markTurnStarted(tetherSessionId);
      return;
    }
    if (type === 'permission_prompt' || type === 'elicitation_dialog') {
      const agentId = event.source === 'claude' ? boundedMetadataString(event.payload?.agent_id, 256) : undefined;
      statusDetector.markPermissionWaiting(tetherSessionId, agentId, type === 'permission_prompt' ? 'permission' : 'question');
      return;
    }
    if (type === 'turn_complete' || type === 'idle_prompt') {
      statusDetector.markTurnComplete(tetherSessionId, { outcome: type === 'turn_complete' ? 'done' : 'unchanged' });
      return;
    }
    // auth_success and any future event types fall through silently.
  }

  /**
   * Grok's hooks are matched to a pane by conversation id. Tether pins that id
   * at launch, and Grok can serve several windows from one background process
   * (`features.shared_daemon`), whose inherited Tether env names only the pane
   * that started it.
   */
  private handleGrokEvent(event: HookEvent): void {
    const nativeId = event.payload?.session_id;
    if (typeof nativeId !== 'string') return;
    const fromSubagent = Boolean(boundedMetadataString(event.payload?.agent_type, 64));
    const session = this.findPaneByConversation('grok', event, nativeId, fromSubagent);
    if (!session) return;
    const { id } = session;
    if (fromSubagent) {
      // A subagent's own turns are not the pane's. Its permission prompt is
      // the exception: it waits on the user in this pane.
      if (event.type === 'permission_prompt') statusDetector.markPermissionWaiting(id);
      else if (event.type === 'tool_complete' && statusDetector.getWaitingReason(id) === 'permission') statusDetector.markTurnStarted(id);
      return;
    }
    switch (event.type) {
      case 'permission_prompt':
        statusDetector.markPermissionWaiting(id);
        break;
      case 'turn_start':
      case 'tool_complete':
        statusDetector.markTurnStarted(id);
        break;
      case 'session_start':
      case 'turn_interrupted':
        statusDetector.markTurnComplete(id);
        break;
      case 'turn_complete':
        statusDetector.markTurnComplete(id, { outcome: 'done' });
        break;
      case 'idle_prompt':
        statusDetector.markTurnComplete(id, { outcome: 'unchanged' });
        break;
    }
  }

  /**
   * Antigravity reports its own status (OSC 7501), so its hooks matter mostly
   * for the conversation id, which nothing else gives. They also carry the
   * turn for a version that doesn't report.
   */
  private handleAntigravityEvent(event: HookEvent): void {
    const nativeId = event.payload?.session_id;
    // A subagent's turns are not the pane's.
    if (typeof nativeId !== 'string' || event.payload?.agent_id) return;
    const session = this.findPaneByConversation('antigravity', event, nativeId, false);
    if (!session) return;
    // Not fully idle: subagents or background commands are still running, and
    // Antigravity starts another turn when they finish.
    const working = event.type === 'turn_start' || event.payload?.fully_idle === false;
    if (working) statusDetector.markTurnStarted(session.id);
    else if (event.type === 'turn_complete') statusDetector.markTurnComplete(session.id, { outcome: 'done' });
  }

  private findPaneByConversation(
    cliTool: 'grok' | 'antigravity', event: HookEvent, nativeId: string, fromSubagent: boolean,
  ): Session | null {
    const isLive = (s: Session | undefined): s is Session =>
      s?.cliTool === cliTool && s.state !== 'stopped' && s.state !== 'dead';
    const origin = this.sessions.get(event.tetherSessionId);
    const pane = isLive(origin) ? origin : null;
    if (pane?.toolSessionId === nativeId) return pane;
    const owner = [...this.sessions.values()].find(s => isLive(s) && s.toolSessionId === nativeId);
    if (owner) return owner;
    if (!pane || fromSubagent) return pane;
    return this.adoptConversation(pane, nativeId, event) ? pane : null;
  }

  /**
   * `/clear` and an in-pane `/resume` move the pane to another conversation,
   * and the CLI reports only the new one starting. A nested `grok -p` or
   * `agy -p` looks the same, but it can only run while this pane's own turn is
   * in progress. This is also how an Antigravity pane first learns its id.
   */
  private adoptConversation(session: Session, nativeId: string, event: HookEvent): boolean {
    if (event.type !== 'session_start' && event.type !== 'turn_start') return false;
    if (!NATIVE_SESSION_ID_RE.test(nativeId)) return false;
    if (statusDetector.isHookTurnOpen(session.id)) return false;
    session.toolSessionId = nativeId;
    log.info('Pane moved to another conversation', { id: session.id, cliTool: session.cliTool });
    this.callbacksMap.get(session.id)?.onUpdate?.(session.id, session.toInfo());
    return true;
  }

  private handleCodexStatusEvent(session: Session, event: HookEvent): boolean {
    if (session.cliTool === 'claude') {
      this.notifyLifecycle(o => o.onCodexExecEvent?.(session, event));
      return true;
    }
    if (!this.handleCodexLifecycleEvent(session, event)) return true;
    switch (event.type) {
      case 'session_start':
      case 'turn_interrupted':
      case 'session_end':
        statusDetector.markTurnComplete(session.id);
        return true;
      case 'turn_start':
      case 'tool_complete':
      case 'compact_start':
      case 'compact_complete':
        statusDetector.markTurnStarted(session.id);
        return true;
      case 'subagent_start':
      case 'subagent_stop':
        return true;
      default:
        return false;
    }
  }

  /** Returns true for rejected or consumed events, false for parent turn hooks. */
  private handleClaudeAgentEvent(session: Session, event: HookEvent): boolean {
    if (session.cliTool !== 'claude') return true;
    const nativeId = event.payload?.session_id;
    const agentId = boundedMetadataString(event.payload?.agent_id, 256);
    if (typeof nativeId === 'string' && session.toolSessionId && nativeId !== session.toolSessionId) {
      // Another Claude process that inherited this pane's Tether env (a nested
      // `claude -p`, a background fork) must never drive the pane's status.
      // The one exception is the conversation the pane itself just moved to.
      if (event.type === 'session_start' && !agentId) this.adoptClaudeConversation(session, nativeId, event);
      return true;
    }
    switch (event.type) {
      case 'session_end':
      case 'session_start':
        if (!agentId) this.noteClaudeSessionBoundary(session, event);
        return true;
      case 'subagent_start':
      case 'subagent_stop':
        if (agentId) this.noteSubagentLifecycle(session, agentId, event.type === 'subagent_start');
        return true;
      default:
        return agentId
          ? this.handleClaudeSubagentHook(session, agentId, event)
          : this.handleClaudeIdlePrompt(session, event);
    }
  }

  private noteSubagentLifecycle(session: Session, agentId: string, started: boolean): void {
    if (started) statusDetector.markSubagentStarted(session.id, agentId);
    else statusDetector.markSubagentStopped(session.id, agentId);
    this.notifyLifecycle(o => o.onSubagentEvent?.(session));
  }

  /** The parent's own hooks: only its idle prompt is consumed here. */
  private handleClaudeIdlePrompt(session: Session, event: HookEvent): boolean {
    if (event.type !== 'idle_prompt') return false;
    // Claude raises its idle prompt only once no background agent is still
    // running, so this is the one completion that need not wait for them.
    const hadSubagents = statusDetector.getActiveSubagentIds(session.id).length > 0;
    statusDetector.markTurnComplete(session.id, { authoritative: true, outcome: 'unchanged' });
    if (hadSubagents) this.notifyLifecycle(o => o.onSubagentEvent?.(session));
    return true;
  }

  /**
   * Subagents inherit the same configured hooks and Tether env. Their
   * activity and Stop events cannot start or complete the parent turn.
   */
  private handleClaudeSubagentHook(session: Session, agentId: string, event: HookEvent): boolean {
    switch (event.type) {
      case 'turn_complete':
        statusDetector.markSubagentStopped(session.id, agentId);
        this.notifyLifecycle(o => o.onSubagentEvent?.(session));
        return true;
      case 'idle_prompt':
        return true;
      case 'turn_start':
      case 'tool_start':
      case 'tool_complete':
      case 'elicitation_complete':
      case 'elicitation_response':
        statusDetector.markSubagentActivity(session.id, agentId);
        return true;
      default:
        return false;
    }
  }

  /**
   * A session boundary reported for the conversation this pane is already in.
   * Only an end caused by `/clear` or `/resume` opens the window in which a
   * different conversation may be adopted; anything else closes it.
   */
  private noteClaudeSessionBoundary(session: Session, event: HookEvent): void {
    const reason = boundedMetadataString(event.payload?.reason, 64);
    if (
      event.type === 'session_end' &&
      event.payload?.session_id === session.toolSessionId &&
      reason && CLAUDE_SWITCH_REASONS.has(reason)
    ) {
      session.claudeSwitchPending = { reason, expiresAt: Date.now() + CLAUDE_SWITCH_WINDOW_MS };
      return;
    }
    session.claudeSwitchPending = null;
  }

  /**
   * A session start arrived under a different native id. Follow it only when
   * this pane's own conversation just ended the matching way; otherwise it is
   * some other Claude process and stays ignored, as every mismatched event is.
   */
  private adoptClaudeConversation(session: Session, nativeId: string, event: HookEvent): void {
    const pending = session.claudeSwitchPending;
    if (!pending || Date.now() > pending.expiresAt) return;
    if (boundedMetadataString(event.payload?.source, 64) !== pending.reason) return;
    if (!NATIVE_SESSION_ID_RE.test(nativeId)) return;
    session.claudeSwitchPending = null;

    const previousId = session.toolSessionId;
    session.toolSessionId = nativeId;
    session.claudeSessionId = nativeId;
    log.info('Claude conversation switched in pane', { id: session.id, reason: pending.reason });

    if (session.restartRemoteUsage) {
      session.usageSessionId = `remote-pending:${session.id}`;
      session.restartRemoteUsage(nativeId);
    } else if (!session.usageSessionId) {
      // Mirrors the create-time tracking and exit-time untracking in the IPC
      // layer, which key off `claudeSessionId`.
      if (previousId) usageService.untrackSession(previousId);
      usageService.trackSession(nativeId, session.workingDir, 'claude', session.environmentId ?? undefined);
    }

    // The previous conversation's turn, subagents and prompts ended with it.
    statusDetector.markTurnComplete(session.id, { authoritative: true });
    this.callbacksMap.get(session.id)?.onUpdate?.(session.id, session.toInfo());
    this.notifyLifecycle(o => o.onSubagentEvent?.(session));
  }

  /**
   * A local Codex pane still waiting for its rollout file learns its thread id
   * from its own hooks. Only SessionStart and UserPromptSubmit count: the
   * pane's thread reports those before it can start a nested `codex exec`,
   * whose hooks carry the same Tether session. Events from a spawned agent
   * thread carry an agent id and never count.
   */
  private adoptCodexThread(session: Session, type: CodexLifecycleEventType, metadata: CodexLifecycleMetadata): void {
    if (type !== 'session_start' && type !== 'turn_start') return;
    const threadId = metadata.toolSessionId;
    if (metadata.agentId || !threadId || !NATIVE_SESSION_ID_RE.test(threadId)) return;
    if (!claimCodexSessionId(threadId)) return;
    session.codexDetectCancel?.();
    log.info('Codex session id reported by hook', { id: session.id });
    this.attachCodexSessionId(session, threadId);
  }

  /** Record a local Codex pane's thread id and start attributing its usage. */
  private attachCodexSessionId(session: Session, threadId: string): void {
    session.toolSessionId = threadId;
    // Codex doesn't go through the create-time trackSession in the IPC layer
    // (the id isn't known yet there). Track it here so the per-environment
    // rollup attributes the cost without waiting for the periodic backfill.
    usageService.trackSession(threadId, session.workingDir, 'codex', session.environmentId ?? undefined);
    this.callbacksMap.get(session.id)?.onUpdate?.(session.id, session.toInfo());
  }

  private handleCodexLifecycleEvent(session: Session, event: HookEvent): boolean {
    if (session.cliTool !== 'codex') return false;
    if (!CODEX_LIFECYCLE_TYPES.has(event.type as CodexLifecycleEventType)) return false;

    const metadata = sanitizeCodexLifecycleMetadata(event.payload);
    if (!metadata) return false;
    if (!session.toolSessionId && session.codexDetectCancel) {
      this.adoptCodexThread(session, event.type as CodexLifecycleEventType, metadata);
    }
    if (
      session.toolSessionId &&
      metadata.toolSessionId &&
      metadata.toolSessionId !== session.toolSessionId
    ) {
      return false;
    }
    if (isStaleCodexLifecycleEvent(session.activity, event.type as CodexLifecycleEventType, metadata)) return false;
    const next = reduceCodexSessionActivity(
      session.activity ?? undefined,
      event.type as CodexLifecycleEventType,
      metadata,
    );
    if (next === session.activity) return false;
    session.activity = next;
    this.callbacksMap.get(session.id)?.onUpdate?.(session.id, session.toInfo());
    return true;
  }

  async createSession(
    opts: CreateSessionOptions,
    callbacks: SessionCallbacks,
  ): Promise<Session> {
    if (this.disposed) throw new Error('Session manager is disposed');
    const prepared = opts.restoreStopped
      ? { opts, snapshotId: opts.launchSnapshotId, snapshotRow: undefined }
      : resolveLaunchOptions(opts, true);
    opts = prepared.opts;
    const id = uuidv4();
    const cliTool: CliToolId = opts.cliTool || 'claude';
    const label = opts.label || defaultSessionLabel(opts.workingDir, cliTool);
    log.info('Creating session', { id, label, workingDir: opts.workingDir, environmentId: opts.environmentId, cliTool });
    const session = new Session(id, label, opts.workingDir, {
      environmentId: opts.environmentId,
      cliTool,
      customCliBinary: opts.customCliBinary,
      worktreeOf: opts.worktreeOf,
    });
    this.sessions.set(id, session);
    this.callbacksMap.set(id, callbacks);
    session.alwaysOnId = opts.alwaysOnId;
    session.parked = opts.parked === true;
    session.groupId = normalizeGroupId(opts.groupId);
    session.launchSnapshotId = prepared.snapshotId;
    const savedBackgroundId = cliTool === 'claude' && isBackgroundId(opts.backgroundId) ? opts.backgroundId : undefined;
    if (opts.restoreStopped) {
      session.state = 'stopped';
      session.backgroundId = savedBackgroundId;
      session.toolSessionId = opts.resumeToolSessionId || opts.resumeClaudeSessionId || null;
      session.claudeSessionId = cliTool === 'claude' ? session.toolSessionId : null;
      return session;
    }
    this.creatingSessions.add(session);
    const isCurrent = () => !this.disposed && this.sessions.get(id) === session;
    const cancellationError = () => new Error('Session creation was canceled');
    const assertCurrent = (lateTransport?: SessionTransport) => {
      if (isCurrent()) return;
      this.cleanupFailedCreation(session, lateTransport);
      throw cancellationError();
    };

    // Compute the hook env up front so we know whether this session is
    // actually hook-wired before we register it with the status detector.
    // Dispatch is environment-aware: local sessions get the bridge env
    // directly (keyed only on `id`, so safe to compute here); SSH/Coder
    // sessions must never inherit the local socket/token (the CLI runs on
    // another machine where that address is meaningless — and a non-empty env
    // would wrongly mark them hookCapable). They consult the remote hook
    // service instead, which installs the overlay + helper on opted-in SSH
    // hosts and returns an env-file pointer. That call is bounded (~8s) and
    // never throws — on timeout/failure it returns `{}` and the session
    // launches with cadence-only detection.
    // A session that keeps running has no environment of its own to carry them;
    // it reports its status in the terminal stream.
    const keepRunning = cliTool === 'claude' && !opts.alwaysOnId && (opts.keepRunning === true || savedBackgroundId !== undefined);
    const hookEnvRow = opts.environmentId ? getEnvironment(opts.environmentId) : null;
    let hookEnv: Record<string, string> = {};
    if (!keepRunning) {
      hookEnv = !hookEnvRow || hookEnvRow.type === 'local'
        ? hookEnvForSession(id, cliTool)
        : await envForRemoteSession(id, hookEnvRow, cliTool);
    }
    assertCurrent();
    const hookCapable = Object.keys(hookEnv).length > 0;

    // Sessions with no hook env (toggle off, install failed, remote transport)
    // register hookCapable=false so the byte-level cadence fallback stays
    // engaged — otherwise a Claude/Codex session whose hooks never fire would
    // sit "running" until the 10-minute safety timeout.
    statusDetector.register(id, cliTool, { hookCapable });

    let transport: SessionTransport;
    try {
      transport = await createTransport(opts.environmentId);
    } catch (err) {
      log.error('Transport creation failed', { id, error: err instanceof Error ? err.message : String(err) });
      const canceled = !isCurrent();
      this.cleanupFailedCreation(session);
      throw canceled ? cancellationError() : err;
    }
    assertCurrent(transport);
    session.transport = transport;

    // A remote transport's output before start() resolves is Tether's own
    // connection setup, not the CLI.
    let remoteSetup = !(transport instanceof LocalTransport);
    const reports = remoteSetup && keepRunning ? new KeepRunningReportReader() : null;
    transport.onData((data: string) => {
      if (!isCurrent()) return;
      statusDetector.feedData(id, data);
      if (remoteSetup) return;
      const report = reports?.feed(data);
      if (report) this.noteKeepRunningReport(session, report);
      callbacks.onData(id, data);
    });

    transport.onExit((exitInfo) => {
      const { exitCode } = exitInfo;
      if (!isCurrent() || session.transport !== transport) return;
      log.info('Session exited', { id, exitCode });
      session.activity = null;
      remoteUsageService.stop(id);
      // A Codex rollout is written by the time its CLI exits, or never.
      session.codexDetectFinalCheck?.();
      session.antigravityDetect?.finalCheck();
      const requestedStop = this.stoppingIds.has(id);
      statusDetector.markExited(id, requestedStop ? 0 : exitCode);
      session.transport = null;
      callbacks.onExit(id, { exitCode, signal: exitInfo.signal });
      if (session.backgroundId && !requestedStop) void this.noteDetached(session, session.backgroundId);

      // Surface unexpected exits as a desktop notification. Clean exits
      // (exitCode 0) are usually user-initiated stops and are intentionally
      // quiet — the user just clicked the menu item or typed `exit`.
      const exitKind = classifyExit(exitCode);
      if (!requestedStop && exitKind && this.notifier) {
        this.notifier.fire(exitKind, this.projectForNotification(session));
      }
    });

    // Resolve env var cascade: app defaults -> environment -> profile -> session override
    const { getDb } = await import('../db/database');
    assertCurrent();
    const appEnvVars = decryptEnvVarsRecord(getDb().defaultEnvVars || {});
    let envEnvVars: Record<string, string> = {};
    if (opts.environmentId) {
      const envRow = getEnvironment(opts.environmentId);
      if (envRow?.env_vars) {
        try { envEnvVars = JSON.parse(envRow.env_vars); } catch { /* ignore */ }
      }
    }
    let profileEnvVars: Record<string, string> = {};
    let profileCliFlags: string[] = [];
    if (opts.profileId) {
      const profile = getProfile(opts.profileId);
      if (profile?.env_vars) {
        try { profileEnvVars = JSON.parse(profile.env_vars); } catch { /* ignore */ }
      }
      if (profile) {
        session.launchProfileName = profile.name;
        const perToolProfileFlags = parseCliFlagsPerTool(profile.cli_flags_per_tool);
        profileCliFlags = perToolProfileFlags[cliTool] || (cliTool === 'claude' ? parseStringArray(profile.cli_flags) : []);
      }
    }
    const mergedEnv: Record<string, string> = {
      ...appEnvVars,
      ...envEnvVars,
      ...profileEnvVars,
      ...(opts.env || {}),
    };

    // Resolve any vault:// refs in the merged env. Failure aborts the session.
    let resolvedEnv: Record<string, string>;
    try {
      resolvedEnv = await resolveAll(mergedEnv);
      assertCurrent();
      session.maintenanceEnv = { ...resolvedEnv };
      // Layer the hook-bridge env (computed above) on top, AFTER vault
      // resolution. The hook env is short-lived and process-local — we never
      // want it to traverse the vault layer (which would log/error on opaque
      // values), and the user can never override these keys via their own env
      // config.
      Object.assign(resolvedEnv, hookEnv);
    } catch (err) {
      log.error('Env var resolution failed', { id, error: err instanceof Error ? err.message : String(err) });
      const canceled = !isCurrent();
      this.cleanupFailedCreation(session);
      throw canceled ? cancellationError() : err;
    }

    // Resolve CLI flags: tool-scoped app defaults + profile + session-specific
    const perToolFlags = getDb().defaultCliFlagsPerTool || {};
    const appCliFlags = perToolFlags[cliTool] || [];
    let resolvedCliArgs = [...appCliFlags, ...profileCliFlags, ...(opts.cliArgs || [])];
    if (opts.disabledInheritedFlags?.length) {
      const disabled = new Set(opts.disabledInheritedFlags);
      resolvedCliArgs = resolvedCliArgs.filter(f => !disabled.has(f));
    }
    if (cliTool === 'codex') session.codexLaunch = getCodexLaunchSettings(resolvedCliArgs);

    // Resolve which CLI tool binary to launch. For 'custom', the binary
    // name comes from the session creation options.
    const binaryName = getCliBinary(cliTool, { cliBinary: opts.customCliBinary });

    // Decide on the tool-native session id. Only local sessions can verify
    // on-disk history; SSH/Coder history is remote and transport-specific.
    let toolSessionId: string | undefined;
    let resumeId: string | undefined;
    const requestedResumeId = opts.resumeToolSessionId || (cliTool === 'claude' ? opts.resumeClaudeSessionId : undefined);
    if (toolSupportsResume(cliTool) && transport instanceof LocalTransport) {
      if (cliTool === 'claude' && requestedResumeId && transcriptExists(opts.workingDir, requestedResumeId)) {
        // Resume the existing transcript and reuse the same id going forward.
        resumeId = requestedResumeId;
        toolSessionId = requestedResumeId;
        session.resumed = true;
      } else if (cliTool === 'claude') {
        // Fresh Claude session: pin a new id so we can resume it next launch.
        toolSessionId = uuidv4();
      }
      session.claudeSessionId = cliTool === 'claude' ? toolSessionId || null : null;
      if (cliTool === 'codex' && requestedResumeId && codexTranscriptExists(opts.workingDir, requestedResumeId)) {
        resumeId = requestedResumeId;
        toolSessionId = requestedResumeId;
        session.resumed = true;
      }
      if (cliTool === 'copilot' && requestedResumeId && copilotTranscriptExists(opts.workingDir, requestedResumeId)) {
        resumeId = requestedResumeId;
        toolSessionId = requestedResumeId;
        session.resumed = true;
      }
      // OpenCode's local history check shells out to `opencode session list`.
      // Verify the saved conversation before resuming; the CLI's handling of
      // missing ids can vary between versions.
      if (cliTool === 'opencode' && requestedResumeId && await opencodeTranscriptExists(opts.workingDir, requestedResumeId, resolvedEnv)) {
        resumeId = requestedResumeId;
        toolSessionId = requestedResumeId;
        session.resumed = true;
      }
      if (cliTool === 'grok') {
        if (requestedResumeId && grokTranscriptExists(opts.workingDir, requestedResumeId, getGrokHome(resolvedEnv))) {
          resumeId = requestedResumeId;
          session.resumed = true;
        }
        // Like Claude, a fresh Grok conversation takes an id we choose.
        toolSessionId = resumeId ?? uuidv4();
      }
      if (cliTool === 'antigravity' && requestedResumeId && antigravityTranscriptExists(requestedResumeId)) {
        resumeId = requestedResumeId;
        toolSessionId = requestedResumeId;
        session.resumed = true;
      }
      if (requestedResumeId && !resumeId) session.resumeOutcome = 'fresh';
      session.toolSessionId = toolSessionId || null;
    }

    const remote = !(transport instanceof LocalTransport);
    if (remote && (cliTool === 'claude' || cliTool === 'codex' || cliTool === 'opencode' || cliTool === 'grok' || cliTool === 'antigravity')) {
      // Remote history belongs to the remote CLI, not this machine. Pass the
      // exact saved id through and let the CLI report missing history rather
      // than silently opening an unrelated conversation.
      if (requestedResumeId) {
        resumeId = requestedResumeId;
        toolSessionId = requestedResumeId;
        // Remote CLIs can start fresh even with a saved id. Never claim success from the request alone.
        session.resumeOutcome = 'requested';
      } else if (cliTool === 'claude' || cliTool === 'grok') {
        toolSessionId = uuidv4();
      }
      session.toolSessionId = toolSessionId || null;
      session.claudeSessionId = cliTool === 'claude' ? toolSessionId || null : null;
    }

    const keepIssue = keepRunning ? findKeepRunningIssue({
      env: session.maintenanceEnv, cliArgs: resolvedCliArgs,
      asRoot: transport instanceof SSHTransport ? transport.runsAsRoot() : process.getuid?.() === 0,
    }) : undefined;
    // A session being ended right now would end again after it was reopened.
    if (savedBackgroundId) await this.endingBackground.get(savedBackgroundId)?.catch(() => { /* reported where it was stopped */ });
    if (keepRunning && !remote) {
      const opened = await openLocalSession(localClaude(binaryName, opts.workingDir), {
        backgroundId: savedBackgroundId, resumeId, args: backgroundArgs(label, resolvedCliArgs), issue: keepIssue,
      });
      if (typeof opened === 'string') {
        session.keepRunningIssue = opened;
      } else {
        session.backgroundId = opened.id;
        session.resumed = opened.id === savedBackgroundId || opened.sessionId === resumeId;
        if (session.resumed) session.resumeOutcome = undefined;
        toolSessionId = opened.sessionId;
        session.toolSessionId = opened.sessionId;
        session.claudeSessionId = opened.sessionId;
        // Removed while it was being opened. Quitting leaves it running.
        if (!isCurrent() && !this.disposed) void this.endBackground(session).catch(() => { /* logged there */ });
      }
    }
    if (keepRunning && remote) {
      if (!savedBackgroundId) session.keepRunningIssue = keepIssue;
      // Known before the machine confirms it, so that removing the row this one replaces does not end it.
      session.backgroundId = savedBackgroundId;
    }

    const remoteUsage = remote && (cliTool === 'claude' || cliTool === 'codex');
    if (remoteUsage) {
      // A non-secret process marker lets the side channel identify Codex's
      // open rollout file. It is never read from or injected into PTY output.
      resolvedEnv.TETHER_USAGE_SESSION_ID = id;
      session.usageSessionId = `remote-pending:${id}`;
      session.remoteUsageStatus = 'pending';
    }

    assertCurrent();
    try {
      await transport.start({
        workingDir: opts.workingDir,
        env: resolvedEnv,
        cols: 80,
        rows: 24,
        cliArgs: resolvedCliArgs.length > 0 ? resolvedCliArgs : undefined,
        cliTool,
        binaryName,
        ...(session.backgroundId && !remote ? { command: { file: binaryName, args: ['attach', session.backgroundId] } } : {}),
        ...(keepRunning && remote && !session.keepRunningIssue ? {
          keepRunning: { id: savedBackgroundId, resumeId, start: !keepIssue, args: backgroundArgs(label, resolvedCliArgs) },
        } : {}),
        toolSessionId,
        resumeToolSessionId: resumeId,
        claudeSessionId: cliTool === 'claude' ? toolSessionId : undefined,
        resumeClaudeSessionId: cliTool === 'claude' ? resumeId : undefined,
        cloneUrl: opts.cloneUrl,
      });
      remoteSetup = false;
      // A pending start can allocate resources after teardown already disposed
      // the transport. Its captured instance must be cleaned again on settling.
      if (!isCurrent()) throw cancellationError();
      if (prepared.snapshotRow) {
        persistLaunchSnapshot(prepared.snapshotRow);
      }
    } catch (err) {
      log.error('Transport start failed', { id, error: err instanceof Error ? err.message : String(err) });
      const canceled = !isCurrent();
      this.cleanupFailedCreation(session, transport);
      // Started for this launch only, so nothing else would ever show it.
      if (session.backgroundId && !savedBackgroundId) void this.endBackground(session).catch(() => { /* logged there */ });
      throw canceled ? cancellationError() : err;
    }

    // The session got in (an SSH session with sudo only starts once sudo accepted
    // the password), so credentials a side-channel reader was refused with work again.
    if (opts.environmentId && !(transport instanceof LocalTransport)) clearRemoteAuthFailure(opts.environmentId);

    if (remoteUsage && session.transport && this.sessions.has(id) && opts.environmentId) {
      const coder = transport instanceof CoderTransport;
      const separator = opts.workingDir.indexOf('::');
      const target: RemoteProbeTarget = {
        environmentId: opts.environmentId,
        workspace: coder ? (separator < 0 ? opts.workingDir : opts.workingDir.slice(0, separator)).trim() : '',
        workingDir: coder ? (separator < 0 ? '.' : opts.workingDir.slice(separator + 2) || '.') : opts.workingDir,
        home: resolvedEnv.HOME,
        claudeHome: resolvedEnv.CLAUDE_CONFIG_DIR,
        codexHome: resolvedEnv.CODEX_HOME,
      };
      session.remoteProbe = target;
      // Each (re)start gets its own generation so a reply still in flight for
      // the conversation the pane left cannot put that id back.
      let usageGeneration = 0;
      const startRemoteUsage = (nativeSessionId: string | undefined) => {
        const generation = ++usageGeneration;
        const isCurrentReader = () => generation === usageGeneration && this.sessions.has(id);
        remoteUsageService.start({
          sessionId: id, cli: cliTool as 'claude' | 'codex', ...target,
          nativeSessionId,
          onSource: (key, nativeId) => {
            if (!isCurrentReader()) return;
            session.usageSessionId = key;
            session.toolSessionId = nativeId;
            if (cliTool === 'claude') session.claudeSessionId = nativeId;
            callbacks.onUpdate?.(id, session.toInfo());
          },
          onStatus: status => {
            if (!isCurrentReader() || session.remoteUsageStatus === status) return;
            session.remoteUsageStatus = status;
            callbacks.onUpdate?.(id, session.toInfo());
          },
        });
      };
      startRemoteUsage(toolSessionId);
      if (cliTool === 'claude') {
        session.restartRemoteUsage = nativeSessionId => {
          if (this.sessions.get(id) === session && session.transport) startRemoteUsage(nativeSessionId);
        };
      }
    }

    // Codex doesn't accept a pre-assigned session id — it mints one and writes
    // it to a new jsonl under ~/.codex/sessions once the first prompt is sent.
    // Watch for that file so we can resume *this* conversation on next launch
    // instead of guessing "whatever was latest in the folder". The watch lasts
    // until the file appears or the CLI exits; a Codex hook can supply the id
    // sooner.
    if (cliTool === 'codex' && transport instanceof LocalTransport && !resumeId) {
      const handle = detectNewCodexSession({ workingDir: opts.workingDir });
      session.codexDetectCancel = handle.cancel;
      session.codexDetectFinalCheck = handle.finalCheck;
      handle.promise.then((detectedId) => {
        session.codexDetectCancel = null;
        session.codexDetectFinalCheck = null;
        if (!detectedId) return;
        if (!this.sessions.has(session.id) || session.toolSessionId) {
          // Removed meanwhile, or a hook already named this pane's thread.
          if (session.toolSessionId !== detectedId) releaseCodexSessionClaim(detectedId);
          return;
        }
        this.attachCodexSessionId(session, detectedId);
      }).catch(() => {
        session.codexDetectCancel = null;
        session.codexDetectFinalCheck = null;
        log.warn('Could not attach detected Codex session metadata');
      });
    }

    // Copilot mints its session UUID at spawn (the dirname under
    // ~/.copilot/session-state/). Watch for the new dir so we can resume this
    // exact conversation later instead of opening copilot's own picker.
    if (cliTool === 'copilot' && transport instanceof LocalTransport && !resumeId) {
      const handle = detectNewCopilotSession({ workingDir: opts.workingDir });
      session.copilotDetectCancel = handle.cancel;
      handle.promise.then((detectedId) => {
        session.copilotDetectCancel = null;
        if (!detectedId || !this.sessions.has(session.id)) return;
        session.toolSessionId = detectedId;
        callbacks.onUpdate?.(session.id, session.toInfo());
      }).catch(() => {
        session.copilotDetectCancel = null;
        log.warn('Could not attach detected Copilot session metadata');
      });
    }

    // Antigravity picks its id when the first prompt is sent. Its hooks report
    // the exact one; without them, take the next new conversation in the folder.
    if (cliTool === 'antigravity' && transport instanceof LocalTransport && !resumeId && !hookCapable) {
      const handle = detectNewAntigravitySession({ workingDir: opts.workingDir });
      session.antigravityDetect = handle;
      handle.promise.then((detectedId) => {
        session.antigravityDetect = null;
        if (!detectedId) return;
        if (!this.sessions.has(session.id)) {
          releaseAntigravitySessionClaim(detectedId);
          return;
        }
        session.toolSessionId = detectedId;
        callbacks.onUpdate?.(session.id, session.toInfo());
      }).catch(() => {
        session.antigravityDetect = null;
        log.warn('Could not attach detected Antigravity session metadata');
      });
    }

    // OpenCode also assigns its `ses_…` id at first turn. Poll its CLI to
    // capture the new id so we can attach to it next launch.
    if (cliTool === 'opencode' && transport instanceof LocalTransport && !resumeId) {
      const handle = detectNewOpencodeSession({ workingDir: opts.workingDir, env: resolvedEnv });
      session.opencodeDetectCancel = handle.cancel;
      handle.promise.then((detectedId) => {
        session.opencodeDetectCancel = null;
        if (!detectedId || !this.sessions.has(session.id)) return;
        session.toolSessionId = detectedId;
        // Match the native database to this launch's source-location overrides.
        usageService.trackSession(detectedId, opts.workingDir, 'opencode', opts.environmentId ?? undefined, { env: resolvedEnv });
        callbacks.onUpdate?.(session.id, session.toInfo());
      }).catch(() => {
        session.opencodeDetectCancel = null;
        log.warn('Could not attach detected OpenCode session metadata');
      });
    }

    this.creatingSessions.delete(session);
    this.notifyLifecycle(o => o.onCreated?.(session));

    if (cliTool === 'opencode' && transport instanceof LocalTransport && resumeId) {
      usageService.trackSession(resumeId, opts.workingDir, 'opencode', opts.environmentId ?? undefined, { env: resolvedEnv });
    }
    return session;
  }

  private cleanupSessionResources(session: Session, transport = session.transport): void {
    if (session.transport === transport) session.transport = null;
    try { transport?.dispose(); } catch (err) {
      log.warn('Transport cleanup failed', { id: session.id, error: err instanceof Error ? err.message : String(err) });
    }
  }

  private cleanupFailedCreation(session: Session, transport = session.transport): void {
    this.creatingSessions.delete(session);
    if (this.sessions.get(session.id) === session) {
      this.sessions.delete(session.id);
      this.callbacksMap.delete(session.id);
    }
    statusDetector.unregister(session.id);
    detachRemoteSession(session.id);
    this.cleanupSessionResources(session, transport);
  }

  getSession(id: string): Session | undefined {
    return this.sessions.get(id);
  }

  listSessions(): Session[] {
    return Array.from(this.sessions.values());
  }

  renameSession(id: string, label: string): void {
    const session = this.sessions.get(id);
    if (session) {
      session.label = label;
    }
  }

  /** Settles once a session that keeps running has been ended too, and rejects if it could not be. */
  removeSession(id: string): Promise<void> {
    const session = this.sessions.get(id);
    if (session) {
      this.sessions.delete(id);
      this.callbacksMap.delete(id);
      this.creatingSessions.delete(session);
      log.info('Removing session', { id });
      remoteUsageService.stop(id);
      statusDetector.unregister(id);
      // Revoke any per-session hook token. No-op for local sessions (they use
      // the boot-global token); remote sessions get scoped tokens, so a
      // torn-down session can't keep authorizing hook frames.
      revokeHookSessionToken(id);
      // Detach from the remote hook agent (refcount−−; the last session on an
      // env uninstalls the host's overlays and drops the control connection).
      detachRemoteSession(id);
      session.codexDetectCancel?.();
      session.copilotDetectCancel?.();
      session.antigravityDetect?.cancel();
      session.opencodeDetectCancel?.();
      if (session.cliTool === 'codex') releaseCodexSessionClaim(session.toolSessionId);
      if (session.cliTool === 'copilot') releaseCopilotSessionClaim(session.toolSessionId);
      if (session.cliTool === 'antigravity') releaseAntigravitySessionClaim(session.toolSessionId);
      if (session.cliTool === 'opencode') releaseOpencodeSessionClaim(session.toolSessionId);
      this.cleanupSessionResources(session);
      this.notifyLifecycle(o => o.onRemoved?.(id));
      // Restarting opens the session again before its old row goes.
      const reopened = [...this.sessions.values()].some(other => other.backgroundId === session.backgroundId);
      if (session.backgroundId && !reopened) return this.endBackground(session);
    }
    return Promise.resolve();
  }

  /** Ends a session in Claude's background service. Its conversation is kept. */
  private endBackground(session: Session): Promise<void> {
    const backgroundId = session.backgroundId!;
    const ending = this.endingBackground.get(backgroundId) ?? this.stopBackground(session, backgroundId);
    this.endingBackground.set(backgroundId, ending);
    ending.catch(err => {
      log.warn('Could not stop a session that keeps running', { id: session.id, error: err instanceof Error ? err.message : String(err) });
    }).finally(() => {
      if (this.endingBackground.get(backgroundId) === ending) this.endingBackground.delete(backgroundId);
    });
    return ending;
  }

  private async stopBackground(session: Session, backgroundId: string): Promise<void> {
    const binary = getCliBinary('claude');
    const env = session.environmentId ? getEnvironment(session.environmentId) : undefined;
    if (session.environmentId && !env) throw new Error('Its environment no longer exists');
    if (!env || env.type === 'local') return stopLocalSession(localClaude(binary, os.homedir()), backgroundId);
    const workingDir = env.type === 'coder' ? session.workingDir.split('::')[0] : '~';
    return stopRemoteSession(await createTransport(env.id), { workingDir, binary, id: backgroundId });
  }

  /** The machine said whether the session keeps running there, and as which conversation. */
  private noteKeepRunningReport(session: Session, report: KeepRunningReport): void {
    if ('issue' in report) {
      session.keepRunningIssue = report.issue;
      session.backgroundId = undefined;
    } else {
      session.backgroundId = report.id;
      session.toolSessionId = report.sessionId;
      session.claudeSessionId = report.sessionId;
      session.restartRemoteUsage?.(report.sessionId);
    }
    this.callbacksMap.get(session.id)?.onUpdate?.(session.id, session.toInfo());
  }

  /**
   * The terminal ended without a stop: the user left the session with Ctrl+Z or
   * `/exit`, or the connection dropped. On a remote machine it then goes on.
   */
  private async noteDetached(session: Session, backgroundId: string): Promise<void> {
    const env = session.environmentId ? getEnvironment(session.environmentId) : undefined;
    const remote = env !== undefined && env.type !== 'local';
    const running = remote || (await findLocalSession(localClaude(getCliBinary('claude'), os.homedir()), backgroundId))?.running === true;
    if (!running || session.transport || this.sessions.get(session.id) !== session) return;
    session.detached = true;
    this.callbacksMap.get(session.id)?.onUpdate?.(session.id, session.toInfo());
  }

  writeToSession(id: string, data: string): void {
    statusDetector.feedInput(id, data);
    this.sessions.get(id)?.transport?.write(data);
  }

  resizeSession(id: string, cols: number, rows: number): void {
    this.sessions.get(id)?.transport?.resize(cols, rows);
  }

  /**
   * Sessions currently in the grace period between a graceful stop() and the
   * forced kill() escalation. A second stopSession() call during this window
   * immediately escalates to kill().
   */
  private stoppingIds = new Set<string>();
  /** Sessions in Claude's background service that are being ended, by Claude's id. */
  private readonly endingBackground = new Map<string, Promise<void>>();

  /**
   * Unified stop: tries a graceful transport.stop() first, then auto-escalates
   * to transport.kill() after ~3 seconds if the session hasn't terminated.
   *
   * If called a second time while the grace period is active, escalates to
   * kill() immediately (double-click-to-force pattern).
   */
  async stopSession(id: string): Promise<void> {
    const session = this.sessions.get(id);
    if (!session?.transport) return;

    // Second call during grace period → immediate kill
    if (this.stoppingIds.has(id)) {
      log.warn('Stop called again during grace period, escalating to kill', { id });
      this.forceKill(id);
      return;
    }

    log.info('Stopping session (graceful)', { id });
    this.stoppingIds.add(id);

    // Closing the terminal would only leave this one running unseen.
    if (session.backgroundId) {
      try {
        await this.endBackground(session);
      } catch (err) {
        this.stoppingIds.delete(id);
        throw err;
      }
      // Its terminal usually ends with it. A remote one leaves a shell to close.
      if (!session.transport) this.stoppingIds.delete(id);
      if (!this.stoppingIds.has(id)) return;
    }

    // Kick off the graceful stop (non-blocking — SSH stop sends Ctrl+C / exit
    // and resolves; local stop calls ptyProcess.kill which may resolve quickly).
    try {
      await session.transport.stop();
    } catch {
      // If the graceful stop itself throws, escalate immediately.
      if (this.stoppingIds.has(id) && session.transport) {
        log.warn('Graceful stop threw, escalating to kill', { id });
        this.forceKill(id);
      }
      return;
    }

    // If the transport already disconnected during the await, we're done.
    if (!session.transport) {
      this.stoppingIds.delete(id);
      return;
    }

    // Wait up to 3 seconds for the session to terminate on its own.
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => {
        // Grace period expired — force-kill if still alive.
        if (this.stoppingIds.has(id) && session.transport) {
          log.warn('Grace period expired, escalating to kill', { id });
          this.forceKill(id);
        }
        resolve();
      }, 3000);

      // Early exit: transport's onExit fires during the wait → clear timer.
      const checkInterval = setInterval(() => {
        if (!session.transport) {
          clearTimeout(timer);
          clearInterval(checkInterval);
          this.stoppingIds.delete(id);
          resolve();
        }
      }, 100);
    });
  }

  /**
   * Internal forced termination. Destroys the transport, marks the session
   * exited, and cleans up the stopping state. Caller: auto-escalation from
   * stopSession.
   */
  forceKill(id: string): void {
    this.stoppingIds.delete(id);
    const session = this.sessions.get(id);
    if (session && this.creatingSessions.has(session)) {
      this.removeSession(id);
      return;
    }
    if (session?.transport) {
      log.warn('Force-killing session', { id });
      remoteUsageService.stop(id);
      this.stoppingIds.add(id);
      try { session.transport.kill(); } finally { this.stoppingIds.delete(id); }
      // kill() may fire the transport's onExit synchronously; if it did, the
      // normal exit handler already ran the full cleanup and nulled the
      // transport — nothing left to do here.
      if (!session.transport) return;
      // Otherwise the transport's onExit will early-return when it eventually
      // fires (transport already nulled below), so its cleanup must happen
      // here: without it the renderer never receives the exit event. No desktop notification on
      // purpose — a force-kill is user-initiated, not an unexpected exit.
      session.transport = null;
      statusDetector.markExited(id, 0);
      this.callbacksMap.get(id)?.onExit(id, { exitCode: 1 });
    }
  }

  /**
   * Quit-time teardown: dispose every session, then wait (bounded) for the
   * killed PTY processes to really exit. Quitting while native ConPTY
   * teardown is still in flight can crash the process on exit.
   * Returns the number of transports that did not exit in time.
   */
  async shutdown(timeoutMs: number): Promise<number> {
    if (this.disposed) return 0;
    const transports = [...this.sessions.values()]
      .map(session => session.transport)
      .filter((transport): transport is NonNullable<typeof transport> => !!transport);
    this.dispose();
    const results = await Promise.all(transports.map(transport => transport.waitForExit?.(timeoutMs) ?? Promise.resolve(true)));
    const pending = results.filter(exited => !exited).length;
    if (pending > 0) log.warn('PTY processes still running at quit', { pending, timeoutMs });
    return pending;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const sessions = [...this.sessions.values()];
    this.sessions.clear();
    this.callbacksMap.clear();
    this.creatingSessions.clear();
    remoteUsageService.dispose();
    remoteProbeChannels.dispose();
    remoteShells.dispose();
    statusDetector.dispose();
    for (const session of sessions) {
      session.codexDetectCancel?.();
      session.copilotDetectCancel?.();
      session.antigravityDetect?.cancel();
      session.opencodeDetectCancel?.();
      this.cleanupSessionResources(session);
    }
  }
}

export const sessionManager = new SessionManager();
