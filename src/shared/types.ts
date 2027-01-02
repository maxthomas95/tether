import type { CliToolId } from './cli-tools';
import type { KeybindingOverrides } from './keybindings';
import type { CodexSessionActivity } from './codex-activity';
import type { KeepRunningIssue } from './keep-running';

export type { CliToolId };
export type SessionState = 'starting' | 'running' | 'waiting' | 'idle' | 'stopped' | 'dead';
/**
 * Sub-state for `state === 'waiting'`, undefined otherwise. The CLI cannot go
 * on without the user for `'permission'`, `'question'`, `'auth'` (a sign-in)
 * and `'error'` (the turn failed): see `isBlockedReason`. `'done'` means it
 * finished what it was asked. `'idle'` is a prompt with nothing to report: a
 * new conversation, an interrupted turn, or silence nobody explained.
 */
export type WaitingReason = 'idle' | 'done' | 'permission' | 'question' | 'auth' | 'error';
/** Where a session's status comes from: the CLI's own reports, its hooks, or output timing. */
export type StatusSource = 'reported' | 'hook' | 'estimated';
export type EnvironmentType = 'local' | 'ssh' | 'coder';
export type GitProviderType = 'gitea' | 'ado' | 'github';

export interface VaultConfig {
  enabled: boolean;
  addr: string;
  role: string;
  mount: string;
  namespace?: string;
}

export interface VaultStatus {
  enabled: boolean;
  loggedIn: boolean;
  identity?: string;
  expiresAt?: string;
}

export interface VaultPreflightResult {
  /** True when at least one resolved value references Vault AND Vault is configured but not logged in. */
  needsLogin: boolean;
  /** Short human-readable explanation of why login is needed. Present only when needsLogin is true. */
  reason?: string;
}

export interface VaultExpiryWarning {
  expiresAt: string;
}

export interface VaultPlaintextSecret {
  source: 'sshPassword' | 'gitProvider' | 'envVar' | 'envEnvVar';
  // For sshPassword/envEnvVar: the environment id
  // For gitProvider: the provider id
  // For envVar (default): empty
  sourceId?: string;
  // For envVar/envEnvVar: the env var key
  key?: string;
  // Display name for UI
  displayName: string;
  // Suggested vault ref for the migration UI
  suggestedRef: string;
}

export interface MigrateSecretOptions {
  source: VaultPlaintextSecret['source'];
  sourceId?: string;
  key?: string;
  targetRef: string;
}

export interface GitProviderInfo {
  id: string;
  name: string;
  type: GitProviderType;
  baseUrl: string;
  organization?: string;
  /** ADO only: pre-fills the project picker when creating a new repo. */
  defaultProject?: string;
  hasToken: boolean;
  /** When true, the stored token is a `vault://...` reference, not a literal secret. */
  tokenIsVaultRef?: boolean;
  /** The vault reference itself (only set when tokenIsVaultRef is true). Safe to show in UI. */
  tokenVaultRef?: string;
}

export interface AdoProjectInfo {
  id: string;
  name: string;
  description: string;
}

export interface CreateRepoOptions {
  name: string;
  description?: string;
  isPrivate: boolean;
  /** ADO only: project to create the repo under. Required for ADO. */
  adoProject?: { id: string; name: string };
}

export interface GitRepoInfo {
  fullName: string;
  cloneUrl: string;
  description: string;
  defaultBranch: string;
  isPrivate: boolean;
}

export interface CloneProgressInfo {
  phase: 'counting' | 'compressing' | 'receiving' | 'resolving' | 'done' | 'error';
  percent: number;
  message: string;
}

export interface RepoBranchStatus {
  branch: string;
  dirtyCount: number;
}

export interface CreateGitProviderOptions {
  name: string;
  type: GitProviderType;
  baseUrl: string;
  organization?: string;
  /** ADO only: pre-fills the project picker when creating a new repo. */
  defaultProject?: string;
  token: string;
}

export interface CoderConfig {
  /** Path to the `coder` CLI binary. Defaults to `coder` (must be on PATH). */
  binaryPath?: string;
}

export interface CoderWorkspace {
  name: string;
  owner: string;
  status: string;
}

export interface CoderTemplate {
  name: string;
  displayName: string;
  description: string;
  activeVersionId: string;
}

export interface CoderTemplateParam {
  name: string;
  displayName: string;
  description: string;
  type: string;
  defaultValue: string;
  required: boolean;
  options: Array<{ name: string; value: string }>;
}

export interface CreateCoderWorkspaceOptions {
  environmentId: string;
  templateName: string;
  workspaceName: string;
  parameters?: Record<string, string>;
}

export interface EnvironmentInfo {
  id: string;
  name: string;
  type: EnvironmentType;
  config: Record<string, unknown>;
  envVars: Record<string, string>;
  color?: import('./environment-colors').EnvironmentColor;
  sessionCount: number;
}

export interface SavedSession {
  workingDir: string;
  label: string;
  environmentId?: string;
  /** CLI tool used for this session (defaults to 'claude'). */
  cliTool?: string;
  /** Binary name for custom CLI tool. */
  customCliBinary?: string;
  /** Tool-native session id to resume on next launch. */
  toolSessionId?: string;
  /** Legacy UUID of the Claude conversation to resume on next launch. */
  claudeSessionId?: string;
  /** Source repo path when this session was created as a managed worktree. */
  worktreeOf?: string;
  /** Opaque id for main-only encrypted launch intent. */
  launchSnapshotId?: string;
  /** Claude's id for the background session to reopen. */
  backgroundId?: string;
  /** Renderer recovery metadata: retry this entry on the next app launch. */
  restorePending?: boolean;
  /** Retain a sidebar row without launching a process at startup. */
  stopped?: boolean;
  /** Restore this row quietly, including during startup. */
  parked?: boolean;
  /** Named sidebar group this session was placed in. */
  groupId?: string;
}

export interface SavedWorkspace {
  sessions: SavedSession[];
  activeIndex: number;
  split?: import('./workspace-recipes').RecipeSplitNode;
  canvas?: import('./canvas-types').SavedCanvas;
}

export interface SessionInfo {
  /** Tether profile name as captured at launch, distinct from a native Codex profile. */
  launchProfileName?: string;
  /** Opaque id for encrypted main-process launch settings. */
  launchSnapshotId?: string;
  /** Set when this session keeps running after Tether closes: Claude's id for it. */
  backgroundId?: string;
  /** The session ended here but was not stopped, so it can be reopened as it is. */
  detached?: boolean;
  /** Why a session that should keep running does not. */
  keepRunningIssue?: KeepRunningIssue;
  /** Allowlisted launch overrides; observed runtime metadata may differ. */
  codexLaunch?: { model?: string; reasoningEffort?: string; profile?: string };
  id: string;
  /** The always-on entry that owns this session. It is not part of the saved workspace. */
  alwaysOnId?: string;
  environmentId: string | null;
  cliTool?: CliToolId;
  /** Binary name when cliTool is 'custom'. */
  customCliBinary?: string;
  label: string;
  workingDir: string;
  state: SessionState;
  /** Evidence behind the current live status, independent of configured preferences. */
  statusSource?: StatusSource;
  /** Discriminator for `state === 'waiting'`. See WaitingReason for details. */
  waitingReason?: WaitingReason;
  /** The CLI's own words about its status, such as the command it wants to run. Plain, untrusted text. */
  statusDetail?: string;
  /** When the status the user sees began, in epoch milliseconds. Changes with every new one. */
  statusSince?: number;
  /** Set aside until explicitly unparked. The detected state stays current. */
  parked?: boolean;
  /** Named sidebar group. Without one, the session is listed under its working directory. */
  groupId?: string;
  pid?: number;
  createdAt: string;
  /** Tool-native session id used for resume on the next launch. */
  toolSessionId?: string;
  /** Usage identity can include remote host/workspace/user context. */
  usageSessionId?: string;
  remoteUsageStatus?: 'pending' | 'collecting' | 'unavailable';
  /** Legacy Claude Code session id alias. */
  claudeSessionId?: string;
  /** True if this session was started by resuming a prior tool transcript. */
  resumed?: boolean;
  /** A saved id was requested but native history could not be confirmed. */
  resumeOutcome?: 'requested' | 'fresh';
  /** Passive Codex lifecycle metadata, present only for Codex sessions that emitted hooks. */
  activity?: CodexSessionActivity;
  /** Source repo path when this session was created as a Tether-managed worktree. */
  worktreeOf?: string;
  /**
   * Per-session terminal font-size override (Ctrl+wheel on the pane). Renderer-only:
   * not persisted in the session row, falls back to the global default at next launch.
   */
  fontSize?: number;
  /**
   * When true, this session is opted out of desktop notifications regardless
   * of the global prefs. Set via the session row's context-menu "Mute
   * notifications" toggle. Runtime-only — sessions are recreated on app
   * restart, so mute defaults to off for fresh sessions.
   */
  notificationsMuted?: boolean;
}

/**
 * User preferences for desktop notifications on session state transitions.
 * Only `onWaiting` defaults on — the other transitions are opt-in via Settings
 * or the Setup Wizard. The service computes effective firing as
 * `prefs[transition] && !focusedAndSuppressed && !session.notificationsMuted && !session.parked`.
 */
export interface NotificationPrefs {
  /** Fire when a session cannot go on without the user: a permission, a question, a sign-in or an error. */
  onWaiting: boolean;
  /** Fire when a session finished its turn. */
  onFinished: boolean;
  /** Fire when a session enters `idle` (silence past the idle timeout). */
  onIdle: boolean;
  /** Fire when a session exits with a non-zero code or otherwise errors. */
  onError: boolean;
  /** Fire when a session emits an ASCII BEL byte (\x07). */
  onBell: boolean;
  /** When true, suppress notifications while the main window is focused. */
  suppressWhenFocused: boolean;
  /** Show an overlay badge on the Windows taskbar icon when sessions need attention. */
  taskbarBadge: boolean;
  /** Play a gentle chime when a session needs you (permission, question, sign-in, error). */
  soundOnWaiting: boolean;
  /** Play a gentle chime when a session finishes its turn. */
  soundOnFinished: boolean;
  /** Generic outbound webhook for session state/event notifications. Blank URL disables posting. */
  webhook: {
    url: string;
    /** Optional Bearer token for the generic webhook. Stored encrypted at rest. */
    token?: string;
    onWaiting: boolean;
    onIdle: boolean;
    onDead: boolean;
    onBell: boolean;
  };
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  onWaiting: true,
  onFinished: true,
  onIdle: false,
  onError: false,
  onBell: false,
  suppressWhenFocused: true,
  taskbarBadge: true,
  soundOnWaiting: false,
  soundOnFinished: false,
  webhook: {
    token: '',
    url: '',
    onWaiting: true,
    onIdle: false,
    onDead: false,
    onBell: false,
  },
};

/** A file for a session: one that exists on this PC, or the bytes of a pasted picture. */
export interface AttachmentItem {
  name: string;
  path?: string;
  data?: Uint8Array;
}

export interface RemoteFolderListing {
  home: string;
  /** The listed folder, absolute. */
  path: string;
  folders: Array<{ name: string; isRepo: boolean }>;
}

export interface CreateSessionOptions {
  /** Set by the main process only: the always-on entry this session belongs to. */
  alwaysOnId?: string;
  /** Restore a stopped row only. Never start a transport or run hooks. */
  restoreStopped?: boolean;
  /** Apply parking before the first hook, output or exit can arrive. */
  parked?: boolean;
  /** Named sidebar group to list the session under. Display only. */
  groupId?: string;
  workingDir: string;
  label?: string;
  environmentId?: string;
  /** CLI tool to run. Defaults to 'claude' when omitted. */
  cliTool?: CliToolId;
  /** Binary name for 'custom' cliTool (e.g. 'my-cli'). */
  customCliBinary?: string;
  env?: Record<string, string>;
  cliArgs?: string[];
  /** Inherited flags the user explicitly disabled for this session. */
  disabledInheritedFlags?: string[];
  /** Opaque id for encrypted launch settings retained by the main process. */
  launchSnapshotId?: string;
  /** Claude only: run in Claude's background service, so the session outlives Tether. */
  keepRunning?: boolean;
  /** The background session to reopen instead of starting one. */
  backgroundId?: string;
  /** When set, launch the selected CLI tool by resuming this tool-native session id. */
  resumeToolSessionId?: string;
  /** Legacy alias for Claude Code resume. */
  resumeClaudeSessionId?: string;
  profileId?: string;
  /**
   * When set (Coder only), the transport runs `git clone <cloneUrl> <workingDir>`
   * inside the workspace before `cd`-ing and launching the selected CLI. Lets the
   * interactive PTY handle clone output, errors, and auth prompts inline.
   */
  cloneUrl?: string;
  /** When set, marks this session as a Tether-managed worktree of the given source repo. */
  worktreeOf?: string;
}

export interface LaunchProfileInfo {
  id: string;
  name: string;
  envVars: Record<string, string>;
  cliFlagsPerTool?: Partial<Record<CliToolId, string[]>>;
  cliFlags: string[];
  isDefault: boolean;
}

export interface CreateLaunchProfileOptions {
  name: string;
  envVars?: Record<string, string>;
  cliFlagsPerTool?: Partial<Record<CliToolId, string[]>>;
  cliFlags?: string[];
  isDefault?: boolean;
}

export interface TranscriptInfo {
  /** Claude session UUID — also the JSONL filename stem. */
  id: string;
  /** Last-modified timestamp of the JSONL file (ISO). */
  mtime: string;
  /** First user prompt from the transcript, truncated. Empty if not found. */
  preview: string;
  cliTool?: CliToolId;
  sourcePath?: string;
}

export interface UpdateCheckResult {
  updateAvailable: boolean;
  latestVersion: string;
  latestTag: string;
  releaseUrl: string;
  currentVersion: string;
  error?: string;
}

export interface SessionExitInfo {
  exitCode: number;
  signal?: string;
  /** The renderer may not have received the session yet when a launch exits. */
  parked?: boolean;
}

export interface QuotaWindow {
  utilization: number | null;
  resetsAt: string | null;
}

/** A Claude limit scoped to one model (e.g. the weekly Fable allowance). */
export interface ScopedQuotaWindow extends QuotaWindow {
  /** Display name reported by the usage endpoint, such as "Fable". */
  label: string;
}

export interface CodexQuotaWindow {
  usedPercent: number | null;
  resetAt: string | null;
}

export interface CodexQuota {
  primary: CodexQuotaWindow;
  secondary: CodexQuotaWindow;
  planType: string | null;
  error: string | null;
  buckets?: import('./codex-types').CodexAccountSnapshot['rateLimits'];
  /** Free reset credits; retained from the last observation when a refresh fails. */
  resetCredits?: import('./codex-types').CodexResetCredits | null;
  /** Last successful Codex quota observation, retained when a refresh fails. */
  lastUpdated?: string | null;
}

export interface AntigravityQuotaBucket {
  id: string;
  group: string;
  window: string;
  usedPercent: number | null;
  resetsAt: string | null;
}

export interface AntigravityQuota {
  buckets: AntigravityQuotaBucket[];
  lastUpdated: string | null;
  error: string | null;
}

export interface QuotaInfo {
  fiveHour: QuotaWindow;
  sevenDay: QuotaWindow;
  /** Model-scoped weekly limits reported alongside the overall windows. */
  scoped: ScopedQuotaWindow[];
  subscriptionType: string | null;
  rateLimitTier: string | null;
  lastUpdated: string | null;
  error: string | null;
  codex: CodexQuota | null;
  antigravity?: AntigravityQuota | null;
  grok: GrokQuota | null;
}

export interface GrokQuota {
  plan: string | null;
  period: 'weekly' | 'monthly' | null;
  usedPercent: number | null;
  resetsAt: string | null;
  lastUpdated: string | null;
  error: string | null;
}

export type UsagePricingBasis = 'exact' | 'approximate' | 'unpriced';

/**
 * Keep the most cautious pricing label when a model's usage is combined from
 * multiple messages, days, or sessions.
 */
export function mergeUsagePricingBasis(
  current: UsagePricingBasis | undefined,
  next: UsagePricingBasis | undefined,
): UsagePricingBasis | undefined {
  if (current === 'unpriced' || next === 'unpriced') return 'unpriced';
  if (current === 'approximate' || next === 'approximate') return 'approximate';
  return current ?? next;
}

export interface UsageModelBreakdown {
  model: string;
  /** Omitted when a CLI reports its own cost instead of Tether pricing it. */
  pricingBasis?: UsagePricingBasis;
  inputTokens: number;
  outputTokens: number;
  /** Reasoning tokens when the CLI reports them separately, currently Codex. */
  reasoningTokens?: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  cost: number;
}

export interface SessionDailyUsage {
  date: string;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens?: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  totalCost: number;
  messageCount: number;
  models: UsageModelBreakdown[];
}

export interface SessionUsage {
  /** Session identifier — Claude UUID or Crush id. */
  sessionId: string;
  /** Which CLI tool produced this usage data. */
  cliTool: CliToolId;
  /** Health of the latest local metadata read; prior successful totals may remain. */
  collectionStatus?: 'available' | 'unavailable';
  /** How the cost was obtained; CLI-reported amounts are not provider invoices. */
  costSource?: 'estimated' | 'reported';
  /** Distinguish native OpenCode event accounting from legacy Crush snapshots. */
  usageSource?: 'native-opencode' | 'crush' | 'grok';
  /**
   * Tether environment id this session ran under, when known. Backfilled
   * sessions (out-of-band Claude/Codex transcripts) have no associated
   * environment and surface as "Unattributed" in the UI.
   */
  environmentId?: string;
  inputTokens: number;
  outputTokens: number;
  /** Reasoning tokens reported separately from output tokens, currently Codex. */
  reasoningTokens?: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  totalCost: number;
  models: UsageModelBreakdown[];
  /** Per-day session buckets used for accurate rollups across resumed sessions. */
  daily?: SessionDailyUsage[];
  /** Event dates, provider snapshots, or retained legacy totals with unknown dates. */
  dayTiming?: 'event' | 'snapshot' | 'legacy';
  /**
   * Claude totals saved by a Tether version released before 2027, which counted a
   * message once per transcript line and so read up to several times too high.
   * Set only while the transcript is not available to count again.
   */
  repeatedCounts?: boolean;
  workingDir?: string;
  /** Tokens in the last reported request, not lifetime consumption. */
  contextUsedTokens?: number | null;
  /** Last successful transcript/metadata read. */
  observedAt?: string | null;
  /** Most recent model reported by the transcript side-channel, when known. */
  currentModel?: string | null;
  /** Most recent reasoning effort reported by Codex turn_context, when known. */
  currentReasoningEffort?: string | null;
  /** Most recent context window size reported by Codex, when known. */
  contextWindowTokens?: number | null;
  messageCount: number;
  firstMessageAt: string | null;
  lastMessageAt: string | null;
  parsedByteOffset: number;
}

export interface EnvironmentUsage {
  /** null = the "Unattributed" bucket for sessions with no environment. */
  environmentId: string | null;
  totalCost: number;
  sessionCount: number;
  totalTokens: number;
}

export interface CliToolUsage {
  cliTool: CliToolId;
  totalCost: number;
  sessionCount: number;
  totalTokens: number;
}

export interface DailyCliToolUsage {
  cliTool: CliToolId;
  totalCost: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens?: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  sessionCount: number;
  /** Unique contributing session ids, present for precise rollups. */
  sessionIds?: string[];
}

export interface DailyUsage {
  date: string;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens?: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  totalCost: number;
  sessionCount: number;
  /** Unique contributing session ids, present for precise weekly/monthly counts. */
  sessionIds?: string[];
  /**
   * Per-CLI-tool breakdown for this day. Optional for back-compat with any
   * persisted UsageInfo snapshots that predate this field.
   */
  byCliTool?: DailyCliToolUsage[];
}

export interface PricingHealth {
  /** ISO timestamp of the last confirmed-current price check, or null if never fetched. */
  checkedAt: string | null;
  /** ISO timestamp of the last failed refresh attempt (cleared on success), or null. */
  lastErrorAt: string | null;
  /** Short safe description of the last failed refresh, or null. */
  lastError: string | null;
}

export interface UsageInfo {
  sessions: Record<string, SessionUsage>;
  daily: DailyUsage[];
  /** Per-environment cost rollup, sorted by totalCost desc. Includes the null-id "Unattributed" bucket if any. */
  byEnvironment: EnvironmentUsage[];
  /** Per-CLI-tool cost rollup, sorted by totalCost desc. Every session has a cliTool, so no null bucket. */
  byCliTool: CliToolUsage[];
  totalCost: number;
  lastUpdated: string | null;
  /** When the API price list was last confirmed current. */
  pricesCheckedAt?: string | null;
  /** Health of the background LiteLLM API price-list refresh. */
  pricingHealth?: PricingHealth;
}

export type UsageExportFormat = 'csv' | 'json';

export interface UsageExportResult {
  /** True when a file was written; false on user cancel. */
  ok: boolean;
  /** Absolute path written. Present when ok=true. */
  filePath?: string;
  /** Number of sessions included in the export. Present when ok=true. */
  sessionCount?: number;
  /** Error detail when the write itself failed (vs. user cancel). */
  error?: string;
}

export interface RepoGroupPref {
  environmentId: string;
  /** Sidebar group key: a working directory, or a named group's key (see session-groups.ts). */
  workingDir: string;
  pinned: boolean;
  sortOrder?: number;
  /** Sidebar only. The group key remains the identity for every operation. */
  displayName?: string;
}

/**
 * User-chosen ordering of sessions within a single repo group. The renderer
 * sorts sessions in `byDir` by `orderedIds.indexOf(id)` (missing → end), so
 * new sessions naturally append and removed sessions drop out without any
 * cleanup pass.
 */
export interface SessionOrderPref {
  environmentId: string;
  /** Sidebar group key, as in RepoGroupPref. */
  workingDir: string;
  orderedIds: string[];
}

export interface KnownHostInfo {
  id: string;
  hostKey: string;
  /** OpenSSH SHA256 fingerprint body; old stored rows may still be legacy SHA256 hex. */
  keyHash: string;
  keyType: string;
  trustedAt: string;
  firstSeen: string;
}

export interface HostVerifyRequest {
  token: string;
  host: string;
  port: number;
  username?: string;
  /** OpenSSH SHA256 fingerprint body, displayed as `SHA256:<value>`. */
  keyHash: string;
}

export type TaskbarBadgeKind = 'none' | 'blocked' | 'finished';

export interface TaskbarBadgeState {
  kind: TaskbarBadgeKind;
  count: number;
}

export interface DiagnosticsExportResult {
  ok: boolean;
  /** Absolute path to the written zip when ok is true. */
  path?: string;
  /** Total bytes written. */
  bytes?: number;
  /** File names included in the zip. */
  files?: string[];
  /** Reason for failure when ok is false. `'cancelled'` means the user dismissed the save dialog. */
  error?: string;
}

/** What asked for a display repair (for the log). */
export type DisplayRepairTrigger = 'shortcut' | 'menu' | 'jump-list';

export type DisplayRepairResult =
  | { ok: true }
  | { ok: false; reason: 'cooldown' | 'limit' | 'no-gpu-process' | 'failed' };

export interface OpenFolderResult {
  ok: boolean;
  /** Absolute path of the folder that was opened (or attempted) — useful for showing in the UI. */
  path?: string;
  /** Error string returned by `shell.openPath` when ok is false. */
  error?: string;
}

export interface CreateEnvironmentOptions {
  name: string;
  type: EnvironmentType;
  config?: Record<string, unknown>;
  envVars?: Record<string, string>;
  /** Chosen automatically when absent. */
  color?: import('./environment-colors').EnvironmentColor;
}

export interface TetherAPI {
  themes: {
    list(): Promise<import('./theme-types').LocalThemeCatalog>;
    reload(): Promise<import('./theme-types').LocalThemeCatalog>;
    openFolder(): Promise<void>;
  };
  cliMaintenance: {
    start(request: import('./cli-maintenance').CliMaintenanceRequest): Promise<import('./cli-maintenance').CliMaintenanceRun>;
    cancel(id: string): Promise<void>;
    input(id: string, data: string): void;
    resize(id: string, cols: number, rows: number): void;
    onData(callback: (id: string, phase: import('./cli-maintenance').CliMaintenanceRun['phase'], data: string) => void): () => void;
    onChanged(callback: (run: import('./cli-maintenance').CliMaintenanceRun) => void): () => void;
  };
  platform: string;
  homeDir: string;
  session: {
    create(opts: CreateSessionOptions): Promise<SessionInfo>;
    vaultPreflight(opts: CreateSessionOptions): Promise<VaultPreflightResult>;
    list(): Promise<SessionInfo[]>;
    stop(sessionId: string): Promise<void>;
    setParked(sessionId: string, parked: boolean): Promise<void>;
    /** Place a session in a named sidebar group, or back under its folder with null. */
    setGroup(sessionId: string, groupId: string | null): Promise<void>;
    /** The last thing the session's CLI said, or null when its history can't be read. */
    lastReply(sessionId: string): Promise<string | null>;
    /** Read-only git diff for a live local, SSH, or Coder session. */
    gitDiff(sessionId: string, mode: import('./workflows').SessionDiffMode): Promise<import('./workflows').SessionGitDiff>;
    /** Structured handoff context (git status, diff stat, last reply) for a session. */
    getHandoffContext(sessionId: string): Promise<import('./workflows').SessionHandoffContext | null>;
    rename(sessionId: string, label: string): Promise<void>;
    remove(sessionId: string): Promise<void>;
    sendInput(sessionId: string, data: string): void;
    resize(sessionId: string, cols: number, rows: number): void;
    onData(callback: (sessionId: string, data: string) => void): () => void;
    onStateChange(callback: (sessionId: string, state: SessionState, waitingReason?: WaitingReason, statusDetail?: string, statusSince?: number) => void): () => void;
    onExited(callback: (sessionId: string, exitInfo: SessionExitInfo) => void): () => void;
    onUpdated(callback: (sessionId: string, info: SessionInfo) => void): () => void;
  };
  environment: {
    list(): Promise<EnvironmentInfo[]>;
    create(opts: CreateEnvironmentOptions): Promise<EnvironmentInfo>;
    update(id: string, opts: Partial<CreateEnvironmentOptions>): Promise<void>;
    delete(id: string): Promise<void>;
    reorder(orderedIds: string[]): Promise<void>;
    checkHealth(id: string, workspace?: string): Promise<import('./env-health').EnvironmentHealthReport>;
  };
  profile: {
    list(): Promise<LaunchProfileInfo[]>;
    create(opts: CreateLaunchProfileOptions): Promise<LaunchProfileInfo>;
    update(id: string, opts: Partial<CreateLaunchProfileOptions>): Promise<void>;
    delete(id: string): Promise<void>;
  };
  dialog: {
    openDirectory(): Promise<string | null>;
  };
  config: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    setMany(values: Record<string, string>): Promise<void>;
    getDefaultEnvVars(): Promise<Record<string, string>>;
    setDefaultEnvVars(vars: Record<string, string>): Promise<void>;
    getDefaultCliFlags(): Promise<string[]>;
    setDefaultCliFlags(flags: string[]): Promise<void>;
    getDefaultCliFlagsPerTool(): Promise<Partial<Record<CliToolId, string[]>>>;
    setDefaultCliFlagsForTool(toolId: CliToolId, flags: string[]): Promise<void>;
  };
  titlebar: {
    updateOverlay(color: string, symbolColor: string): Promise<void>;
  };
  scanReposDir(dir: string): Promise<string[]>;
  clipboard: {
    writeText(text: string): Promise<void>;
  };
  attachments: {
    /** Put a file where the session's CLI can read it. Resolves with the text to paste for it. */
    deliver(transferId: string, sessionId: string, file: File): Promise<string>;
    cancel(transferId: string): void;
    onProgress(cb: (transferId: string, sent: number, total: number) => void): () => void;
  };
  remoteFolders: {
    /** `null` when the folder does not exist or cannot be opened. `workspace` is for Coder only. */
    list(environmentId: string, workspace: string, folder: string): Promise<RemoteFolderListing | null>;
  };
  /** How each recent folder was last started. Every call answers with the current list, most recent first. */
  projects: {
    list(): Promise<import('./project-launches').ProjectLaunch[]>;
    remember(sessionId: string): Promise<import('./project-launches').ProjectLaunch[]>;
    forget(environmentId: string | undefined, workingDir: string): Promise<import('./project-launches').ProjectLaunch[]>;
  };
  workspace: {
    save(sessions: SavedSession[], activeIndex: number, canvas?: SavedWorkspace['canvas'], split?: SavedWorkspace['split']): Promise<void>;
    load(): Promise<SavedWorkspace | null>;
  };
  workspaceRecipes: import('./workspace-recipes').WorkspaceRecipesAPI;
  alwaysOn: import('./always-on').AlwaysOnAPI;
  transcripts: {
    list(workingDir: string, cliTool?: CliToolId): Promise<TranscriptInfo[]>;
    search(query: string, cliFilter?: CliToolId | 'all'): Promise<import('./workflows').TranscriptSearchResult>;
    preview(cliTool: CliToolId, workingDir: string, sessionId: string): Promise<import('./workflows').TranscriptPreview | null>;
  };
  companionShell: {
    open(sessionId: string, cols: number, rows: number): Promise<{ ok: true; alreadyRunning: boolean; shellLabel: string }>;
    sendInput(sessionId: string, data: string): void;
    resize(sessionId: string, cols: number, rows: number): void;
    kill(sessionId: string): Promise<void>;
    onData(callback: (sessionId: string, data: string) => void): () => void;
    onExited(callback: (sessionId: string, exitInfo: { exitCode: number; signal?: string }) => void): () => void;
  };
  subagents: {
    list(sessionId: string): Promise<import('./child-agents').ChildAgentList>;
    transcript(sessionId: string, agentId: string): Promise<import('./child-agents').ChildAgentTranscript | null>;
    /** Drop main's cached read of a transcript once its viewer has closed. */
    releaseTranscript(sessionId: string, agentId: string): void;
    /** Tell main whether the sidebar list for this session is open, so it polls only then. */
    setExpanded(sessionId: string, expanded: boolean): void;
    onUpdate(callback: (sessionId: string, list: import('./child-agents').ChildAgentList) => void): () => void;
  };
  gitProvider: {
    list(): Promise<GitProviderInfo[]>;
    create(opts: CreateGitProviderOptions): Promise<GitProviderInfo>;
    update(id: string, opts: Partial<CreateGitProviderOptions>): Promise<void>;
    delete(id: string): Promise<void>;
    test(id: string): Promise<{ ok: boolean; error?: string }>;
    listRepos(providerId: string, query?: string): Promise<GitRepoInfo[]>;
    listProjects(providerId: string): Promise<AdoProjectInfo[]>;
    createRepo(providerId: string, opts: CreateRepoOptions): Promise<GitRepoInfo>;
  };
  git: {
    clone(url: string, destination: string): Promise<string>;
    init(directory: string): Promise<string>;
    createFolder(path: string, initGit: boolean): Promise<string>;
    remoteAdd(repoPath: string, remoteName: string, remoteUrl: string): Promise<void>;
    isRepo(directory: string): Promise<boolean>;
    branchStatus(directory: string): Promise<RepoBranchStatus | null>;
    worktreeAdd(opts: { sourceRepo: string; worktreePath: string; branch: string }): Promise<string>;
    worktreeRemove(opts: { sourceRepo: string; worktreePath: string; force?: boolean }): Promise<void>;
    onCloneProgress(cb: (info: CloneProgressInfo) => void): () => void;
  };
  docs: {
    open(target?: { page?: string; anchor?: string }): Promise<void>;
  };
  coder: {
    listWorkspaces(environmentId: string): Promise<CoderWorkspace[]>;
    listTemplates(environmentId: string): Promise<CoderTemplate[]>;
    getTemplateParams(environmentId: string, templateVersionId: string): Promise<CoderTemplateParam[]>;
    createWorkspace(opts: CreateCoderWorkspaceOptions): Promise<CoderWorkspace>;
    onCreateProgress(cb: (line: string) => void): () => void;
  };
  update: {
    check(): Promise<UpdateCheckResult>;
    openReleasePage(url: string): Promise<void>;
    onUpdateAvailable(cb: (result: UpdateCheckResult) => void): () => void;
  };
  shell: {
    openExternal(url: string): Promise<void>;
    commandExists(command: string): Promise<boolean>;
  };
  webFrame: {
    getZoomLevel(): number;
    setZoomLevel(level: number): void;
  };
  vault: {
    getConfig(): Promise<VaultConfig>;
    setConfig(config: VaultConfig): Promise<void>;
    login(): Promise<VaultStatus>;
    cancelLogin(): Promise<void>;
    logout(): Promise<void>;
    status(): Promise<VaultStatus>;
    testRef(ref: string): Promise<{ ok: boolean; error?: string }>;
    listKeys(mount: string, path: string): Promise<string[]>;
    listFields(mount: string, path: string): Promise<string[]>;
    listPlaintext(): Promise<VaultPlaintextSecret[]>;
    migrateSecret(opts: MigrateSecretOptions): Promise<void>;
    writeSecret(ref: string, value: string): Promise<void>;
    onStatusChange(cb: (status: VaultStatus) => void): () => void;
    onExpiryWarning(cb: (warning: VaultExpiryWarning) => void): () => void;
  };
  quota: {
    get(): Promise<QuotaInfo>;
    refresh(): Promise<QuotaInfo>;
    setEnabled(enabled: boolean): Promise<void>;
    redeemCodexReset(): Promise<import('./codex-types').CodexResetResult>;
    onUpdate(cb: (info: QuotaInfo) => void): () => void;
  };
  codex: {
    account(): Promise<import('./codex-types').CodexAccountSnapshot>;
    configuration(sessionId?: string): Promise<import('./codex-types').CodexConfigurationSnapshot>;
  };
  pip: {
    comment(request: import('./pip').PipCommentRequest): Promise<import('./pip').PipCommentResult>;
    cancelComment(): Promise<void>;
    backendStatus(backend: import('./pip').PipAiBackend): Promise<import('./pip').PipBackendStatus>;
  };
  repoGroup: {
    getPrefs(): Promise<RepoGroupPref[]>;
    setPrefs(environmentId: string, prefs: RepoGroupPref[]): Promise<void>;
  };
  sessionOrder: {
    getPrefs(): Promise<SessionOrderPref[]>;
    setPref(environmentId: string, workingDir: string, orderedIds: string[]): Promise<void>;
  };
  usage: {
    getSession(sessionId: string): Promise<SessionUsage | null>;
    getAll(): Promise<UsageInfo>;
    refresh(sessionId?: string): Promise<UsageInfo>;
    refreshPrices(): Promise<UsageInfo>;
    export(format: UsageExportFormat): Promise<UsageExportResult>;
    onUpdate(cb: (info: UsageInfo) => void): () => void;
  };
  ssh: {
    respondToHostVerify(token: string, trust: boolean): void;
    onHostVerifyRequest(cb: (req: HostVerifyRequest) => void): () => void;
  };
  knownHosts: {
    list(): Promise<KnownHostInfo[]>;
    delete(id: string): Promise<void>;
  };
  diagnostics: {
    /** Open a save dialog and write a scrubbed bundle of data.json + logs to the chosen path. */
    export(): Promise<DiagnosticsExportResult>;
    /** Reveal the user data folder (where `data.json` and other config live) in the OS file manager. */
    openUserDataFolder(): Promise<OpenFolderResult>;
    /** Reveal the Electron logs folder in the OS file manager. */
    openLogsFolder(): Promise<OpenFolderResult>;
  };
  display: {
    /** Restart Chromium's GPU process so a window that stopped repainting redraws. Sessions keep running. */
    repair(): Promise<DisplayRepairResult>;
  };
  keybindings: {
    get(): Promise<KeybindingOverrides>;
    set(overrides: KeybindingOverrides): Promise<void>;
    resetAll(): Promise<void>;
  };
  gifPanel: import('./gif-panel').GifPanelAPI;
  notifications: {
    getPrefs(): Promise<NotificationPrefs>;
    setPrefs(prefs: NotificationPrefs): Promise<void>;
    setSessionMuted(sessionId: string, muted: boolean): Promise<void>;
    setTaskbarBadge(state: TaskbarBadgeState): void;
    /**
     * Fires when the user clicks a desktop notification. Renderer should
     * focus the corresponding session (and un-maximize its pane if needed).
     */
    onSessionSelect(cb: (sessionId: string) => void): () => void;
  };
}

declare global {
  var electronAPI: TetherAPI;

  interface Window {
    electronAPI: TetherAPI;
  }
}
