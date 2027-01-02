import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron';
import { IPC } from '../shared/constants';
import type { KeybindingOverrides } from '../shared/keybindings';
import type { CodexResetResult } from '../shared/codex-types';
import type {
  CreateSessionOptions, SessionInfo, SessionState,
  CreateEnvironmentOptions, EnvironmentInfo,
  CreateLaunchProfileOptions, LaunchProfileInfo,
  TetherAPI,
  CreateGitProviderOptions, GitProviderInfo, GitRepoInfo, CloneProgressInfo, RepoBranchStatus, AdoProjectInfo, CreateRepoOptions, CoderTemplate, CoderTemplateParam, CreateCoderWorkspaceOptions,
  UpdateCheckResult,
  VaultConfig, VaultStatus, VaultPlaintextSecret, MigrateSecretOptions, VaultPreflightResult, VaultExpiryWarning,
  TranscriptInfo,
  CoderWorkspace,
  CliToolId,
  QuotaInfo,
  RepoGroupPref,
  SessionOrderPref,
  SessionUsage,
  UsageInfo,
  UsageExportFormat,
  UsageExportResult,
  KnownHostInfo,
  HostVerifyRequest,
  SessionExitInfo,
  DiagnosticsExportResult,
  OpenFolderResult,
  DisplayRepairResult,
  WaitingReason,
  NotificationPrefs,
  TaskbarBadgeState,
} from '../shared/types';

const api: TetherAPI = {
  themes: {
    list: () => ipcRenderer.invoke(IPC.THEMES_LIST),
    reload: () => ipcRenderer.invoke(IPC.THEMES_RELOAD),
    openFolder: () => ipcRenderer.invoke(IPC.THEMES_OPEN_FOLDER),
  },
  cliMaintenance: {
    start: request => ipcRenderer.invoke(IPC.CLI_MAINTENANCE_START, request),
    cancel: id => ipcRenderer.invoke(IPC.CLI_MAINTENANCE_CANCEL, id),
    input: (id, data) => ipcRenderer.send(IPC.CLI_MAINTENANCE_INPUT, id, data),
    resize: (id, cols, rows) => ipcRenderer.send(IPC.CLI_MAINTENANCE_RESIZE, id, cols, rows),
    onData: cb => {
      const handler = (_e: Electron.IpcRendererEvent, id: string, phase: import('../shared/cli-maintenance').CliMaintenanceRun['phase'], data: string) => cb(id, phase, data);
      ipcRenderer.on(IPC.CLI_MAINTENANCE_DATA, handler);
      return () => ipcRenderer.removeListener(IPC.CLI_MAINTENANCE_DATA, handler);
    },
    onChanged: cb => {
      const handler = (_e: Electron.IpcRendererEvent, run: import('../shared/cli-maintenance').CliMaintenanceRun) => cb(run);
      ipcRenderer.on(IPC.CLI_MAINTENANCE_CHANGED, handler);
      return () => ipcRenderer.removeListener(IPC.CLI_MAINTENANCE_CHANGED, handler);
    },
  },
  codex: {
    account: () => ipcRenderer.invoke(IPC.CODEX_ACCOUNT),
    configuration: (sessionId?: string) => ipcRenderer.invoke(IPC.CODEX_CONFIGURATION, sessionId),
  },
  pip: {
    comment: (request) => ipcRenderer.invoke(IPC.PIP_COMMENT, request),
    cancelComment: () => ipcRenderer.invoke(IPC.PIP_CANCEL_COMMENT),
    backendStatus: (backend) => ipcRenderer.invoke(IPC.PIP_BACKEND_STATUS, backend),
  },
  platform: process.platform,
  homeDir: process.env.USERPROFILE || process.env.HOME || '',

  session: {
    create: (opts: CreateSessionOptions): Promise<SessionInfo> => ipcRenderer.invoke(IPC.SESSION_CREATE, opts),
    vaultPreflight: (opts: CreateSessionOptions): Promise<VaultPreflightResult> => ipcRenderer.invoke(IPC.SESSION_VAULT_PREFLIGHT, opts),
    list: (): Promise<SessionInfo[]> => ipcRenderer.invoke(IPC.SESSION_LIST),
    stop: (id: string): Promise<void> => ipcRenderer.invoke(IPC.SESSION_STOP, id),
    lastReply: (id: string): Promise<string | null> => ipcRenderer.invoke(IPC.SESSION_LAST_REPLY, id),
    gitDiff: (id: string, mode: import('../shared/workflows').SessionDiffMode): Promise<import('../shared/workflows').SessionGitDiff> =>
      ipcRenderer.invoke(IPC.SESSION_GIT_DIFF, id, mode),
    getHandoffContext: (id: string): Promise<import('../shared/workflows').SessionHandoffContext | null> =>
      ipcRenderer.invoke(IPC.SESSION_HANDOFF_CONTEXT, id),
    rename: (id: string, label: string): Promise<void> => ipcRenderer.invoke(IPC.SESSION_RENAME, id, label),
    setParked: (id: string, parked: boolean): Promise<void> => ipcRenderer.invoke(IPC.SESSION_SET_PARKED, id, parked),
    setGroup: (id: string, groupId: string | null): Promise<void> => ipcRenderer.invoke(IPC.SESSION_SET_GROUP, id, groupId),
    remove: (id: string): Promise<void> => ipcRenderer.invoke(IPC.SESSION_REMOVE, id),
    sendInput: (id: string, data: string): void => { ipcRenderer.send(IPC.SESSION_INPUT, id, data); },
    resize: (id: string, cols: number, rows: number): void => { ipcRenderer.send(IPC.SESSION_RESIZE, id, cols, rows); },
    onData(cb: (id: string, data: string) => void): () => void {
      const h = (_e: Electron.IpcRendererEvent, id: string, data: string) => cb(id, data);
      ipcRenderer.on(IPC.SESSION_DATA, h);
      return () => ipcRenderer.removeListener(IPC.SESSION_DATA, h);
    },
    onStateChange(cb: (id: string, state: SessionState, waitingReason?: WaitingReason, statusDetail?: string, statusSince?: number) => void): () => void {
      const h = (_e: Electron.IpcRendererEvent, id: string, state: SessionState, waitingReason?: WaitingReason, statusDetail?: string, statusSince?: number) =>
        cb(id, state, waitingReason, statusDetail, statusSince);
      ipcRenderer.on(IPC.SESSION_STATE_CHANGE, h);
      return () => ipcRenderer.removeListener(IPC.SESSION_STATE_CHANGE, h);
    },
    onExited(cb: (id: string, info: SessionExitInfo) => void): () => void {
      const h = (_e: Electron.IpcRendererEvent, id: string, info: SessionExitInfo) => cb(id, info);
      ipcRenderer.on(IPC.SESSION_EXITED, h);
      return () => ipcRenderer.removeListener(IPC.SESSION_EXITED, h);
    },
    onUpdated(cb: (id: string, info: SessionInfo) => void): () => void {
      const h = (_e: Electron.IpcRendererEvent, id: string, info: SessionInfo) => cb(id, info);
      ipcRenderer.on(IPC.SESSION_UPDATED, h);
      return () => ipcRenderer.removeListener(IPC.SESSION_UPDATED, h);
    },
  },

  environment: {
    list: (): Promise<EnvironmentInfo[]> => ipcRenderer.invoke(IPC.ENV_LIST),
    create: (opts: CreateEnvironmentOptions): Promise<EnvironmentInfo> => ipcRenderer.invoke(IPC.ENV_CREATE, opts),
    update: (id: string, opts: Partial<CreateEnvironmentOptions>): Promise<void> => ipcRenderer.invoke(IPC.ENV_UPDATE, id, opts),
    delete: (id: string): Promise<void> => ipcRenderer.invoke(IPC.ENV_DELETE, id),
    reorder: (orderedIds: string[]): Promise<void> => ipcRenderer.invoke(IPC.ENV_REORDER, orderedIds),
    checkHealth: (id: string, workspace?: string): Promise<import('../shared/env-health').EnvironmentHealthReport> =>
      ipcRenderer.invoke(IPC.ENV_HEALTH_CHECK, id, workspace),
  },

  profile: {
    list: (): Promise<LaunchProfileInfo[]> => ipcRenderer.invoke(IPC.PROFILE_LIST),
    create: (opts: CreateLaunchProfileOptions): Promise<LaunchProfileInfo> => ipcRenderer.invoke(IPC.PROFILE_CREATE, opts),
    update: (id: string, opts: Partial<CreateLaunchProfileOptions>): Promise<void> => ipcRenderer.invoke(IPC.PROFILE_UPDATE, id, opts),
    delete: (id: string): Promise<void> => ipcRenderer.invoke(IPC.PROFILE_DELETE, id),
  },

  dialog: {
    openDirectory: (): Promise<string | null> => ipcRenderer.invoke(IPC.DIALOG_OPEN_DIRECTORY),
  },

  config: {
    get: (key: string): Promise<string | null> => ipcRenderer.invoke(IPC.CONFIG_GET, key),
    set: (key: string, value: string): Promise<void> => ipcRenderer.invoke(IPC.CONFIG_SET, key, value),
    setMany: (values: Record<string, string>): Promise<void> => ipcRenderer.invoke(IPC.CONFIG_SET_MANY, values),
    getDefaultEnvVars: (): Promise<Record<string, string>> => ipcRenderer.invoke(IPC.CONFIG_GET_DEFAULT_ENV_VARS),
    setDefaultEnvVars: (vars: Record<string, string>): Promise<void> => ipcRenderer.invoke(IPC.CONFIG_SET_DEFAULT_ENV_VARS, vars),
    getDefaultCliFlags: (): Promise<string[]> => ipcRenderer.invoke(IPC.CONFIG_GET_DEFAULT_CLI_FLAGS),
    setDefaultCliFlags: (flags: string[]): Promise<void> => ipcRenderer.invoke(IPC.CONFIG_SET_DEFAULT_CLI_FLAGS, flags),
    getDefaultCliFlagsPerTool: (): Promise<Partial<Record<CliToolId, string[]>>> => ipcRenderer.invoke(IPC.CONFIG_GET_DEFAULT_CLI_FLAGS_PER_TOOL),
    setDefaultCliFlagsForTool: (toolId: CliToolId, flags: string[]): Promise<void> => ipcRenderer.invoke(IPC.CONFIG_SET_DEFAULT_CLI_FLAGS_FOR_TOOL, toolId, flags),
  },

  titlebar: {
    updateOverlay: (color: string, symbolColor: string): Promise<void> => ipcRenderer.invoke(IPC.TITLEBAR_UPDATE, color, symbolColor),
  },

  scanReposDir: (dir: string): Promise<string[]> => ipcRenderer.invoke(IPC.SCAN_REPOS_DIR, dir),

  clipboard: {
    writeText: (text: string): Promise<void> => ipcRenderer.invoke(IPC.CLIPBOARD_WRITE_TEXT, text),
  },

  attachments: {
    // The path comes from Electron, never from the page: a File the page made up has none.
    deliver: async (transferId: string, sessionId: string, file: File): Promise<string> => {
      const path = webUtils.getPathForFile(file);
      const item = path ? { name: file.name, path } : { name: file.name, data: new Uint8Array(await file.arrayBuffer()) };
      return ipcRenderer.invoke(IPC.ATTACHMENT_DELIVER, transferId, sessionId, item);
    },
    cancel: (transferId: string): void => ipcRenderer.send(IPC.ATTACHMENT_CANCEL, transferId),
    onProgress(cb: (transferId: string, sent: number, total: number) => void): () => void {
      const h = (_e: Electron.IpcRendererEvent, transferId: string, sent: number, total: number) => cb(transferId, sent, total);
      ipcRenderer.on(IPC.ATTACHMENT_PROGRESS, h);
      return () => { ipcRenderer.removeListener(IPC.ATTACHMENT_PROGRESS, h); };
    },
  },

  remoteFolders: {
    list: (environmentId: string, workspace: string, folder: string): Promise<import('../shared/types').RemoteFolderListing | null> =>
      ipcRenderer.invoke(IPC.REMOTE_FOLDERS_LIST, environmentId, workspace, folder),
  },

  projects: {
    list: (): Promise<import('../shared/project-launches').ProjectLaunch[]> => ipcRenderer.invoke(IPC.PROJECTS_LIST),
    remember: (sessionId: string): Promise<import('../shared/project-launches').ProjectLaunch[]> =>
      ipcRenderer.invoke(IPC.PROJECTS_REMEMBER, sessionId),
    forget: (environmentId: string | undefined, workingDir: string): Promise<import('../shared/project-launches').ProjectLaunch[]> =>
      ipcRenderer.invoke(IPC.PROJECTS_FORGET, environmentId, workingDir),
  },

  workspace: {
    save: (sessions: import('../shared/types').SavedSession[], activeIndex: number, canvas?: import('../shared/canvas-types').SavedCanvas, split?: import('../shared/workspace-recipes').RecipeSplitNode): Promise<void> =>
      ipcRenderer.invoke(IPC.WORKSPACE_SAVE, sessions, activeIndex, canvas, split),
    load: (): Promise<import('../shared/types').SavedWorkspace | null> => ipcRenderer.invoke(IPC.WORKSPACE_LOAD),
  },

  workspaceRecipes: {
    list: () => ipcRenderer.invoke(IPC.WORKSPACE_RECIPES_LIST),
    capture: (options: import('../shared/workspace-recipes').CaptureWorkspaceRecipe) => ipcRenderer.invoke(IPC.WORKSPACE_RECIPES_CAPTURE, options),
    rename: (id: string, name: string) => ipcRenderer.invoke(IPC.WORKSPACE_RECIPES_RENAME, id, name),
    delete: (id: string) => ipcRenderer.invoke(IPC.WORKSPACE_RECIPES_DELETE, id),
    prepareOpen: (options: import('../shared/workspace-recipes').PrepareWorkspaceRecipe) => ipcRenderer.invoke(IPC.WORKSPACE_RECIPES_PREPARE_OPEN, options),
  },

  alwaysOn: {
    list: () => ipcRenderer.invoke(IPC.ALWAYS_ON_LIST),
    create: options => ipcRenderer.invoke(IPC.ALWAYS_ON_CREATE, options),
    startAll: () => ipcRenderer.invoke(IPC.ALWAYS_ON_START_ALL),
    start: id => ipcRenderer.invoke(IPC.ALWAYS_ON_START, id),
    stop: id => ipcRenderer.invoke(IPC.ALWAYS_ON_STOP, id),
    rename: (id, name) => ipcRenderer.invoke(IPC.ALWAYS_ON_RENAME, id, name),
    remove: id => ipcRenderer.invoke(IPC.ALWAYS_ON_REMOVE, id),
    onChanged: cb => {
      const h = (_e: Electron.IpcRendererEvent, sessions: import('../shared/always-on').AlwaysOnInfo[]) => cb(sessions);
      ipcRenderer.on(IPC.ALWAYS_ON_CHANGED, h);
      return () => ipcRenderer.removeListener(IPC.ALWAYS_ON_CHANGED, h);
    },
    onSession: cb => {
      const h = (_e: Electron.IpcRendererEvent, session: SessionInfo, replacedId?: string) => cb(session, replacedId);
      ipcRenderer.on(IPC.ALWAYS_ON_SESSION, h);
      return () => ipcRenderer.removeListener(IPC.ALWAYS_ON_SESSION, h);
    },
  },

  transcripts: {
    list: (workingDir: string, cliTool?: CliToolId): Promise<TranscriptInfo[]> => ipcRenderer.invoke(IPC.TRANSCRIPTS_LIST, workingDir, cliTool),
    search: (query: string, cliFilter?: CliToolId | 'all'): Promise<import('../shared/workflows').TranscriptSearchResult> =>
      ipcRenderer.invoke(IPC.TRANSCRIPTS_SEARCH, query, cliFilter),
    preview: (cliTool: CliToolId, workingDir: string, sessionId: string): Promise<import('../shared/workflows').TranscriptPreview | null> =>
      ipcRenderer.invoke(IPC.TRANSCRIPTS_PREVIEW, cliTool, workingDir, sessionId),
  },

  companionShell: {
    open: (sessionId: string, cols: number, rows: number) =>
      ipcRenderer.invoke(IPC.COMPANION_SHELL_OPEN, sessionId, cols, rows),
    sendInput: (sessionId: string, data: string): void => {
      ipcRenderer.send(IPC.COMPANION_SHELL_INPUT, sessionId, data);
    },
    resize: (sessionId: string, cols: number, rows: number): void => {
      ipcRenderer.send(IPC.COMPANION_SHELL_RESIZE, sessionId, cols, rows);
    },
    kill: (sessionId: string): Promise<void> => ipcRenderer.invoke(IPC.COMPANION_SHELL_KILL, sessionId),
    onData(cb: (sessionId: string, data: string) => void): () => void {
      const h = (_e: Electron.IpcRendererEvent, sessionId: string, data: string) => cb(sessionId, data);
      ipcRenderer.on(IPC.COMPANION_SHELL_DATA, h);
      return () => ipcRenderer.removeListener(IPC.COMPANION_SHELL_DATA, h);
    },
    onExited(cb: (sessionId: string, exitInfo: { exitCode: number; signal?: string }) => void): () => void {
      const h = (_e: Electron.IpcRendererEvent, sessionId: string, exitInfo: { exitCode: number; signal?: string }) => cb(sessionId, exitInfo);
      ipcRenderer.on(IPC.COMPANION_SHELL_EXITED, h);
      return () => ipcRenderer.removeListener(IPC.COMPANION_SHELL_EXITED, h);
    },
  },

  subagents: {
    list: sessionId => ipcRenderer.invoke(IPC.SUBAGENTS_LIST, sessionId),
    transcript: (sessionId, agentId) => ipcRenderer.invoke(IPC.SUBAGENTS_TRANSCRIPT, sessionId, agentId),
    releaseTranscript: (sessionId, agentId) => { ipcRenderer.send(IPC.SUBAGENTS_RELEASE_TRANSCRIPT, sessionId, agentId); },
    setExpanded: (sessionId, expanded) => { ipcRenderer.send(IPC.SUBAGENTS_SET_EXPANDED, sessionId, expanded); },
    onUpdate(cb) {
      const h = (_e: Electron.IpcRendererEvent, sessionId: string, list: import('../shared/child-agents').ChildAgentList) => cb(sessionId, list);
      ipcRenderer.on(IPC.SUBAGENTS_UPDATED, h);
      return () => ipcRenderer.removeListener(IPC.SUBAGENTS_UPDATED, h);
    },
  },

  gitProvider: {
    list: (): Promise<GitProviderInfo[]> => ipcRenderer.invoke(IPC.GIT_PROVIDER_LIST),
    create: (opts: CreateGitProviderOptions): Promise<GitProviderInfo> => ipcRenderer.invoke(IPC.GIT_PROVIDER_CREATE, opts),
    update: (id: string, opts: Partial<CreateGitProviderOptions>): Promise<void> => ipcRenderer.invoke(IPC.GIT_PROVIDER_UPDATE, id, opts),
    delete: (id: string): Promise<void> => ipcRenderer.invoke(IPC.GIT_PROVIDER_DELETE, id),
    test: (id: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke(IPC.GIT_PROVIDER_TEST, id),
    listRepos: (providerId: string, query?: string): Promise<GitRepoInfo[]> => ipcRenderer.invoke(IPC.GIT_PROVIDER_REPOS, providerId, query),
    listProjects: (providerId: string): Promise<AdoProjectInfo[]> => ipcRenderer.invoke(IPC.GIT_PROVIDER_LIST_PROJECTS, providerId),
    createRepo: (providerId: string, opts: CreateRepoOptions): Promise<GitRepoInfo> => ipcRenderer.invoke(IPC.GIT_PROVIDER_CREATE_REPO, providerId, opts),
  },

  git: {
    clone: (url: string, destination: string): Promise<string> => ipcRenderer.invoke(IPC.GIT_CLONE, url, destination),
    init: (directory: string): Promise<string> => ipcRenderer.invoke(IPC.GIT_INIT, directory),
    createFolder: (path: string, initGit: boolean): Promise<string> => ipcRenderer.invoke(IPC.GIT_CREATE_FOLDER, path, initGit),
    remoteAdd: (repoPath: string, remoteName: string, remoteUrl: string): Promise<void> => ipcRenderer.invoke(IPC.GIT_REMOTE_ADD, repoPath, remoteName, remoteUrl),
    isRepo: (directory: string): Promise<boolean> => ipcRenderer.invoke(IPC.GIT_IS_REPO, directory),
    branchStatus: (directory: string): Promise<RepoBranchStatus | null> => ipcRenderer.invoke(IPC.GIT_BRANCH_STATUS, directory),
    worktreeAdd: (opts: { sourceRepo: string; worktreePath: string; branch: string }): Promise<string> => ipcRenderer.invoke(IPC.GIT_WORKTREE_ADD, opts),
    worktreeRemove: (opts: { sourceRepo: string; worktreePath: string; force?: boolean }): Promise<void> =>
      ipcRenderer.invoke(IPC.GIT_WORKTREE_REMOVE, opts),
    onCloneProgress(cb: (info: CloneProgressInfo) => void): () => void {
      const h = (_e: Electron.IpcRendererEvent, info: CloneProgressInfo) => cb(info);
      ipcRenderer.on(IPC.GIT_CLONE_PROGRESS, h);
      return () => ipcRenderer.removeListener(IPC.GIT_CLONE_PROGRESS, h);
    },
  },

  docs: {
    open: (target?: { page?: string; anchor?: string }): Promise<void> =>
      ipcRenderer.invoke(IPC.DOCS_OPEN, target),
  },

  coder: {
    listWorkspaces: (environmentId: string): Promise<CoderWorkspace[]> =>
      ipcRenderer.invoke(IPC.CODER_LIST_WORKSPACES, environmentId),
    listTemplates: (environmentId: string): Promise<CoderTemplate[]> =>
      ipcRenderer.invoke(IPC.CODER_LIST_TEMPLATES, environmentId),
    getTemplateParams: (environmentId: string, templateVersionId: string): Promise<CoderTemplateParam[]> =>
      ipcRenderer.invoke(IPC.CODER_GET_TEMPLATE_PARAMS, environmentId, templateVersionId),
    createWorkspace: (opts: CreateCoderWorkspaceOptions): Promise<CoderWorkspace> =>
      ipcRenderer.invoke(IPC.CODER_CREATE_WORKSPACE, opts),
    onCreateProgress(cb: (line: string) => void): () => void {
      const h = (_e: Electron.IpcRendererEvent, line: string) => cb(line);
      ipcRenderer.on(IPC.CODER_CREATE_PROGRESS, h);
      return () => ipcRenderer.removeListener(IPC.CODER_CREATE_PROGRESS, h);
    },
  },

  update: {
    check: (): Promise<UpdateCheckResult> => ipcRenderer.invoke(IPC.UPDATE_CHECK),
    openReleasePage: (url: string): Promise<void> => ipcRenderer.invoke(IPC.UPDATE_OPEN_RELEASE_PAGE, url),
    onUpdateAvailable(cb: (result: UpdateCheckResult) => void): () => void {
      const h = (_e: Electron.IpcRendererEvent, result: UpdateCheckResult) => cb(result);
      ipcRenderer.on(IPC.UPDATE_AVAILABLE, h);
      return () => ipcRenderer.removeListener(IPC.UPDATE_AVAILABLE, h);
    },
  },

  shell: {
    openExternal: (url: string): Promise<void> => ipcRenderer.invoke(IPC.SHELL_OPEN_EXTERNAL, url),
    commandExists: (command: string): Promise<boolean> => ipcRenderer.invoke(IPC.SHELL_COMMAND_EXISTS, command),
  },

  webFrame: {
    getZoomLevel: (): number => webFrame.getZoomLevel(),
    setZoomLevel: (level: number): void => { webFrame.setZoomLevel(level); },
  },

  vault: {
    getConfig: (): Promise<VaultConfig> => ipcRenderer.invoke(IPC.VAULT_GET_CONFIG),
    setConfig: (config: VaultConfig): Promise<void> => ipcRenderer.invoke(IPC.VAULT_SET_CONFIG, config),
    login: (): Promise<VaultStatus> => ipcRenderer.invoke(IPC.VAULT_LOGIN),
    cancelLogin: (): Promise<void> => ipcRenderer.invoke(IPC.VAULT_CANCEL_LOGIN),
    logout: (): Promise<void> => ipcRenderer.invoke(IPC.VAULT_LOGOUT),
    status: (): Promise<VaultStatus> => ipcRenderer.invoke(IPC.VAULT_STATUS),
    testRef: (ref: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke(IPC.VAULT_TEST_REF, ref),
    listKeys: (mount: string, path: string): Promise<string[]> => ipcRenderer.invoke(IPC.VAULT_LIST_KEYS, mount, path),
    listFields: (mount: string, path: string): Promise<string[]> => ipcRenderer.invoke(IPC.VAULT_LIST_FIELDS, mount, path),
    listPlaintext: (): Promise<VaultPlaintextSecret[]> => ipcRenderer.invoke(IPC.VAULT_LIST_PLAINTEXT),
    migrateSecret: (opts: MigrateSecretOptions): Promise<void> => ipcRenderer.invoke(IPC.VAULT_MIGRATE_SECRET, opts),
    writeSecret: (ref: string, value: string): Promise<void> => ipcRenderer.invoke(IPC.VAULT_WRITE_SECRET, ref, value),
    onStatusChange(cb: (status: VaultStatus) => void): () => void {
      const h = (_e: Electron.IpcRendererEvent, status: VaultStatus) => cb(status);
      ipcRenderer.on(IPC.VAULT_STATUS_CHANGED, h);
      return () => ipcRenderer.removeListener(IPC.VAULT_STATUS_CHANGED, h);
    },
    onExpiryWarning(cb: (warning: VaultExpiryWarning) => void): () => void {
      const h = (_e: Electron.IpcRendererEvent, warning: VaultExpiryWarning) => cb(warning);
      ipcRenderer.on(IPC.VAULT_EXPIRY_WARNING, h);
      return () => ipcRenderer.removeListener(IPC.VAULT_EXPIRY_WARNING, h);
    },
  },
  quota: {
    get: (): Promise<QuotaInfo> => ipcRenderer.invoke(IPC.QUOTA_GET),
    refresh: (): Promise<QuotaInfo> => ipcRenderer.invoke(IPC.QUOTA_REFRESH),
    setEnabled: (enabled: boolean): Promise<void> => ipcRenderer.invoke(IPC.QUOTA_SET_ENABLED, enabled),
    redeemCodexReset: (): Promise<CodexResetResult> => ipcRenderer.invoke(IPC.QUOTA_CODEX_RESET),
    onUpdate(cb: (info: QuotaInfo) => void): () => void {
      const h = (_e: Electron.IpcRendererEvent, info: QuotaInfo) => cb(info);
      ipcRenderer.on(IPC.QUOTA_UPDATED, h);
      return () => ipcRenderer.removeListener(IPC.QUOTA_UPDATED, h);
    },
  },
  repoGroup: {
    getPrefs: (): Promise<RepoGroupPref[]> => ipcRenderer.invoke(IPC.REPOGROUP_GET_PREFS),
    setPrefs: (environmentId: string, prefs: RepoGroupPref[]): Promise<void> => ipcRenderer.invoke(IPC.REPOGROUP_SET_PREFS, environmentId, prefs),
  },
  sessionOrder: {
    getPrefs: (): Promise<SessionOrderPref[]> => ipcRenderer.invoke(IPC.SESSIONORDER_GET_PREFS),
    setPref: (environmentId: string, workingDir: string, orderedIds: string[]): Promise<void> =>
      ipcRenderer.invoke(IPC.SESSIONORDER_SET_PREF, environmentId, workingDir, orderedIds),
  },
  usage: {
    getSession: (sessionId: string): Promise<SessionUsage | null> =>
      ipcRenderer.invoke(IPC.USAGE_GET_SESSION, sessionId),
    getAll: (): Promise<UsageInfo> =>
      ipcRenderer.invoke(IPC.USAGE_GET_ALL),
    refresh: (sessionId?: string): Promise<UsageInfo> =>
      ipcRenderer.invoke(IPC.USAGE_REFRESH, sessionId),
    refreshPrices: (): Promise<UsageInfo> =>
      ipcRenderer.invoke(IPC.USAGE_REFRESH_PRICES),
    export: (format: UsageExportFormat): Promise<UsageExportResult> =>
      ipcRenderer.invoke(IPC.USAGE_EXPORT, format),
    onUpdate(cb: (info: UsageInfo) => void): () => void {
      const h = (_e: Electron.IpcRendererEvent, info: UsageInfo) => cb(info);
      ipcRenderer.on(IPC.USAGE_UPDATED, h);
      return () => ipcRenderer.removeListener(IPC.USAGE_UPDATED, h);
    },
  },
  ssh: {
    respondToHostVerify: (token: string, trust: boolean): void => {
      ipcRenderer.send(IPC.SSH_HOST_VERIFY_RESPONSE, token, trust);
    },
    onHostVerifyRequest(cb: (req: HostVerifyRequest) => void): () => void {
      const h = (_e: Electron.IpcRendererEvent, req: HostVerifyRequest) => cb(req);
      ipcRenderer.on(IPC.SSH_HOST_VERIFY_REQUEST, h);
      return () => ipcRenderer.removeListener(IPC.SSH_HOST_VERIFY_REQUEST, h);
    },
  },
  knownHosts: {
    list: (): Promise<KnownHostInfo[]> => ipcRenderer.invoke(IPC.KNOWN_HOSTS_LIST),
    delete: (id: string): Promise<void> => ipcRenderer.invoke(IPC.KNOWN_HOSTS_DELETE, id),
  },
  diagnostics: {
    export: (): Promise<DiagnosticsExportResult> => ipcRenderer.invoke(IPC.DIAGNOSTICS_EXPORT),
    openUserDataFolder: (): Promise<OpenFolderResult> => ipcRenderer.invoke(IPC.DIAGNOSTICS_OPEN_USER_DATA_FOLDER),
    openLogsFolder: (): Promise<OpenFolderResult> => ipcRenderer.invoke(IPC.DIAGNOSTICS_OPEN_LOGS_FOLDER),
  },
  display: {
    repair: (): Promise<DisplayRepairResult> => ipcRenderer.invoke(IPC.DISPLAY_REPAIR),
  },
  keybindings: {
    get: (): Promise<KeybindingOverrides> => ipcRenderer.invoke(IPC.KEYBINDINGS_GET),
    set: (overrides: KeybindingOverrides): Promise<void> => ipcRenderer.invoke(IPC.KEYBINDINGS_SET, overrides),
    resetAll: (): Promise<void> => ipcRenderer.invoke(IPC.KEYBINDINGS_RESET_ALL),
  },
  gifPanel: {
    getSettings: () => ipcRenderer.invoke(IPC.GIF_PANEL_GET_SETTINGS),
    updateSettings: patch => ipcRenderer.invoke(IPC.GIF_PANEL_UPDATE_SETTINGS, patch),
    addSources: () => ipcRenderer.invoke(IPC.GIF_PANEL_ADD_SOURCES),
    removeSource: source => ipcRenderer.invoke(IPC.GIF_PANEL_REMOVE_SOURCE, source),
    getLibrary: () => ipcRenderer.invoke(IPC.GIF_PANEL_GET_LIBRARY),
    readImage: id => ipcRenderer.invoke(IPC.GIF_PANEL_READ_IMAGE, id),
  },

  notifications: {
    getPrefs: (): Promise<NotificationPrefs> => ipcRenderer.invoke(IPC.NOTIFICATIONS_GET_PREFS),
    setPrefs: (prefs: NotificationPrefs): Promise<void> => ipcRenderer.invoke(IPC.NOTIFICATIONS_SET_PREFS, prefs),
    setSessionMuted: (sessionId: string, muted: boolean): Promise<void> =>
      ipcRenderer.invoke(IPC.SESSION_SET_NOTIFICATIONS_MUTED, sessionId, muted),
    setTaskbarBadge: (state: TaskbarBadgeState): void => {
      ipcRenderer.send(IPC.TASKBAR_SET_BADGE, state);
    },
    onSessionSelect(cb: (sessionId: string) => void): () => void {
      const h = (_e: Electron.IpcRendererEvent, sessionId: string) => cb(sessionId);
      ipcRenderer.on(IPC.NOTIFICATION_SESSION_SELECT, h);
      return () => ipcRenderer.removeListener(IPC.NOTIFICATION_SESSION_SELECT, h);
    },
  },
};

contextBridge.exposeInMainWorld('electronAPI', api);
