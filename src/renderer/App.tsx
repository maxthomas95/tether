import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import type { ITheme } from '@xterm/xterm';
import { SplitLayout } from './components/SplitLayout';
import { CanvasLayout } from './components/CanvasLayout';
import { saveCanvas, visibleCanvasPanels } from './lib/canvas-layout';
import { createPaneShortcuts } from './lib/pane-shortcuts';
import { captureSplit, restoreRecipeSplit } from './lib/workspace-recipes';
import { RepoGroup } from './components/sidebar/RepoGroup';
import { EnvironmentGroupHeader, type HomeFolderAction } from './components/sidebar/EnvironmentGroupHeader';
import { NewSessionDialog } from './components/sidebar/NewSessionDialog';
import { AlwaysOnSection } from './components/sidebar/AlwaysOnSection';
import { useAlwaysOn } from './hooks/useAlwaysOn';
import { NewEnvironmentDialog } from './components/sidebar/NewEnvironmentDialog';
import { ResumeChatDialog } from './components/sidebar/ResumeChatDialog';
import { SidebarResizeHandle } from './components/sidebar/SidebarResizeHandle';
import { SidebarUtilities } from './components/sidebar/SidebarUtilities';
import { QuotaFooter } from './components/sidebar/QuotaFooter';
import { GlobalUsageFooter } from './components/sidebar/GlobalUsageFooter';
import { VaultStatusPill } from './components/sidebar/VaultStatusPill';
import { VaultLoginPromptDialog } from './components/VaultLoginPromptDialog';
import { SettingsDialog } from './components/SettingsDialog';
import { CliMaintenanceDialog } from './components/CliMaintenanceDialog';
import { EnvironmentHealthDialog } from './components/EnvironmentHealthDialog';
import { WorkspaceRecipesDialog } from './components/WorkspaceRecipesDialog';
import { MenuBar } from './components/MenuBar';
import { KeyboardShortcutsDialog } from './components/KeyboardShortcutsDialog';
import { Launcher } from './components/Launcher';
import { UsageHistoryDialog } from './components/UsageHistoryDialog';
import { AboutDialog } from './components/AboutDialog';
import { HostKeyVerifyDialog } from './components/HostKeyVerifyDialog';
import { SetupWizard } from './components/SetupWizard';
import { Notifications, useNotifications } from './components/Notifications';
import { TransferCards } from './components/TransferCards';
import { useAttachments } from './hooks/useAttachments';
import { ConfirmDialog, useConfirmDialog } from './components/ConfirmDialog';
import type { UsageBudgetAlert } from './utils/usage-budget';
import { updateNotice } from './utils/update-notice';
import { formatCost } from './utils/usage-format';
import { codexResetNotice } from './utils/codex-quota';
import type { CodexResetOutcome } from '../shared/codex-types';
import { useTerminalManager } from './hooks/useTerminalManager';
import type { TerminalCursorStyle } from './hooks/useTerminalManager';
import { useWorkspaceLayout } from './hooks/useWorkspaceLayout';
import { useKeepRunningNotices } from './hooks/useKeepRunningNotices';
import { useWorkspacePersistence, type SavedWorkspaceSession, type WorkspaceRestoreFailure } from './hooks/useWorkspacePersistence';
import { useWorkspaceRecipeController, type OpenedWorkspaceRecipeLayout } from './hooks/useWorkspaceRecipeController';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useTerminalSearch } from './hooks/useTerminalSearch';
import { useTheme } from './hooks/useTheme';
import {
  clampMaxPanes,
  collectVisibleSessionIds,
  generatePaneId,
  findLeaf,
  getLeaves,
  getLeafCount,
  getPaneLocationForSession,
  isConstrainedLayout,
  removeSessionFromTree,
} from './lib/layout-tree';
import type { PaneLocation } from './lib/layout-tree';
import { CLI_TOOL_REGISTRY, toolSupportsHistory } from '../shared/cli-tools';
import { extractErrorMessage, formatSessionExitMessage } from './utils/errors';
import { initializeWorkspace, reconnectWorkspace } from './utils/workspace-initialization';
import { nextDuplicateLabel, nextNumberedLabel } from './utils/duplicate-label';
import type { RecentProject } from './utils/recent-projects';
import { buildSessionRestartOptions } from './utils/session-restart';
import { attentionQueue, nextInQueue } from './utils/attention-queue';
import { previousFocusedSession, pruneSessionHistory, recordSessionFocus } from './utils/session-history';
import { isSessionActive, isSessionWorking } from './utils/session-status';
import { runBatch, summarizeBatch, type BatchStepResult } from './utils/session-batch';
import { groupSessions, isHomeGroup, namedGroupsFor, repoGroupKey, reorderRepoPrefs, sessionsForEnvironment, sortRepoGroupEntries, sortSessionsByPref, toggleSetMember, visibleSessionAt, withKnownGroups } from './utils/sidebar-order';
import { namedGroupId, sidebarGroupKey } from '../shared/session-groups';
import { useSessionGroups } from './hooks/useSessionGroups';
import { useSeenSessions } from './hooks/useSeenSessions';
import { useAttentionAlerts } from './hooks/useAttentionAlerts';
import { useSavedFlag } from './hooks/useSavedFlag';
import { MoveToGroupDialog } from './components/sidebar/MoveToGroupDialog';
import {
  SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH, SIDEBAR_WIDTH_CONFIG_KEY, defaultSidebarWidth, parseSavedSidebarWidth,
} from './utils/sidebar-width';
import { readLastLines } from './utils/terminal-preview';
import type { LayoutNode } from '../shared/layout-types';
import { relaunchRequest, withLegacyClaudeResume } from './utils/create-session-request';
import type { SessionInfo, SessionState, EnvironmentInfo, EnvironmentType, LaunchProfileInfo, CreateSessionOptions, UpdateCheckResult, RepoGroupPref, SessionOrderPref, HostVerifyRequest, DisplayRepairResult } from '../shared/types';
import {
  DEFAULT_KEYBINDINGS,
  resolveBindings,
  formatChord,
  REPAIR_DISPLAY_CHORD,
  type Chord,
  type KeybindingAction,
  type KeybindingOverrides,
} from '../shared/keybindings';
import { useBroadcastTargets } from './hooks/useBroadcastTargets';
import type { MenuDef } from './components/MenuBar';
import { WelcomePane } from './components/WelcomePane';
import { Icon } from './components/Icon';
import { useRecentProjects } from './hooks/useRecentProjects';
import { useProjectLaunches } from './hooks/useProjectLaunches';
import { projectKey, type ProjectLaunch } from '../shared/project-launches';
import { commandItems, folderName, projectItems, sessionItems } from './utils/launcher';
import { useChildAgents } from './hooks/useChildAgents';
import { useChildAgentViewer } from './hooks/useChildAgentViewer';
import { countRunningChildren } from './utils/child-agents';
import { useEnvironmentActions } from './hooks/useEnvironmentActions';
import { SessionRightDrawer } from './components/SessionRightDrawer';
import { HandoffDialog } from './components/HandoffDialog';
import { SendOnceDialog } from './components/SendOnceDialog';
import { TranscriptPreviewDialog } from './components/TranscriptPreviewDialog';
import { useWorkflowModals, type PaneWorkflowProps } from './hooks/useWorkflowModals';
import { GifPanel } from './components/sidebar/GifPanel';
import { useGifPanelSettings } from './hooks/useGifPanelSettings';
import { PipPanel } from './components/sidebar/PipPanel';
import { usePipSettings } from './hooks/usePipSettings';

/** How long a remove or clear can be undone from its toast. */
const UNDO_TOAST_TTL_MS = 8000;

const DISPLAY_REPAIR_REFUSALS: Record<Extract<DisplayRepairResult, { ok: false }>['reason'], string> = {
  cooldown: 'The display was just repaired. Wait half a minute before trying again.',
  limit: 'The display was already repaired 3 times since Tether started. More GPU restarts could make Chromium close the app and end every session.',
  'no-gpu-process': 'Tether is not using a separate GPU process, so there is nothing to restart.',
  failed: 'Tether could not restart the GPU process. The log has the details.',
};

type CreateSessionOutcome =
  | { status: 'created'; session: SessionInfo }
  /** The user declined the Vault login the session needed. */
  | { status: 'cancelled' }
  | { status: 'failed'; error: unknown };

export function App() {
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  // Main starts and restarts always-on sessions itself, so they take no part
  // in the saved workspace, recipes or the grouping by folder.
  const workspaceSessions = useMemo(() => sessions.filter(s => !s.alwaysOnId), [sessions]);
  const [environments, setEnvironments] = useState<EnvironmentInfo[]>([]);
  const [profiles, setProfiles] = useState<LaunchProfileInfo[]>([]);
  const [sessionDialogOpen, setSessionDialogOpen] = useState(false);
  const [envDialogOpen, setEnvDialogOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [maintenanceTarget, setMaintenanceTarget] = useState<{ environmentId?: string; sessionId?: string } | null>(null);
  const [healthEnv, setHealthEnv] = useState<EnvironmentInfo | null>(null);
  const [settingsInitialSection, setSettingsInitialSection] = useState<'pip' | undefined>();
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [collapsedRepoGroupKeys, setCollapsedRepoGroupKeys] = useState<Set<string>>(new Set());
  const [sidebarWidth, setSidebarWidth] = useState(() => defaultSidebarWidth('comfortable'));
  const customSidebarWidthRef = useRef(false);
  const [uiDensity, setUiDensity] = useState('comfortable');
  const [compactSinglePane, setCompactSinglePane] = useState(false);
  const [terminalWebgl, setTerminalWebgl] = useState(false);
  const webglNotifiedRef = useRef(false);
  const [sidebarVisible, setSidebarVisible] = useState(true);
  const [usageExpanded, toggleUsageExpanded] = useSavedFlag('sidebarUsageExpanded');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const closeLauncher = useCallback(() => setSearchOpen(false), []);
  const [welcomeInitialDirectory, setWelcomeInitialDirectory] = useState<string | undefined>();
  const [aboutOpen, setAboutOpen] = useState(false);
  const [usageHistoryOpen, setUsageHistoryOpen] = useState(false);
  const [setupWizardOpen, setSetupWizardOpen] = useState(false);
  const [hostVerifyRequest, setHostVerifyRequest] = useState<HostVerifyRequest | null>(null);
  const [showResumeBadge, setShowResumeBadge] = useState(false);
  const [enableResumePicker, setEnableResumePicker] = useState(true);
  // The title bar's Layout control is the only place this changes. 1 means a single pane.
  const [maxPanes, setMaxPanes] = useState(1);
  const enablePaneSplitting = maxPanes > 1;
  const [resumePickerFor, setResumePickerFor] = useState<{ sessionId: string; workingDir: string; cliTool: CreateSessionOptions['cliTool']; currentTranscriptId?: string } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [draggingPaneId, setDraggingPaneId] = useState<string | null>(null);
  const [repoGroupPrefs, setRepoGroupPrefs] = useState<RepoGroupPref[]>([]);
  const [sessionOrderPrefs, setSessionOrderPrefs] = useState<SessionOrderPref[]>([]);
  // Placement only. Persistence reads workspaceSessions, so a group that is missing here is not forgotten.
  const sidebarSessions = useMemo(() => withKnownGroups(workspaceSessions, repoGroupPrefs), [workspaceSessions, repoGroupPrefs]);
  const [hideTerminalCursor, setHideTerminalCursor] = useState(true);
  const [terminalCursorStyle, setTerminalCursorStyle] = useState<TerminalCursorStyle>('block');
  const [terminalCursorBlink, setTerminalCursorBlink] = useState(true);
  const [defaultTerminalFontSize, setDefaultTerminalFontSize] = useState(14);
  const [terminalScrollback, setTerminalScrollback] = useState<number>(10000);
  // Empty string = use the CSS var default from tokens.css (Cascadia Code).
  // Non-empty = user-selected font stack, applied to `--font-mono-terminal` on
  // <html>, which xterm re-reads on the next theme/font effect tick.
  const [defaultTerminalFontFamily, setDefaultTerminalFontFamily] = useState<string>('');
  // Empty string = use the tokens.css default (IBM Plex Sans). Non-empty
  // overrides `--font-sans` on <html> so the whole UI re-renders in the
  // chosen face. Spacing tokens were tuned for Plex Sans; very different
  // faces may pack slightly tight or loose.
  const [uiFontFamily, setUiFontFamily] = useState<string>('');
  const [editingEnv, setEditingEnv] = useState<EnvironmentInfo | null>(null);
  // Welcome-pane CTA preselection: when the user clicks a CTA, we either
  // open NewSession with an env preselected, or open NewEnvironment with a
  // type preselected. Cleared whenever the relevant dialog closes.
  const [welcomeInitialEnvId, setWelcomeInitialEnvId] = useState<string | undefined>(undefined);
  /** Set while the New Session dialog was opened from a named group. */
  const [newSessionGroup, setNewSessionGroup] = useState<{ environmentId: string; groupId: string; name: string } | null>(null);
  const [welcomeInitialEnvType, setWelcomeInitialEnvType] = useState<EnvironmentType | undefined>(undefined);
  const [envMenuOpenId, setEnvMenuOpenId] = useState<string | null>(null);
  const envMenuRef = useRef<HTMLDivElement>(null);
  const [keybindingOverrides, setKeybindingOverrides] = useState<KeybindingOverrides>({});
  const resolvedBindings = useMemo(() => resolveBindings(keybindingOverrides), [keybindingOverrides]);
  const { notifications, notify, dismiss } = useNotifications();
  const notifyError = useCallback((title: string, err: unknown) => {
    notify({ type: 'error', title, message: extractErrorMessage(err) });
  }, [notify]);
  const { themeName, setTheme, previewTheme, xtermTheme, themeList, localThemeCatalog, reloadThemes } = useTheme(notifyError);
  const effectiveXtermTheme = useMemo(
    () => hideTerminalCursor ? withHiddenXtermCursor(xtermTheme) : xtermTheme,
    [hideTerminalCursor, xtermTheme],
  );
  const handleWebglFallback = useCallback((reason: 'context-loss' | 'unsupported') => {
    if (webglNotifiedRef.current) return;
    webglNotifiedRef.current = true;
    notify({
      type: 'info',
      title: 'Switched terminal to DOM renderer',
      message: reason === 'context-loss'
        ? 'Graphics context reset — your terminal fell back cleanly to the DOM renderer with no scrollback lost.'
        : 'WebGL2 is unavailable on this GPU — using the standard DOM terminal renderer instead.',
      ttl: 7000,
    });
  }, [notify]);

  const termManager = useTerminalManager(
    effectiveXtermTheme,
    defaultTerminalFontFamily,
    terminalCursorStyle,
    terminalCursorBlink,
    terminalScrollback,
    sessions,
    terminalWebgl,
    handleWebglFallback,
  );
  const attachments = useAttachments({ sessions, environments, pasteInto: termManager.pasteInto });
  const { layoutState, layoutDispatch, splitLayoutState, splitDispatch,
    canvasState, canvasDispatch, canvasEnabled, setCanvasEnabled, openCreatedSession } = useWorkspaceLayout(enablePaneSplitting);
  const gifPanel = useGifPanelSettings(notifyError);
  const pip = usePipSettings(notifyError);
  const notifyVaultAuthError = useCallback((err: unknown) => {
    const message = extractErrorMessage(err);
    if (/cancel/i.test(message)) return;
    notify({ type: 'error', title: 'Vault login failed', message });
  }, [notify]);
  const notifyBudgetCrossed = useCallback((alert: UsageBudgetAlert) => {
    const label = alert.period === 'daily' ? 'Daily' : 'Weekly';
    notify({
      type: 'warning',
      title: `${label} usage budget crossed`,
      message: `${formatCost(alert.cost)} used of ${formatCost(alert.threshold)} ${alert.period} budget.`,
      action: {
        label: 'Open usage history',
        onClick: () => setUsageHistoryOpen(true),
      },
    });
  }, [notify]);
  const notifyCodexQuotaLow = useCallback((message: string) => {
    notify({ type: 'warning', title: 'Codex quota running low', message });
  }, [notify]);
  const notifyCodexReset = useCallback((outcome: CodexResetOutcome) => {
    notify(codexResetNotice(outcome));
  }, [notify]);
  const { confirm: confirmDialog, dialogProps: confirmDialogProps } = useConfirmDialog();
  const currentLeafCount = getLeafCount(layoutState.root);
  const { broadcastPaneIds, broadcastSessionIds, broadcastActive, handleToggleBroadcastTarget, handleClearBroadcastTargets } =
    useBroadcastTargets({
      root: layoutState.root, enabled: !canvasEnabled && enablePaneSplitting && currentLeafCount >= 2,
      sessions, environments, confirmDialog, termManager,
    });
  const [vaultPrompt, setVaultPrompt] = useState<{ reason?: string; onDone: (loggedIn: boolean) => void } | null>(null);
  const expectedSessionExitIds = useRef<Set<string>>(new Set());
  const sessionsRef = useRef<SessionInfo[]>([]);
  // Gate the persist effect until the restore effect has finished reading the
  // saved workspace. Otherwise the initial-mount persist (with sessions=[])
  // races ahead of the multi-IPC restore chain and clobbers the saved
  // workspace before workspace.load() can read it. Persistence starts once
  // the restored sessions and any failed entries have been accounted for.
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const savedCanvas = useMemo(() => saveCanvas(canvasState, workspaceSessions.map(s => s.id)), [canvasState, workspaceSessions]);
  const effectiveMaxPanes = canvasEnabled ? Number.POSITIVE_INFINITY : maxPanes;

  const handleCanvasMode = useCallback((enabled: boolean) => {
    if (enabled) {
      const focused = splitLayoutState.root && splitLayoutState.focusedPaneId
        ? findLeaf(splitLayoutState.root, splitLayoutState.focusedPaneId)?.sessionId ?? null : null;
      canvasDispatch({ type: 'SEED', sessionIds: workspaceSessions.map(s => s.id), focusedSessionId: focused });
    } else if (!splitLayoutState.root) {
      const sessionId = canvasState.panels.find(p => p.id === canvasState.focusedPaneId)?.sessionId;
      if (sessionId) {
        const paneId = generatePaneId();
        splitDispatch({ type: 'SET_ROOT', root: { type: 'leaf', id: paneId, sessionId } });
        splitDispatch({ type: 'SET_FOCUS', paneId });
      }
    }
    setCanvasEnabled(enabled);
    handleClearBroadcastTargets();
    void window.electronAPI.config.set('sessionLayoutMode', enabled ? 'canvas' : 'split')
      .catch(error => notifyError('Could not save the layout mode', error));
  }, [workspaceSessions, splitLayoutState, splitDispatch, canvasState, canvasDispatch, setCanvasEnabled, notifyError, handleClearBroadcastTargets]);

  const markExpectedSessionExit = useCallback((sessionId: string) => {
    expectedSessionExitIds.current.add(sessionId);
    globalThis.setTimeout(() => {
      expectedSessionExitIds.current.delete(sessionId);
    }, 30_000);
  }, []);

  useEffect(() => {
    document.body.classList.toggle('tether-hide-cursor', hideTerminalCursor);
    return () => document.body.classList.remove('tether-hide-cursor');
  }, [hideTerminalCursor]);

  // Push the user's terminal font choice into the `--font-mono-terminal` CSS
  // var so xterm picks it up. Empty value means "use the tokens.css default."
  useEffect(() => {
    const trimmed = defaultTerminalFontFamily.trim();
    if (trimmed) {
      document.documentElement.style.setProperty('--font-mono-terminal', trimmed);
    } else {
      document.documentElement.style.removeProperty('--font-mono-terminal');
    }
  }, [defaultTerminalFontFamily]);

  // Same pattern for the UI font (`--font-sans`).
  useEffect(() => {
    const trimmed = uiFontFamily.trim();
    if (trimmed) {
      document.documentElement.style.setProperty('--font-sans', trimmed);
    } else {
      document.documentElement.style.removeProperty('--font-sans');
    }
  }, [uiFontFamily]);

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  // What the sidebar is currently built from, read at keypress time so the
  // switch-by-position shortcut does not rebuild the shortcut map on every
  // session state change.
  const sidebarPositionInputs = {
    environments, sessions: sidebarSessions, repoGroupPrefs, sessionOrderPrefs,
    collapsedEnvironmentIds: collapsedGroups, collapsedRepoGroupKeys, homeDir: globalThis.electronAPI.homeDir,
  };
  const sidebarOrderInputsRef = useRef(sidebarPositionInputs);
  sidebarOrderInputsRef.current = sidebarPositionInputs;

  // Derive activeSessionId from focused pane
  const focusedLeaf = layoutState.focusedPaneId && layoutState.root
    ? findLeaf(layoutState.root, layoutState.focusedPaneId)
    : null;
  const activeSessionId = focusedLeaf?.sessionId ?? null;
  const [focusHistory, setFocusHistory] = useState<readonly string[]>([]);
  const openSessionIds = useMemo(() => new Set(sessions.map(s => s.id)), [sessions]);
  useEffect(() => {
    setFocusHistory(prev => pruneSessionHistory(prev, openSessionIds));
  }, [openSessionIds]);
  useEffect(() => {
    setFocusHistory(prev => recordSessionFocus(prev, activeSessionId));
  }, [activeSessionId]);
  const previousSessionId = useMemo(
    () => previousFocusedSession(focusHistory, activeSessionId, openSessionIds),
    [focusHistory, activeSessionId, openSessionIds],
  );
  const savedSplit = useMemo(() => {
    const root = sessions.reduce<LayoutNode | null>(
      (node, s) => s.alwaysOnId ? removeSessionFromTree(node, s.id) : node, splitLayoutState.root,
    );
    return captureSplit(root, workspaceSessions.map(s => s.id)) ?? undefined;
  }, [splitLayoutState.root, sessions, workspaceSessions]);
  const { reportRestoreFailures, retainPendingRestores } = useWorkspacePersistence(
    workspaceSessions, activeSessionId, savedCanvas, workspaceReady, { notify, confirm: confirmDialog }, savedSplit,
  );
  // Sessions currently mounted AND visible (maximize hides everything else).
  const visibleSessionIds = useMemo(
    () => canvasEnabled ? new Set(visibleCanvasPanels(canvasState).map(p => p.sessionId))
      : collectVisibleSessionIds(layoutState.root, layoutState.maximizedPaneId),
    [canvasEnabled, canvasState, layoutState.root, layoutState.maximizedPaneId],
  );
  const { seenIds: seenSessionIds, markSeen } = useSeenSessions(sessions, visibleSessionIds);
  useKeepRunningNotices(sessions, notify);
  const environmentById = useMemo(() => new Map(environments.map(env => [env.id, env])), [environments]);
  const { recentProjects, dismissProject, recordSession } = useRecentProjects(workspaceSessions, environments);
  const { launches: projectLaunches, rememberLaunch, forgetLaunch } = useProjectLaunches();
  const handleDismissProject = useCallback((project: RecentProject) => {
    dismissProject(project);
    forgetLaunch(project.environmentId, project.workingDir);
  }, [dismissProject, forgetLaunch]);
  const childAgents = useChildAgents(sessions, environmentById);
  const childAgentViewer = useChildAgentViewer(
    childAgents.lists,
    useCallback((error: unknown) => notifyError('Could not save the subagent panel width', error), [notifyError]),
  );
  const viewedChildAgent = childAgentViewer.viewed;
  const viewedChildAgentRow = useMemo(
    () => (viewedChildAgent ? { sessionId: viewedChildAgent.sessionId, agentId: viewedChildAgent.agent.id } : null),
    [viewedChildAgent?.sessionId, viewedChildAgent?.agent.id],
  );
  const [availableUpdate, setAvailableUpdate] = useState<string | null>(null);
  const runningChildCounts = useMemo(() => countRunningChildren(childAgents.lists), [childAgents.lists]);

  // Load profiles on mount
  useEffect(() => {
    window.electronAPI.profile.list().then(setProfiles).catch(() => {});
  }, []);

  // Load repo group preferences on mount
  useEffect(() => {
    window.electronAPI.repoGroup.getPrefs().then(setRepoGroupPrefs).catch(() => {});
  }, []);

  // Load session-within-group order preferences on mount
  useEffect(() => {
    window.electronAPI.sessionOrder.getPrefs().then(setSessionOrderPrefs).catch(() => {});
  }, []);

  // Load keybinding overrides on mount
  useEffect(() => {
    window.electronAPI.keybindings.get().then(setKeybindingOverrides).catch(() => {});
  }, []);

  // Load resume-related UI settings
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      window.electronAPI.config.get?.('showResumeBadge')?.catch(() => null),
      window.electronAPI.config.get?.('enableResumePicker')?.catch(() => null),
      window.electronAPI.config.get?.('enablePaneSplitting')?.catch(() => null),
      window.electronAPI.config.get?.('maxPanes')?.catch(() => null),
      window.electronAPI.config.get?.('hideTerminalCursor')?.catch(() => null),
      window.electronAPI.config.get?.('terminalFontSize')?.catch(() => null),
      window.electronAPI.config.get?.('terminalFontFamily')?.catch(() => null),
      window.electronAPI.config.get?.('uiFontFamily')?.catch(() => null),
      window.electronAPI.config.get?.('terminalCursorStyle')?.catch(() => null),
      window.electronAPI.config.get?.('terminalCursorBlink')?.catch(() => null),
      window.electronAPI.config.get?.('terminalScrollback')?.catch(() => null),
      window.electronAPI.config.get?.('terminalWebgl')?.catch(() => null),
      window.electronAPI.config.get?.('compactSinglePane')?.catch(() => null),
    ]).then(([badge, picker, splitting, maxPaneValue, hideCursor, fontSize, fontFamily, uiFont, cursorStyle, cursorBlink, scrollback, webglSetting, compactSetting]) => {
      if (cancelled) return;
      setShowResumeBadge(badge === 'true');
      setEnableResumePicker(picker !== 'false');
      setMaxPanes(savedPaneLimit(splitting, maxPaneValue));
      const shouldHideCursor = hideCursor !== 'false';
      setHideTerminalCursor(shouldHideCursor);
      const parsedFontSize = fontSize ? parseInt(fontSize, 10) : NaN;
      if (Number.isFinite(parsedFontSize) && parsedFontSize >= 8 && parsedFontSize <= 32) {
        setDefaultTerminalFontSize(parsedFontSize);
      }
      setDefaultTerminalFontFamily(typeof fontFamily === 'string' ? fontFamily.trim() : '');
      setUiFontFamily(typeof uiFont === 'string' ? uiFont.trim() : '');
      if (cursorStyle === 'block' || cursorStyle === 'underline' || cursorStyle === 'bar') {
        setTerminalCursorStyle(cursorStyle);
      }
      setTerminalCursorBlink(cursorBlink !== 'false');
      const parsedScrollback = scrollback ? parseInt(scrollback, 10) : NaN;
      if (Number.isFinite(parsedScrollback)) {
        setTerminalScrollback(Math.max(100, Math.min(100000, parsedScrollback)));
      }
      const nextWebgl = webglSetting === 'true';
      if (!nextWebgl) webglNotifiedRef.current = false;
      setTerminalWebgl(nextWebgl);
      setCompactSinglePane(compactSetting === 'true');
    });
    return () => { cancelled = true; };
  }, [settingsOpen]);

  // Apply the saved interface density without changing terminal font sizes.
  useEffect(() => {
    let cancelled = false;
    window.electronAPI.config.get('uiDensity').then(value => {
      if (!cancelled) setUiDensity(value === 'compact' ? 'compact' : 'comfortable');
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [settingsOpen]);

  // A width the user dragged to wins over the density default and survives restarts.
  useEffect(() => {
    let cancelled = false;
    window.electronAPI.config.get(SIDEBAR_WIDTH_CONFIG_KEY).then(value => {
      const saved = parseSavedSidebarWidth(value);
      if (cancelled || saved === null) return;
      customSidebarWidthRef.current = true;
      setSidebarWidth(saved);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!customSidebarWidthRef.current) setSidebarWidth(defaultSidebarWidth(uiDensity));
  }, [uiDensity]);

  const handleSidebarResizeEnd = useCallback((width: number) => {
    customSidebarWidthRef.current = true;
    window.electronAPI.config.set(SIDEBAR_WIDTH_CONFIG_KEY, String(width))
      .catch(error => notifyError('Could not save the sidebar width', error));
  }, [notifyError]);

  // Check for first launch
  useEffect(() => {
    window.electronAPI.config.get('setupComplete').then(val => {
      if (val !== 'true') setSetupWizardOpen(true);
    }).catch(() => {});
  }, []);

  // Restore persisted window zoom level on mount
  useEffect(() => {
    window.electronAPI.config.get?.('windowZoomLevel').then(val => {
      const level = val !== null && val !== undefined ? parseFloat(val) : NaN;
      if (Number.isFinite(level)) window.electronAPI.webFrame.setZoomLevel(level);
    }).catch(() => {});
  }, []);

  // Load environments on mount, then restore workspace.
  // On a renderer-only reload (Ctrl+Shift+R), the main process still holds
  // live PTY sessions. Detect this by calling session.list() first — if live
  // sessions exist we reconnect to them instead of spawning new processes.
  useEffect(() => {
    let mounted = true;
    void initializeWorkspace(async () => {
        const envs = await window.electronAPI.environment.list();
        if (!mounted) return;
        setEnvironments(envs);

        const restoreCanvasMode = await window.electronAPI.config.get('sessionLayoutMode') === 'canvas';
        if (!mounted) return;
        setCanvasEnabled(restoreCanvasMode);

        // --- Reconnect path: renderer reload while main process has live sessions ---
        const allLive = await window.electronAPI.session.list();
        if (!mounted) return;
        const liveAlwaysOn = allLive.filter(s => s.alwaysOnId);
        for (const session of liveAlwaysOn) termManager.getOrCreate(session.id);
        setSessions(prev => [...prev.filter(s => !liveAlwaysOn.some(l => l.id === s.id)), ...liveAlwaysOn]);
        const liveSessions = allLive.filter(s => !s.alwaysOnId);
        if (liveSessions.length > 0) {
          // This is a reconnect scenario (renderer refreshed, not a fresh app launch).
          // The main process still owns the PTY processes — just rebuild UI state.
          const splittingSetting = await window.electronAPI.config.get?.('enablePaneSplitting');
          const maxPaneSetting = await window.electronAPI.config.get?.('maxPanes');
          const reconnectMaxPanes = savedPaneLimit(splittingSetting, maxPaneSetting);

          // Load saved workspace for ordering/focus hints
          const workspace = await window.electronAPI.workspace?.load?.();
          if (mounted && workspace) retainPendingRestores(workspace.sessions);

          const { orderedSessions, slotIds } = reconnectWorkspace(
            workspace?.sessions ?? [], liveSessions, envs.find(env => env.type === 'local')?.id,
          );
          const activeIndex = workspace?.activeIndex ?? 0;
          const activeId = slotIds[activeIndex] ?? orderedSessions[0]?.id;

          for (const session of orderedSessions) termManager.getOrCreate(session.id);
          if (mounted) {
            setSessions(prev => [...prev.filter(s => s.alwaysOnId), ...orderedSessions]);
            canvasDispatch({ type: 'RESTORE', saved: workspace?.canvas, sessionIds: slotIds });
            if (restoreCanvasMode && !workspace?.canvas) {
              canvasDispatch({ type: 'SEED', sessionIds: orderedSessions.map(s => s.id), focusedSessionId: activeId ?? null });
            }

            const restoreSlots = workspace?.split && slotIds.some(Boolean) ? slotIds : orderedSessions.map(s => s.id);
            const restored = restoreRecipeSplit({
              mode: 'split', split: workspace?.split ?? null, activeSessionIndex: restoreSlots.indexOf(activeId),
            }, restoreSlots, reconnectMaxPanes);
            splitDispatch({ type: 'SET_ROOT', root: restored.root });
            splitDispatch({ type: 'SET_FOCUS', paneId: restored.focusedPaneId });
          }
          return;
        }

        // --- Fresh launch path: no live sessions in main process ---
        const restoreSetting = await window.electronAPI.config.get?.('restoreOnLaunch');
        const restoreAll = restoreSetting !== 'false';

        const resumeSetting = await window.electronAPI.config.get?.('resumePreviousChats');
        const resumeChats = resumeSetting !== 'false';
        const splittingSetting = await window.electronAPI.config.get?.('enablePaneSplitting');
        const maxPaneSetting = await window.electronAPI.config.get?.('maxPanes');
        const restoreMaxPanes = savedPaneLimit(splittingSetting, maxPaneSetting);

        const workspace = await window.electronAPI.workspace?.load?.();
        // Sessions that kept running are shown again even when the others are not restored.
        const shouldRestore = (saved: SavedWorkspaceSession) => restoreAll || (!!saved.backgroundId && !saved.stopped);
        if (!workspace?.sessions.some(shouldRestore)) return;
        const restoredCanvasIds: Array<string | null> = workspace.sessions.map(() => null);

        const restoreFailures: WorkspaceRestoreFailure[] = [];

        for (let i = 0; i < workspace.sessions.length; i++) {
          const saved = workspace.sessions[i];
          if (!shouldRestore(saved)) continue;
          try {
            const session = await window.electronAPI.session.create({
              backgroundId: saved.backgroundId,
              workingDir: saved.workingDir,
              label: saved.label || undefined,
              environmentId: saved.environmentId,
              cliTool: saved.cliTool as CreateSessionOptions['cliTool'],
              customCliBinary: saved.customCliBinary,
              restoreStopped: saved.stopped,
              parked: saved.parked,
              resumeToolSessionId: resumeChats || saved.stopped ? saved.toolSessionId || saved.claudeSessionId : undefined,
              resumeClaudeSessionId: resumeChats && (!saved.cliTool || saved.cliTool === 'claude')
                ? saved.claudeSessionId || saved.toolSessionId
                : undefined,
              worktreeOf: saved.worktreeOf,
              launchSnapshotId: saved.launchSnapshotId,
            });
            if (!mounted) return;
            restoredCanvasIds[i] = session.id;
            termManager.getOrCreate(session.id);
            setSessions(prev => [...prev, session]);
          } catch (err) {
            // Skip sessions that fail to restore
            restoreFailures.push({
              label: saved.label || saved.workingDir,
              error: extractErrorMessage(err),
              saved,
            });
          }
        }

        if (mounted) reportRestoreFailures(restoreFailures);

        canvasDispatch({ type: 'RESTORE', saved: workspace.canvas, sessionIds: restoredCanvasIds });
        if (restoreCanvasMode && !workspace.canvas) {
          canvasDispatch({ type: 'SEED', sessionIds: restoredCanvasIds.filter((id): id is string => id !== null), focusedSessionId: restoredCanvasIds[workspace.activeIndex] ?? null });
        }
        const restored = restoreRecipeSplit({ mode: 'split', split: workspace.split ?? null, activeSessionIndex: workspace.activeIndex },
          restoredCanvasIds, restoreMaxPanes);
        splitDispatch({ type: 'SET_ROOT', root: restored.root });
        splitDispatch({ type: 'SET_FOCUS', paneId: restored.focusedPaneId });
    }, {
      isMounted: () => mounted,
      // Only now: a session that is already running makes the restore above
      // take this launch for a window reload.
      onReady: () => {
        setWorkspaceReady(true);
        void window.electronAPI.alwaysOn.startAll().catch(() => {});
      },
      onError: error => {
        notifyError('Workspace restore failed; restart Tether to retry. Saved workspace kept', error);
        void window.electronAPI.alwaysOn.startAll().catch(() => {});
      },
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!workspaceReady) return;
    canvasDispatch({ type: 'PRUNE', sessionIds: sessions.map(s => s.id) });
    for (const leaf of getLeaves(splitLayoutState.root)) {
      if (leaf.sessionId && !sessions.some(s => s.id === leaf.sessionId)) {
        splitDispatch({ type: 'REMOVE_SESSION', sessionId: leaf.sessionId });
      }
    }
  }, [sessions, workspaceReady, canvasDispatch, splitLayoutState.root, splitDispatch]);

  // Enforce the constrained 1/2/4 layout invariant after setting changes,
  // workspace restore, or legacy arbitrary split trees.
  useEffect(() => {
    if (canvasEnabled) return;
    if (
      layoutState.maxPanes === effectiveMaxPanes
      && isConstrainedLayout(layoutState.root, effectiveMaxPanes)
    ) {
      return;
    }
    layoutDispatch({ type: 'SET_MAX_PANES', maxPanes: effectiveMaxPanes });
  }, [
    effectiveMaxPanes,
    canvasEnabled,
    layoutState.root,
    layoutState.focusedPaneId,
    layoutState.maxPanes,
    layoutDispatch,
  ]);

  // Subscribe to PTY data and state changes
  useEffect(() => {
    const removeData = window.electronAPI.session.onData((sid, data) => {
      termManager.writeData(sid, data);
    });
    const removeState = window.electronAPI.session.onStateChange((sid, state: SessionState, waitingReason, statusDetail, statusSince) => {
      setSessions(prev => prev.map(s => s.id === sid ? { ...s, state, waitingReason, statusDetail, statusSince } : s));
    });
    const removeExit = globalThis.electronAPI.session.onExited((sid, exitInfo) => {
      const wasExpected = expectedSessionExitIds.current.delete(sid);
      const session = sessionsRef.current.find(s => s.id === sid);
      const mayGoOn = !wasExpected && !!session?.backgroundId;
      termManager.writeData(sid, `\r\n\x1b[90m[${mayGoOn ? 'Tether is no longer showing this session' : 'Session ended'}]\x1b[0m\r\n`);
      // An always-on session restarts itself and says so only when it gives up.
      if (!wasExpected && !exitInfo.parked && exitInfo.exitCode !== 0 && !session?.alwaysOnId) {
        notify({
          ...(mayGoOn
            ? { type: 'warning', title: `Lost the connection to ${session.label}`, message: 'It keeps running. Show it again from its pane.' }
            : { type: 'error', title: session ? `Session failed: ${session.label}` : 'Session failed', message: formatSessionExitMessage(exitInfo.exitCode, exitInfo.signal) }),
        });
      }
    });
    const removeUpdated = window.electronAPI.session.onUpdated((sid, info) => {
      setSessions(prev => prev.map(s => s.id === sid ? { ...s, ...info } : s));
    });
    return () => { removeData(); removeState(); removeExit(); removeUpdated(); };
  }, [termManager, notify]);

  /** Ask for a Vault login if this launch needs one. False when the user declined it. */
  const ensureVaultLogin = useCallback(async (createOpts: CreateSessionOptions): Promise<boolean> => {
    // If this session would resolve vault:// refs but the Vault token is
    // missing/expired, prompt for login first so the user doesn't have to
    // open Settings, click Log In, click Save, then retry.
    try {
      const preflight = await window.electronAPI.session.vaultPreflight(createOpts);
      if (preflight.needsLogin) {
        const loggedIn = await new Promise<boolean>(resolve => {
          setVaultPrompt({ reason: preflight.reason, onDone: resolve });
        });
        setVaultPrompt(null);
        return loggedIn;
      }
    } catch (preflightErr) {
      // Preflight failure shouldn't block session creation — fall through
      // and let session.create produce its own error if one is warranted.
      console.warn('Vault preflight failed:', preflightErr);
    }
    return true;
  }, []);

  /**
   * Vault preflight plus `session.create`, with the outcome returned instead
   * of reported, so bulk actions can run several in turn and say what really
   * happened. Registers the terminal; the caller places the session in the
   * sidebar and the layout.
   */
  const createSessionFromOptions = useCallback(async (createOpts: CreateSessionOptions): Promise<CreateSessionOutcome> => {
    if (!await ensureVaultLogin(createOpts)) return { status: 'cancelled' };
    try {
      const session = await window.electronAPI.session.create(createOpts);
      recordSession(session.id);
      termManager.getOrCreate(session.id);
      return { status: 'created', session };
    } catch (error) {
      return { status: 'failed', error };
    }
  }, [termManager, recordSession, ensureVaultLogin]);

  const showLaunchedSession = useCallback((session: SessionInfo) => {
    setSessions(prev => [...prev, session]);
    openCreatedSession(session.id);
    rememberLaunch(session.id);
  }, [openCreatedSession, rememberLaunch]);

  const handleCreateSession = useCallback(async (request: CreateSessionOptions): Promise<boolean> => {
    const createOpts = withLegacyClaudeResume(request);
    const outcome = await createSessionFromOptions(createOpts);
    if (outcome.status === 'created') {
      showLaunchedSession(outcome.session);
      return true;
    } else if (outcome.status === 'failed') {
      console.error('Failed to create session:', outcome.error);
      notifyError('Failed to create session', outcome.error);
    }
    // 'cancelled': the user declined the Vault login — silent abort.
    return false;
  }, [createSessionFromOptions, notifyError, showLaunchedSession]);

  const openNewSessionIn = useCallback((environmentId: string, workingDir: string) => {
    setWelcomeInitialEnvId(environmentId);
    setWelcomeInitialDirectory(workingDir);
    setSessionDialogOpen(true);
  }, []);

  /** Start a folder the way it was last started, without asking anything. */
  const handleStartProject = useCallback(async (launch: ProjectLaunch, { label, groupId }: { label?: string; groupId?: string } = {}) => {
    const environment = launch.environmentId ? environmentById.get(launch.environmentId) : environments.find(env => env.type === 'local');
    if (!environment) return;
    const key = projectKey(environment.id, launch.workingDir);
    const siblings = sessions.filter(s => projectKey(s.environmentId ?? environment.id, s.workingDir) === key).map(s => s.label);
    const name = folderName(launch.workingDir, environment.type, globalThis.electronAPI.homeDir);
    const outcome = await createSessionFromOptions(relaunchRequest(
      { ...launch, environmentId: environment.id, groupId },
      { label: label || nextNumberedLabel(name, siblings) },
    ));
    if (outcome.status === 'created') {
      showLaunchedSession(outcome.session);
    } else if (outcome.status === 'failed') {
      notifyError(`Could not start a session in ${name}`, outcome.error);
      // The saved settings are gone, for example because their profile was deleted.
      if (String(outcome.error).includes('Saved launch')) openNewSessionIn(environment.id, launch.workingDir);
    }
  }, [environmentById, environments, sessions, createSessionFromOptions, showLaunchedSession, notifyError, openNewSessionIn]);

  const registerRecipeSession = useCallback((session: SessionInfo) => {
    recordSession(session.id);
    termManager.getOrCreate(session.id);
    setSessions(previous => previous.some(existing => existing.id === session.id) ? previous : [...previous, session]);
  }, [recordSession, termManager]);
  const requestRecipeVaultLogin = useCallback(async (reason?: string) => {
    const loggedIn = await new Promise<boolean>(resolve => setVaultPrompt({ reason, onDone: resolve }));
    setVaultPrompt(null);
    return loggedIn;
  }, []);
  const applyRecipeLayout = useCallback((opened: OpenedWorkspaceRecipeLayout) => {
    splitDispatch({ type: 'SET_ROOT', root: opened.split.root });
    splitDispatch({ type: 'SET_FOCUS', paneId: opened.split.focusedPaneId });
    canvasDispatch({ type: 'RESTORE', saved: opened.canvas, sessionIds: opened.sessionIds });
    setCanvasEnabled(opened.mode === 'canvas');
    handleClearBroadcastTargets();
  }, [splitDispatch, canvasDispatch, setCanvasEnabled, handleClearBroadcastTargets]);
  const workspaceRecipes = useWorkspaceRecipeController({
    activeSessionId, splitState: splitLayoutState, canvasState, canvasEnabled,
    maxPanes,
    registerSession: registerRecipeSession, requestVaultLogin: requestRecipeVaultLogin,
    applyLayout: applyRecipeLayout, focusPane: termManager.focusPane, notifyError,
  });

  const forgetSession = useCallback((sessionId: string) => {
    termManager.remove(sessionId);
    layoutDispatch({ type: 'REMOVE_SESSION', sessionId });
    setSessions(prev => prev.filter(s => s.id !== sessionId));
  }, [termManager, layoutDispatch]);

  const adoptAlwaysOnSession = useCallback((session: SessionInfo, replacedId?: string) => {
    termManager.getOrCreate(session.id);
    setSessions(prev => [...prev.filter(s => s.id !== session.id && s.id !== replacedId), session]);
    if (!replacedId) return;
    layoutDispatch({ type: 'REPLACE_SESSION_ID', fromSessionId: replacedId, toSessionId: session.id });
    termManager.remove(replacedId);
  }, [termManager, layoutDispatch]);

  const relabelSession = useCallback((sessionId: string, label: string) => {
    setSessions(prev => prev.map(s => s.id === sessionId ? { ...s, label } : s));
  }, []);

  const alwaysOn = useAlwaysOn({
    adoptSession: adoptAlwaysOnSession, forgetSession, relabelSession, openSession: openCreatedSession,
    ensureVaultLogin, confirm: confirmDialog, notify, notifyError,
  });

  const {
    handleCreateEnvironment, handleUpdateEnvironment, handleDropEnvironment, handleMoveEnvironment,
  } = useEnvironmentActions(environments, setEnvironments, notifyError);

  /** One that keeps running takes a while to end on its own machine. The window does not wait for that. */
  const removeFromMain = useCallback(async (session: SessionInfo) => {
    const removed = window.electronAPI.session.remove(session.id);
    if (!session.backgroundId) return removed;
    void removed.catch(err => notifyError(`Could not stop ${session.label}. It may still be running`, err));
  }, [notifyError]);

  const handleDeleteEnvironment = useCallback(async (env: EnvironmentInfo) => {
    const envSessions = sessions.filter(s => s.environmentId === env.id);
    const alwaysOnCount = alwaysOn.rows.filter(row => row.environmentId === env.id).length;
    const removedCount = envSessions.filter(s => !s.alwaysOnId).length + alwaysOnCount;
    const message = removedCount > 0
      ? `Delete "${env.name}"? ${removedCount} session(s) will be removed.`
      : `Delete "${env.name}"?`;
    const result = await confirmDialog({
      title: 'Delete environment',
      message,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!result.confirmed) return;

    try {
      // Remove associated sessions first
      for (const s of envSessions) {
        markExpectedSessionExit(s.id);
        await removeFromMain(s);
        termManager.remove(s.id);
        layoutDispatch({ type: 'REMOVE_SESSION', sessionId: s.id });
      }
      await window.electronAPI.environment.delete(env.id);
      setEnvironments(prev => prev.filter(e => e.id !== env.id));
      setSessions(prev => prev.filter(s => !envSessions.some(es => es.id === s.id)));
    } catch (err) {
      console.error('Failed to delete environment:', err);
      notifyError('Failed to delete environment', err);
    }
  }, [sessions, alwaysOn.rows, termManager, layoutDispatch, notifyError, confirmDialog, markExpectedSessionExit, removeFromMain]);

  // Close env context menu on outside click
  useEffect(() => {
    if (!envMenuOpenId) return;
    envMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const handleClick = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest('.env-group-menu')) return;
      if (envMenuRef.current && !envMenuRef.current.contains(e.target as Node)) {
        setEnvMenuOpenId(null);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [envMenuOpenId]);

  const handleStop = useCallback(async (id: string) => {
    markExpectedSessionExit(id);
    try {
      await window.electronAPI.session.stop(id);
    } catch (err) {
      expectedSessionExitIds.current.delete(id);
      notifyError('Failed to stop session', err);
    }
  }, [markExpectedSessionExit, notifyError]);

  /**
   * Stop from the keyboard shortcut or the Session menu. Both act on whichever
   * session happens to be active, so a session that is mid-turn or blocked on
   * a permission prompt asks first; a session resting at its prompt stops at
   * once, as before. The sidebar's per-session Stop names its target and stays
   * immediate.
   */
  const stopConfirmOpenRef = useRef(false);
  const handleStopActive = useCallback(async (id: string) => {
    const session = sessionsRef.current.find(s => s.id === id);
    if (!session) return;
    if (isSessionWorking(session)) {
      if (stopConfirmOpenRef.current) return;
      stopConfirmOpenRef.current = true;
      try {
        const result = await confirmDialog({
          title: 'Stop session?',
          message: `"${session.label}" is still working. Stopping it interrupts the work in progress.`,
          confirmLabel: 'Stop session',
          danger: true,
        });
        if (!result.confirmed) return;
      } finally {
        stopConfirmOpenRef.current = false;
      }
    }
    await handleStop(id);
  }, [confirmDialog, handleStop]);

  const handleRename = useCallback(async (id: string, label: string) => {
    try {
      await window.electronAPI.session.rename(id, label);
      setSessions(prev => prev.map(s => s.id === id ? { ...s, label } : s));
    } catch (err) {
      notifyError('Failed to rename session', err);
    }
  }, [notifyError]);

  /** Bring a removed session back as a new one that resumes its conversation. */
  const recreateFromSnapshot = useCallback(async (snap: SessionInfo): Promise<BatchStepResult> => {
    const outcome = await createSessionFromOptions(buildSessionRestartOptions(snap));
    if (outcome.status !== 'created') return outcome;
    setSessions(prev => [...prev, outcome.session]);
    openCreatedSession(outcome.session.id);
    return { status: 'done' };
  }, [createSessionFromOptions, openCreatedSession]);

  /**
   * Undo for a remove or a clear. Sessions come back one at a time, so a Vault
   * login prompt is answered once and applies to the rest. Whatever could not
   * be brought back is named in a toast and stays on offer through Retry.
   */
  const restoreSnapshotsRef = useRef<(snapshots: SessionInfo[]) => Promise<void>>(async () => {});
  const restoreSnapshots = useCallback(async (snapshots: SessionInfo[]) => {
    const result = await runBatch(snapshots, recreateFromSnapshot);
    const remaining = [...result.failed.map(entry => entry.item), ...result.skipped];
    if (remaining.length === 0) return;
    notify({
      ...summarizeBatch('Restored', result, 'Choose Retry to try again.'),
      action: { label: 'Retry', onClick: () => { void restoreSnapshotsRef.current(remaining); } },
    });
  }, [recreateFromSnapshot, notify]);
  restoreSnapshotsRef.current = restoreSnapshots;

  const handleRemove = useCallback(async (id: string) => {
    const session = sessions.find(s => s.id === id);
    if (session?.alwaysOnId) {
      await alwaysOn.remove(session.alwaysOnId);
      return;
    }
    let removeWorktree = false;

    if (session?.worktreeOf) {
      const result = await confirmDialog({
        title: 'Remove session?',
        message: `Remove session "${session.label}"?`,
        confirmLabel: 'Remove',
        danger: true,
        checkbox: {
          label: `Also remove worktree at ${session.workingDir}`,
          hint: 'Worktree must have no uncommitted changes.',
          defaultChecked: false,
        },
      });
      if (!result.confirmed) return;
      removeWorktree = result.checkboxValue;
    }

    markExpectedSessionExit(id);
    try {
      await (session ? removeFromMain(session) : window.electronAPI.session.remove(id));
      termManager.remove(id);
      layoutDispatch({ type: 'REMOVE_SESSION', sessionId: id });
      setSessions(prev => prev.filter(s => s.id !== id));
    } catch (err) {
      expectedSessionExitIds.current.delete(id);
      notifyError('Failed to remove session', err);
      return;
    }

    // A worktree session was confirmed above (and its directory may be going
    // away); every other remove is immediate, so it can be taken back.
    if (session && !session.worktreeOf) {
      const snapshot = { ...session };
      notify({
        type: 'info',
        title: `Removed ${session.label}`,
        ttl: UNDO_TOAST_TTL_MS,
        action: { label: 'Undo', onClick: () => { void restoreSnapshots([snapshot]); } },
      });
    }

    if (removeWorktree && session?.worktreeOf) {
      try {
        await window.electronAPI.git.worktreeRemove({
          sourceRepo: session.worktreeOf,
          worktreePath: session.workingDir,
        });
        notify({ type: 'info', title: 'Worktree removed', message: session.workingDir });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        const forceResult = await confirmDialog({
          title: 'Worktree removal failed',
          message: `Could not remove worktree:\n\n${errMsg}\n\nForce remove? This discards any uncommitted changes in the worktree.`,
          confirmLabel: 'Force remove',
          cancelLabel: 'Keep worktree',
          danger: true,
        });
        if (forceResult.confirmed) {
          try {
            await window.electronAPI.git.worktreeRemove({
              sourceRepo: session.worktreeOf,
              worktreePath: session.workingDir,
              force: true,
            });
            notify({ type: 'info', title: 'Worktree force-removed', message: session.workingDir });
          } catch (forceErr) {
            notify({ type: 'error', title: 'Force remove failed', message: forceErr instanceof Error ? forceErr.message : String(forceErr) });
          }
        }
      }
    }
  }, [sessions, alwaysOn.remove, termManager, layoutDispatch, confirmDialog, notify, notifyError, markExpectedSessionExit, restoreSnapshots]);

  /**
   * Per-session opt-out for desktop notifications. Optimistic update on the
   * local SessionInfo so the context-menu label flips immediately; the main
   * process is the source of truth and will emit an onUpdated event with the
   * authoritative state anyway.
   */
  const handleToggleNotificationsMuted = useCallback(async (id: string, muted: boolean) => {
    try {
      await window.electronAPI.notifications.setSessionMuted(id, muted);
      setSessions(prev => prev.map(s => s.id === id ? { ...s, notificationsMuted: muted || undefined } : s));
    } catch (err) {
      notifyError('Failed to update notification mute', err);
    }
  }, [notifyError]);

  // Main publishes the flag over session.onUpdated without changing the detected state.
  const handleToggleParked = useCallback(async (id: string, parked: boolean) => {
    try {
      await window.electronAPI.session.setParked(id, parked);
    } catch (err) {
      notifyError(parked ? 'Failed to park session' : 'Failed to unpark session', err);
    }
  }, [notifyError]);

  const handleDuplicate = useCallback(async (id: string) => {
    const source = sessions.find(s => s.id === id);
    if (!source) return;
    const siblingLabels = sessions
      .filter(s => s.workingDir === source.workingDir)
      .map(s => s.label);
    const label = nextDuplicateLabel(source.label, siblingLabels);
    void handleCreateSession(relaunchRequest(source, { label }));
  }, [sessions, handleCreateSession]);

  const sessionGroups = useSessionGroups(sessions, repoGroupPrefs, setRepoGroupPrefs, notifyError);

  const handleNewSessionInGroup = useCallback((environmentId: string, groupKey: string) => {
    const group = namedGroupsFor(environmentId, repoGroupPrefs).find(g => g.id === namedGroupId(groupKey));
    if (!group) return;
    setNewSessionGroup({ environmentId, groupId: group.id, name: group.name });
    setWelcomeInitialEnvId(environmentId);
    setWelcomeInitialDirectory(sidebarSessions.find(s => s.groupId === group.id)?.workingDir);
    setSessionDialogOpen(true);
  }, [repoGroupPrefs, sidebarSessions]);

  const handleCreateFromDialog = useCallback((request: CreateSessionOptions) => handleCreateSession(
    newSessionGroup && newSessionGroup.environmentId === request.environmentId
      ? { ...request, groupId: newSessionGroup.groupId }
      : request,
  ), [handleCreateSession, newSessionGroup]);

  const handleStartAgain = useCallback((launch: ProjectLaunch, label: string) => {
    const groupId = newSessionGroup && newSessionGroup.environmentId === launch.environmentId ? newSessionGroup.groupId : undefined;
    void handleStartProject(launch, { label, groupId });
  }, [handleStartProject, newSessionGroup]);

  const groupActionTargets = useCallback((environmentId: string, groupKey: string): SessionInfo[] => {
    const env = environments.find(e => e.id === environmentId);
    if (!env) return [];
    return sessionsForEnvironment(env, sidebarSessions).filter(s => !s.parked && sidebarGroupKey(s) === groupKey);
  }, [sidebarSessions, environments]);

  const removeSessionsLocal = useCallback(async (targets: SessionInfo[]) => {
    for (const s of targets) {
      markExpectedSessionExit(s.id);
      try {
        await removeFromMain(s);
        termManager.remove(s.id);
        layoutDispatch({ type: 'REMOVE_SESSION', sessionId: s.id });
      } catch (err) {
        expectedSessionExitIds.current.delete(s.id);
        notifyError(`Failed to remove ${s.label}`, err);
      }
    }
    setSessions(prev => prev.filter(s => !targets.some(t => t.id === s.id)));
  }, [termManager, layoutDispatch, markExpectedSessionExit, notifyError, removeFromMain]);

  /**
   * Restart one session without a gap: start its replacement first, hand it
   * the old session's panes and sidebar slot, and only then remove the old
   * one. If the replacement cannot start, the original is left untouched.
   */
  const restartSessionInPlace = useCallback(async (old: SessionInfo): Promise<BatchStepResult> => {
    const outcome = await createSessionFromOptions(buildSessionRestartOptions(old));
    if (outcome.status !== 'created') return outcome;
    const fresh = old.fontSize === undefined ? outcome.session : { ...outcome.session, fontSize: old.fontSize };
    setSessions(prev => prev.some(s => s.id === old.id)
      ? prev.map(s => s.id === old.id ? fresh : s)
      : [...prev, fresh]);
    layoutDispatch({ type: 'REPLACE_SESSION_ID', fromSessionId: old.id, toSessionId: fresh.id });
    markExpectedSessionExit(old.id);
    try {
      await window.electronAPI.session.remove(old.id);
    } catch (err) {
      // The old process may still be alive; keep its row so it stays reachable.
      expectedSessionExitIds.current.delete(old.id);
      setSessions(prev => prev.some(s => s.id === old.id) ? prev : [...prev, old]);
      notifyError(`Restarted ${old.label}, but could not remove the previous session`, err);
      return { status: 'done' };
    }
    termManager.remove(old.id);
    return { status: 'done' };
  }, [createSessionFromOptions, layoutDispatch, markExpectedSessionExit, termManager, notifyError]);

  const handleStopAllInGroup = useCallback(async (environmentId: string, workingDir: string) => {
    const targets = groupActionTargets(environmentId, workingDir).filter(
      s => s.state === 'running' || s.state === 'starting' || s.state === 'waiting',
    );
    if (targets.length === 0) return;
    for (const s of targets) {
      markExpectedSessionExit(s.id);
      try {
        await window.electronAPI.session.stop(s.id);
      } catch (err) {
        expectedSessionExitIds.current.delete(s.id);
        notifyError(`Failed to stop ${s.label}`, err);
      }
    }
    notify({
      type: 'info',
      title: `Stopped ${targets.length} session${targets.length === 1 ? '' : 's'}`,
      ttl: 5000,
    });
  }, [groupActionTargets, markExpectedSessionExit, notify, notifyError]);

  const restartAllBusyRef = useRef(false);
  const handleRestartAllInGroup = useCallback(async (environmentId: string, workingDir: string) => {
    const targets = groupActionTargets(environmentId, workingDir);
    if (targets.length === 0) return;
    // One bulk restart at a time: a second click would target sessions that
    // are in the middle of being replaced.
    if (restartAllBusyRef.current) return;
    restartAllBusyRef.current = true;
    try {
      const result = await runBatch(targets.map(s => ({ ...s })), restartSessionInPlace);
      const summary = summarizeBatch('Restarted', result, 'They were left as they were.');
      // Keep a partial result on screen long enough to read the names.
      notify(summary.type === 'info' ? summary : { ...summary, ttl: 12000 });
    } finally {
      restartAllBusyRef.current = false;
    }
  }, [groupActionTargets, restartSessionInPlace, notify]);

  const handleClearAllInGroup = useCallback(async (environmentId: string, workingDir: string) => {
    const targets = groupActionTargets(environmentId, workingDir);
    if (targets.length === 0) return;
    const snapshots = targets.map(s => ({ ...s }));
    await removeSessionsLocal(targets);
    notify({
      type: 'info',
      title: `Cleared ${snapshots.length} session${snapshots.length === 1 ? '' : 's'}`,
      ttl: UNDO_TOAST_TTL_MS,
      action: {
        label: 'Undo',
        onClick: () => { void restoreSnapshots(snapshots); },
      },
    });
  }, [groupActionTargets, removeSessionsLocal, restoreSnapshots, notify]);

  const canResumePrevious = useCallback((session: SessionInfo) => {
    if (!enableResumePicker) return false;
    const cliTool = session.cliTool || 'claude';
    if (!toolSupportsHistory(cliTool)) return false;
    if (!session.environmentId) return true;
    return environmentById.get(session.environmentId)?.type === 'local';
  }, [enableResumePicker, environmentById]);

  const handleOpenResumePicker = useCallback((id: string) => {
    const source = sessions.find(s => s.id === id);
    if (!source) return;
    setResumePickerFor({
      sessionId: id,
      workingDir: source.workingDir,
      cliTool: source.cliTool || 'claude',
      currentTranscriptId: source.toolSessionId || source.claudeSessionId,
    });
  }, [sessions]);

  const handlePickResume = useCallback((transcriptId: string) => {
    if (!resumePickerFor) return;
    const source = sessions.find(s => s.id === resumePickerFor.sessionId);
    if (!source) return;
    // Carry the source session's saved launch settings (profile, env, flags)
    // the way Duplicate does; otherwise a session launched under an API-key
    // or model profile would resume under the defaults.
    void handleCreateSession(relaunchRequest(source, { resumeToolSessionId: transcriptId }));
  }, [resumePickerFor, sessions, handleCreateSession]);

  // Sidebar session click: focus existing pane or replace focused pane
  const handleSelectSession = useCallback((sessionId: string) => {
    if (canvasEnabled) {
      canvasDispatch({ type: 'OPEN', sessionId });
      const paneId = canvasState.panels.find(p => p.sessionId === sessionId)?.id;
      if (paneId) requestAnimationFrame(() => termManager.focusPane(paneId));
      return;
    }
    if (layoutState.root) {
      const leaves = getLeaves(layoutState.root);
      const existingLeaf = leaves.find(l => l.sessionId === sessionId);
      if (existingLeaf) {
        layoutDispatch({ type: 'SET_FOCUS', paneId: existingLeaf.id });
        termManager.focusPane(existingLeaf.id);
        return;
      }

      const focusedLeaf = layoutState.focusedPaneId
        ? leaves.find(l => l.id === layoutState.focusedPaneId)
        : null;
      const emptyLeaf = focusedLeaf?.sessionId === null
        ? focusedLeaf
        : leaves.find(l => l.sessionId === null);
      if (emptyLeaf) {
        layoutDispatch({ type: 'REPLACE_SESSION', paneId: emptyLeaf.id, sessionId });
        layoutDispatch({ type: 'SET_FOCUS', paneId: emptyLeaf.id });
        return;
      }
    }
    if (layoutState.focusedPaneId) {
      layoutDispatch({ type: 'REPLACE_SESSION', paneId: layoutState.focusedPaneId, sessionId });
    } else if (!layoutState.root) {
      const paneId = generatePaneId();
      const root: LayoutNode = { type: 'leaf', id: paneId, sessionId };
      layoutDispatch({ type: 'SET_ROOT', root });
      layoutDispatch({ type: 'SET_FOCUS', paneId });
    }
  }, [layoutState.root, layoutState.focusedPaneId, layoutDispatch, termManager, canvasEnabled, canvasState.panels, canvasDispatch]);

  /**
   * Activate a session chosen from the Ctrl+P launcher. Deliberately
   * reuses the sidebar's selection path (handleSelectSession) so search and
   * click behave identically — including replacing the focused/empty pane when
   * the session isn't already mounted. The only addition is the pane-location
   * badge's un-maximize behavior: if a different pane is maximized, drop the
   * maximize first so the focused/placed session is actually visible (mirrors
   * handleFocusPane / onFocusPaneDirection).
   */
  const handleActivateFromSearch = useCallback((sessionId: string) => {
    if (layoutState.root && layoutState.maximizedPaneId) {
      const maximizedLeaf = findLeaf(layoutState.root, layoutState.maximizedPaneId);
      // Keep the maximize only when the chosen session IS the maximized pane;
      // in every other case it would stay hidden behind the maximize.
      if (maximizedLeaf?.sessionId !== sessionId) {
        layoutDispatch({ type: 'TOGGLE_MAXIMIZE', paneId: layoutState.maximizedPaneId });
      }
    }
    handleSelectSession(sessionId);
  }, [layoutState.root, layoutState.maximizedPaneId, layoutDispatch, handleSelectSession]);

  // Sessions that ask for the user, for the sidebar pill, its list, the
  // keyboard shortcut and the Session menu item.
  const attention = useMemo(() => attentionQueue(sessions, seenSessionIds), [sessions, seenSessionIds]);
  useAttentionAlerts(sessions, attention);
  const handleJumpToNextWaiting = useCallback(() => {
    const nextId = nextInQueue(attention, activeSessionId);
    if (nextId) handleActivateFromSearch(nextId);
  }, [attention, activeSessionId, handleActivateFromSearch]);
  const handleSwitchToPreviousSession = useCallback(() => {
    if (previousSessionId) handleActivateFromSearch(previousSessionId);
  }, [previousSessionId, handleActivateFromSearch]);
  const handleMarkFinishedSeen = useCallback(() => {
    markSeen(new Set(attention.filter(item => item.kind === 'finished').map(item => item.session.id)));
  }, [attention, markSeen]);

  const toggleGroup = useCallback((envId: string) => {
    setCollapsedGroups(prev => {
      const next = new Set(prev);
      if (next.has(envId)) next.delete(envId);
      else next.add(envId);
      return next;
    });
  }, []);

  const toggleRepoGroup = useCallback((environmentId: string, workingDir: string) => {
    setCollapsedRepoGroupKeys(previous => toggleSetMember(previous, repoGroupKey(environmentId, workingDir)));
  }, []);

  // Bridge desktop notification clicks → in-app session focus. The notification
  // service in the main process focuses the window; this hook handles the
  // sidebar selection so the right session pops to the front. Declared after
  // handleSelectSession so the dependency is in scope.
  useEffect(() => {
    return window.electronAPI.notifications.onSessionSelect((sessionId) => {
      handleSelectSession(sessionId);
    });
  }, [handleSelectSession]);

  // Drag handlers for sidebar → terminal area
  const handleDragStart = useCallback(() => {
    setIsDragging(true);
    setDraggingPaneId(null);
  }, []);

  const handleDragEnd = useCallback(() => {
    setIsDragging(false);
    setDraggingPaneId(null);
  }, []);

  // Repo group pin/reorder helpers
  const { homeDir } = globalThis.electronAPI;
  const sortRepoGroups = useCallback((
    entries: [string, SessionInfo[]][],
    env: Pick<EnvironmentInfo, 'id' | 'type'>,
  ): [string, SessionInfo[]][] => sortRepoGroupEntries(
    entries, repoGroupPrefs.filter(p => p.environmentId === env.id), { type: env.type, homeDir },
  ), [repoGroupPrefs, homeDir]);

  const handleRenameGroup = useCallback(async (environmentId: string, workingDir: string, name: string) => {
    const prefs = repoGroupPrefs.filter(p => p.environmentId === environmentId);
    const existing = prefs.find(p => p.workingDir === workingDir);
    const displayName = name.trim() || undefined;
    if (existing?.displayName === displayName) return;
    const updated = [...prefs.filter(p => p !== existing),
      { pinned: false, ...existing, environmentId, workingDir, displayName }];
    try {
      await window.electronAPI.repoGroup.setPrefs(environmentId, updated);
      setRepoGroupPrefs(prev => [...prev.filter(p => p.environmentId !== environmentId), ...updated]);
    } catch (err) {
      notifyError('Failed to rename repo group', err);
    }
  }, [repoGroupPrefs, notifyError]);

  const handleTogglePin = useCallback(async (environmentId: string, workingDir: string) => {
    const envPrefs = repoGroupPrefs.filter(p => p.environmentId === environmentId);
    const existing = envPrefs.find(p => p.workingDir === workingDir);
    const newPinned = !(existing?.pinned ?? false);
    let updated: RepoGroupPref[];
    if (existing) {
      updated = envPrefs.map(p =>
        p.workingDir === workingDir ? { ...p, pinned: newPinned } : p,
      );
    } else {
      updated = [...envPrefs, { environmentId, workingDir, pinned: newPinned, sortOrder: envPrefs.length }];
    }
    setRepoGroupPrefs(prev => [
      ...prev.filter(p => p.environmentId !== environmentId),
      ...updated,
    ]);
    try {
      await window.electronAPI.repoGroup.setPrefs(environmentId, updated);
    } catch (err) {
      notifyError('Failed to update repo group', err);
    }
  }, [repoGroupPrefs, notifyError]);

  /**
   * Sort sessions inside a single repo group by the user-saved order. New
   * sessions (not in the prefs list) sink to the bottom, with creation order
   * as the tiebreaker so a fresh session always lands after older ones.
   */
  const sortSessionsInGroup = useCallback((
    envId: string,
    workingDir: string,
    groupSessions: SessionInfo[],
  ): SessionInfo[] => {
    const pref = sessionOrderPrefs.find(p => p.environmentId === envId && p.workingDir === workingDir);
    return sortSessionsByPref(pref, groupSessions);
  }, [sessionOrderPrefs]);

  const handleReorderSession = useCallback(async (
    envId: string,
    groupKey: string,
    sourceSessionId: string,
    targetSessionId: string,
    position: 'above' | 'below',
  ) => {
    if (sourceSessionId === targetSessionId) return;
    // A row dropped from another group joins this one first.
    const source = sidebarSessions.find(s => s.id === sourceSessionId);
    if (!source) return;
    if (sidebarGroupKey(source) !== groupKey && !await sessionGroups.moveSession(sourceSessionId, namedGroupId(groupKey) ?? null)) return;
    // Build the current group ordering from live sessions, then move source.
    const env = environments.find(e => e.id === envId);
    const members = env ? sessionsForEnvironment(env, sidebarSessions).filter(s => sidebarGroupKey(s) === groupKey) : [];
    const sortedIds = sortSessionsInGroup(envId, groupKey, members).map(s => s.id);
    const without = sortedIds.filter(id => id !== sourceSessionId);
    const targetIdx = without.indexOf(targetSessionId);
    if (targetIdx === -1) return;
    const insertIdx = position === 'above' ? targetIdx : targetIdx + 1;
    without.splice(insertIdx, 0, sourceSessionId);
    setSessionOrderPrefs(prev => [
      ...prev.filter(p => !(p.environmentId === envId && p.workingDir === groupKey)),
      { environmentId: envId, workingDir: groupKey, orderedIds: without },
    ]);
    try {
      await window.electronAPI.sessionOrder.setPref(envId, groupKey, without);
    } catch (err) {
      notifyError('Failed to reorder sessions', err);
    }
  }, [sidebarSessions, environments, sortSessionsInGroup, sessionGroups.moveSession, notifyError]);

  const handleDropRepoGroup = useCallback(async (
    environmentId: string,
    sourceDir: string,
    targetDir: string,
    position: 'above' | 'below',
  ) => {
    // Get current sorted order for this environment
    const env = environments.find(e => e.id === environmentId);
    if (!env) return;
    const envPrefs = repoGroupPrefs.filter(p => p.environmentId === environmentId);
    const sorted = sortRepoGroups(groupSessions(sessionsForEnvironment(env, sidebarSessions), envPrefs), env)
      .map(([key]) => key);
    // Remove source, insert at target position
    const without = sorted.filter(d => d !== sourceDir);
    const targetIdx = without.indexOf(targetDir);
    const insertIdx = position === 'above' ? targetIdx : targetIdx + 1;
    without.splice(insertIdx, 0, sourceDir);
    // Build updated prefs preserving pinned status
    const updated = reorderRepoPrefs(environmentId, without, envPrefs);
    setRepoGroupPrefs(prev => [
      ...prev.filter(p => p.environmentId !== environmentId),
      ...updated,
    ]);
    try {
      await window.electronAPI.repoGroup.setPrefs(environmentId, updated);
    } catch (err) {
      notifyError('Failed to reorder repo groups', err);
    }
  }, [sidebarSessions, environments, repoGroupPrefs, sortRepoGroups, notifyError]);

  /** The home folder has no heading, so its group actions live in the environment's menu. */
  const homeFolderActions = useCallback((environmentId: string, homeGroups: [string, SessionInfo[]][]): HomeFolderAction[] => {
    const members = homeGroups.flatMap(([, group]) => group).filter(s => !s.parked);
    if (members.length === 0) return [];
    const active = members.filter(isSessionActive).length;
    const forEachGroup = (action: (environmentId: string, key: string) => Promise<void>) => () => {
      void (async () => { for (const [key] of homeGroups) await action(environmentId, key); })();
    };
    return [
      { label: active > 0 ? `Stop all (${active})` : 'Stop all', disabled: active === 0, onSelect: forEachGroup(handleStopAllInGroup) },
      { label: 'Restart all', onSelect: forEachGroup(handleRestartAllInGroup) },
      { label: 'Clear all', danger: true, onSelect: forEachGroup(handleClearAllInGroup) },
    ];
  }, [handleStopAllInGroup, handleRestartAllInGroup, handleClearAllInGroup]);

  // Drag handler for pane header drags
  const handlePaneDragStateChange = useCallback((dragging: boolean, sourcePaneId?: string) => {
    setIsDragging(dragging);
    setDraggingPaneId(dragging ? (sourcePaneId ?? null) : null);
  }, []);

  // Drop handler for empty main area
  const handleMainDragOver = useCallback((e: React.DragEvent) => {
    if (!layoutState.root) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  }, [layoutState.root]);

  const handleMainDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    const sessionId = e.dataTransfer.getData('application/tether-session');
    if (!sessionId) return;

    if (!layoutState.root) {
      const paneId = generatePaneId();
      const root: LayoutNode = { type: 'leaf', id: paneId, sessionId };
      layoutDispatch({ type: 'SET_ROOT', root });
      layoutDispatch({ type: 'SET_FOCUS', paneId });
    }
    setIsDragging(false);
  }, [layoutState.root, layoutDispatch]);

  const handleSetupWizardClose = useCallback(() => {
    setSetupWizardOpen(false);
  }, []);

  const handleSetupWizardComplete = useCallback((opts?: { openNewSession?: boolean }) => {
    setSetupWizardOpen(false);
    void window.electronAPI.config.set('setupComplete', 'true').catch(err => {
      notifyError('Failed to save setup status', err);
    });
    if (opts?.openNewSession) setSessionDialogOpen(true);
  }, [notifyError]);

  // Window zoom: persist whatever level is set so the next launch matches.
  const setWindowZoom = useCallback((level: number) => {
    const clamped = Math.max(-3, Math.min(3, level));
    window.electronAPI.webFrame.setZoomLevel(clamped);
    window.electronAPI.config.set?.('windowZoomLevel', String(clamped))
      .catch(error => notifyError('Could not save the window zoom', error));
  }, [notifyError]);

  const handleSessionFontSizeChange = useCallback((sessionId: string, delta: number) => {
    setSessions(prev => prev.map(s => {
      if (s.id !== sessionId) return s;
      const current = s.fontSize ?? defaultTerminalFontSize;
      const next = Math.max(8, Math.min(32, current + delta));
      return next === current ? s : { ...s, fontSize: next };
    }));
  }, [defaultTerminalFontSize]);

  const handleResetSessionFontSizes = useCallback(() => {
    setSessions(prev => prev.map(s => s.fontSize === undefined ? s : { ...s, fontSize: undefined }));
  }, []);

  // Welcome-pane CTA handlers (adaptive: jump to NewSession if an env of the
  // requested type already exists, else open NewEnvironment with the type
  // preselected so the user sets it up first). See docs/UX_REFRESH.md §5.
  const openWelcomeCta = useCallback((type: EnvironmentType) => {
    const existing = environments.find(e => e.type === type);
    if (existing) {
      setWelcomeInitialEnvId(existing.id);
      setWelcomeInitialEnvType(undefined);
      setSessionDialogOpen(true);
    } else {
      setWelcomeInitialEnvId(undefined);
      setWelcomeInitialEnvType(type);
      setEditingEnv(null);
      setEnvDialogOpen(true);
    }
  }, [environments]);
  const handleWelcomeNewLocal = useCallback(() => openWelcomeCta('local'), [openWelcomeCta]);
  const handleWelcomeConnectSsh = useCallback(() => openWelcomeCta('ssh'), [openWelcomeCta]);
  const handleWelcomeOpenCoder = useCallback(() => openWelcomeCta('coder'), [openWelcomeCta]);
  // Resume link: NewSessionDialog supports picking a transcript to resume
  // during creation; that's the closest first-class entry point today.
  const handleWelcomeResume = useCallback(() => {
    setWelcomeInitialEnvId(undefined);
    setWelcomeInitialEnvType(undefined);
    setSessionDialogOpen(true);
  }, []);

  const handlePaneLimitChange = useCallback((limit: number | 'canvas') => {
    if (limit === 'canvas') { handleCanvasMode(true); return; }
    void (async () => {
      try {
        await window.electronAPI.config.set('maxPanes', String(limit));
        await window.electronAPI.config.set('enablePaneSplitting', limit > 1 ? 'true' : 'false');
        setMaxPanes(limit);
        handleCanvasMode(false);
      } catch (error) {
        notifyError('Could not update the pane layout', error);
      }
    })();
  }, [handleCanvasMode, setMaxPanes, notifyError]);

  const createWorkflowSession = useCallback(async (request: CreateSessionOptions): Promise<SessionInfo | null> => {
    const outcome = await createSessionFromOptions(withLegacyClaudeResume(request));
    if (outcome.status === 'created') {
      setSessions(prev => [...prev, outcome.session]);
      rememberLaunch(outcome.session.id);
      return outcome.session;
    }
    if (outcome.status === 'failed') {
      notifyError('Failed to create session', outcome.error);
    }
    return null;
  }, [createSessionFromOptions, rememberLaunch, notifyError]);

  const openSessionSideBySide = useCallback((sessionId: string) => {
    if (canvasEnabled) {
      openCreatedSession(sessionId);
      return;
    }
    if (maxPanes < 2) {
      handlePaneLimitChange(2);
      splitDispatch({ type: 'SET_MAX_PANES', maxPanes: 2 });
    }
    splitDispatch({ type: 'OPEN_SESSION', sessionId, split: true });
  }, [canvasEnabled, openCreatedSession, maxPanes, handlePaneLimitChange, splitDispatch]);

  const notifyWorkflowInfo = useCallback((title: string, message?: string) => {
    notify({ type: 'info', title, message, ttl: 5000 });
  }, [notify]);

  const workflows = useWorkflowModals({
    sessions,
    createSession: createWorkflowSession,
    openSideBySide: openSessionSideBySide,
    openNormal: openCreatedSession,
    notifyError,
    notifyInfo: notifyWorkflowInfo,
  });

  const handleOpenChildAgent = useCallback((
    sessionId: string,
    agent: Parameters<typeof childAgentViewer.toggle>[1],
    viaKeyboard: boolean,
  ) => {
    workflows.setRightDrawerTab('subagent');
    childAgentViewer.toggle(sessionId, agent, viaKeyboard);
  }, [workflows.setRightDrawerTab, childAgentViewer.toggle]);

  const handleToggleCompactSinglePane = useCallback(() => {
    setCompactSinglePane(prev => {
      const next = !prev;
      void window.electronAPI.config.set('compactSinglePane', next ? 'true' : 'false')
        .catch(error => notifyError('Could not save the compact bar setting', error));
      return next;
    });
  }, [notifyError]);

  const paneWorkflows = useMemo<PaneWorkflowProps>(() => ({
    changesSessionId: workflows.changesSessionId,
    onToggleChanges: workflows.toggleChanges,
    mountedShellSessionIds: workflows.mountedShellIds,
    visibleShellSessionIds: workflows.visibleShellIds,
    onToggleShell: workflows.toggleShell,
    onHideShell: workflows.hideShell,
    onKillShell: workflows.killShell,
    xtermTheme: effectiveXtermTheme,
    terminalFontFamily: defaultTerminalFontFamily || 'Cascadia Code, Consolas, monospace',
    compactSinglePane,
  }), [
    workflows.changesSessionId,
    workflows.toggleChanges,
    workflows.mountedShellIds,
    workflows.visibleShellIds,
    workflows.toggleShell,
    workflows.hideShell,
    workflows.killShell,
    effectiveXtermTheme,
    defaultTerminalFontFamily,
    compactSinglePane,
  ]);

  const workflowModalOpen = workflows.handoffSessionId !== null
    || workflows.sendOnceOpen
    || workflows.transcriptPreview !== null
    || workflows.transcriptPreviewLoading
    || workflows.transcriptPreviewError !== null;

  const { moveTarget } = sessionGroups;
  const movingSession = moveTarget ? sidebarSessions.find(s => s.id === moveTarget.sessionId) : undefined;
  const modalOpen = sessionDialogOpen || movingSession !== undefined || envDialogOpen || settingsOpen || shortcutsOpen || searchOpen || aboutOpen || workspaceRecipes.isOpen
    || usageHistoryOpen || setupWizardOpen || hostVerifyRequest !== null || resumePickerFor !== null
    || vaultPrompt !== null || confirmDialogProps.isOpen || workflowModalOpen;

  const focusedTerminalPaneId = canvasEnabled ? canvasState.focusedPaneId : layoutState.focusedPaneId;
  const terminalSearchVisiblePaneIds = useMemo(() => {
    if (canvasEnabled) return new Set(canvasState.panels.map(panel => panel.id));
    if (!layoutState.root) return new Set<string>();
    return new Set(getLeaves(layoutState.root).map(leaf => leaf.id));
  }, [canvasEnabled, canvasState.panels, layoutState.root]);
  const focusPaneForTerminalSearch = useCallback((paneId: string) => {
    if (canvasEnabled) {
      canvasDispatch({ type: 'FOCUS_VISIBLE', paneId });
    } else {
      layoutDispatch({ type: 'SET_FOCUS', paneId });
    }
  }, [canvasDispatch, canvasEnabled, layoutDispatch]);
  const {
    searchPaneId: terminalSearchPaneId,
    searchFocusRequest: terminalSearchFocusRequest,
    openSearch: handleOpenTerminalSearch,
    closeSearch: handleCloseTerminalSearch,
  } = useTerminalSearch({
    focusedPaneId: focusedTerminalPaneId,
    modalOpen,
    visiblePaneIds: terminalSearchVisiblePaneIds,
    clearFindInPane: termManager.clearFindInPane,
    focusPaneForSearch: focusPaneForTerminalSearch,
  });

  // Keyboard shortcuts
  const shortcutActions = useMemo(() => ({
    onNewSession: () => setSessionDialogOpen(true),
    onOpenSearch: () => setSearchOpen(true),
    onFindInTerminal: () => handleOpenTerminalSearch(),
    onPrevPrompt: () => (focusedTerminalPaneId ? termManager.jumpPromptInPane(focusedTerminalPaneId, 'prev') : false),
    onNextPrompt: () => (focusedTerminalPaneId ? termManager.jumpPromptInPane(focusedTerminalPaneId, 'next') : false),
    onToggleSidebar: () => setSidebarVisible(v => !v),
    onStopSession: () => { if (activeSessionId) void handleStopActive(activeSessionId); },
    onOpenSettings: () => setSettingsOpen(true),
    onShowShortcuts: () => setShortcutsOpen(true),
    onZoomIn: () => setWindowZoom(window.electronAPI.webFrame.getZoomLevel() + 0.5),
    onZoomOut: () => setWindowZoom(window.electronAPI.webFrame.getZoomLevel() - 0.5),
    onZoomReset: () => setWindowZoom(0),
    // Nth session in sidebar order, opened the same way a Ctrl+P pick is.
    onSwitchSession: (index: number) => {
      const target = visibleSessionAt(sidebarOrderInputsRef.current, index);
      if (target) handleActivateFromSearch(target.id);
    },
    ...createPaneShortcuts({
      root: layoutState.root,
      focusedPaneId: layoutState.focusedPaneId,
      maximizedPaneId: layoutState.maximizedPaneId,
      canvas: canvasEnabled ? canvasState : null,
      dispatch: layoutDispatch,
      focusPane: termManager.focusPane,
    }),
    onNextWaiting: handleJumpToNextWaiting,
    onPreviousSession: handleSwitchToPreviousSession,
  }), [activeSessionId, focusedTerminalPaneId, layoutState.root, layoutState.focusedPaneId, layoutState.maximizedPaneId, layoutDispatch, termManager, handleStopActive, handleActivateFromSearch, setWindowZoom, handleJumpToNextWaiting, handleSwitchToPreviousSession, canvasEnabled, canvasState, handleOpenTerminalSearch]);

  useKeyboardShortcuts(shortcutActions, resolvedBindings, maintenanceTarget === null && !workspaceRecipes.isOpen && !workspaceRecipes.busy && !workflowModalOpen);

  const handleKeybindingChange = useCallback((action: KeybindingAction, chord: Chord | null) => {
    setKeybindingOverrides(prev => {
      const next: KeybindingOverrides = { ...prev };
      if (chord === null) {
        next[action] = null;
      } else if (chord === DEFAULT_KEYBINDINGS[action]) {
        delete next[action];
      } else {
        next[action] = chord;
      }
      window.electronAPI.keybindings.set(next).catch(() => {});
      return next;
    });
  }, []);

  const handleResetAllKeybindings = useCallback(() => {
    setKeybindingOverrides({});
    window.electronAPI.keybindings.resetAll().catch(() => {});
  }, []);

  const activeSession = sessions.find(s => s.id === activeSessionId);

  const isAlive = activeSession
    ? activeSession.state !== 'stopped' && activeSession.state !== 'dead'
    : false;
  const paneLocations = useMemo<Map<string, PaneLocation>>(() => {
    const map = new Map<string, PaneLocation>();
    if (canvasEnabled || !enablePaneSplitting || !layoutState.root) return map;
    for (const leaf of getLeaves(layoutState.root)) {
      if (!leaf.sessionId) continue;
      const loc = getPaneLocationForSession(layoutState.root, leaf.sessionId);
      if (loc) map.set(leaf.sessionId, loc);
    }
    return map;
  }, [layoutState.root, enablePaneSplitting, canvasEnabled]);

  const hiddenPaneIds = useMemo<Set<string>>(() => {
    const set = new Set<string>();
    if (!layoutState.root || !layoutState.maximizedPaneId) return set;
    for (const leaf of getLeaves(layoutState.root)) {
      if (leaf.id !== layoutState.maximizedPaneId) set.add(leaf.id);
    }
    return set;
  }, [layoutState.root, layoutState.maximizedPaneId]);

  const handleFocusPane = useCallback((paneId: string) => {
    if (layoutState.maximizedPaneId && layoutState.maximizedPaneId !== paneId) {
      layoutDispatch({ type: 'TOGGLE_MAXIMIZE', paneId: layoutState.maximizedPaneId });
    }
    layoutDispatch({ type: 'SET_FOCUS', paneId });
  }, [layoutState.maximizedPaneId, layoutDispatch]);

  // Sidebar hover preview: read straight from the session's live terminal
  // buffer (pane-mounted or backgrounded) without creating one. Returns []
  // when the session has no terminal yet, which tells the caller not to
  // show a popover.
  const handleGetPreviewLines = useCallback((sessionId: string): string[] => {
    const term = termManager.peek(sessionId);
    return term ? readLastLines(term.buffer.active, 6) : [];
  }, [termManager]);

  // Keep the focused session visible when switching to a single pane.
  // Other sessions stay alive in the sidebar; only their layout slots are removed.
  useEffect(() => {
    if (canvasEnabled || enablePaneSplitting || !layoutState.root) return;
    const leaves = getLeaves(layoutState.root);
    const hasEmpty = leaves.some(l => !l.sessionId);
    if (leaves.length > 1 || hasEmpty) {
      const retained = leaves.find(l => l.id === layoutState.focusedPaneId && l.sessionId)
        ?? leaves.find(l => l.sessionId) ?? null;
      layoutDispatch({ type: 'SET_ROOT', root: retained });
      layoutDispatch({ type: 'SET_FOCUS', paneId: retained?.id ?? null });
    }
  }, [enablePaneSplitting, layoutState.root, layoutState.focusedPaneId, layoutDispatch, canvasEnabled]);

  /**
   * Recover a dead session in its existing pane, resuming its conversation
   * when the native id is known. Old session is cleaned up quietly.
   */
  const handleRestartInPane = useCallback(async (paneId: string, deadSessionId: string) => {
    const dead = sessions.find(s => s.id === deadSessionId);
    if (!dead) return;
    if (dead.alwaysOnId) {
      await alwaysOn.start(dead.alwaysOnId);
      return;
    }
    try {
      const createOpts = buildSessionRestartOptions(dead);
      const fresh = await window.electronAPI.session.create(createOpts);
      termManager.getOrCreate(fresh.id);
      setSessions(prev => [...prev.filter(s => s.id !== deadSessionId), fresh]);
      layoutDispatch({ type: 'REPLACE_SESSION', paneId, sessionId: fresh.id });
      layoutDispatch({ type: 'SET_FOCUS', paneId });
      termManager.remove(deadSessionId);
      try {
        await window.electronAPI.session.remove(deadSessionId);
      } catch {
        // Main may have already cleaned up the dead session; not worth surfacing.
      }
    } catch (err) {
      notifyError('Failed to restart session', err);
    }
  }, [sessions, alwaysOn.start, termManager, layoutDispatch, notifyError]);

  const handleCheckForUpdates = useCallback(async () => {
    try {
      const result = await window.electronAPI.update.check();
      if (result.error) {
        notify({ type: 'error', title: 'Update check failed', message: result.error });
        return;
      }

      if (result.updateAvailable) {
        setAvailableUpdate(result.latestVersion);
        notify({
          type: 'info',
          ...updateNotice(result),
          action: {
            label: 'View Release',
            onClick: () => window.electronAPI.update.openReleasePage(result.releaseUrl),
          },
        });
      } else {
        notify({ type: 'success', title: 'You\'re up to date', message: `Tether v${result.currentVersion} is the latest version.` });
      }
    } catch (err) {
      notifyError('Update check failed', err);
    }
  }, [notify, notifyError]);

  const handleRepairDisplay = useCallback(async () => {
    try {
      const result = await window.electronAPI.display.repair();
      if (!result.ok) notify({ type: 'warning', title: 'Display not repaired', message: DISPLAY_REPAIR_REFUSALS[result.reason] });
    } catch (err) {
      notifyError('Display repair failed', err);
    }
  }, [notify, notifyError]);

  // Listen for background update check result from main process
  useEffect(() => {
    const cleanup = window.electronAPI.update.onUpdateAvailable((result: UpdateCheckResult) => {
      setAvailableUpdate(result.latestVersion);
      notify({
        type: 'info',
        ...updateNotice(result),
        action: {
          label: 'View Release',
          onClick: () => window.electronAPI.update.openReleasePage(result.releaseUrl),
        },
      });
    });
    return cleanup;
  }, [notify]);

  // Warn the user before their Vault token expires so they can renew proactively.
  useEffect(() => {
    const cleanup = window.electronAPI.vault.onExpiryWarning(({ expiresAt }) => {
      const minutesLeft = Math.max(0, Math.round((Date.parse(expiresAt) - Date.now()) / 60_000));
      notify({
        type: 'info',
        title: 'Vault token expiring soon',
        message: `Expires in ~${minutesLeft} minutes. Click the Vault pill in the sidebar or renew now.`,
        action: {
          label: 'Renew',
          onClick: () => {
            globalThis.electronAPI.vault.login().catch(notifyVaultAuthError);
          },
        },
      });
    });
    return cleanup;
  }, [notify, notifyVaultAuthError]);

  useEffect(() => {
    const cleanup = window.electronAPI.ssh.onHostVerifyRequest((req: HostVerifyRequest) => {
      // Only show one prompt at a time. If another request arrives while one is
      // pending, auto-reject the newcomer to avoid silently dropping it.
      setHostVerifyRequest(prev => {
        if (prev) {
          window.electronAPI.ssh.respondToHostVerify(req.token, false);
          return prev;
        }
        return req;
      });
    });
    return cleanup;
  }, []);

  const menus: MenuDef[] = useMemo(() => [
    {
      label: 'File',
      items: [
        { label: 'New Session...', shortcut: formatChord(resolvedBindings['session.new']) || undefined, onClick: () => setSessionDialogOpen(true) },
        { label: 'New Environment...', onClick: () => setEnvDialogOpen(true) },
        { label: 'Workspaces...', onClick: workspaceRecipes.open, disabled: !workspaceReady || workspaceRecipes.busy || maintenanceTarget !== null },
        { label: 'CLI Tools...', onClick: () => setMaintenanceTarget({}) },
        { separator: true },
        { label: 'Settings...', shortcut: formatChord(resolvedBindings['settings.open']) || undefined, onClick: () => setSettingsOpen(true) },
        { separator: true },
        { label: 'Exit', shortcut: 'Alt+F4', onClick: () => window.close() },
      ],
    },
    {
      label: 'Session',
      items: [
        { label: 'Go to Session, Project or Command...', shortcut: formatChord(resolvedBindings['search.open']) || undefined, onClick: () => setSearchOpen(true) },
        { label: 'Find in Terminal', shortcut: formatChord(resolvedBindings['terminal.find']) || undefined, onClick: () => handleOpenTerminalSearch(), disabled: modalOpen || !focusedTerminalPaneId },
        { label: 'Previous Prompt', shortcut: formatChord(resolvedBindings['terminal.prevPrompt']) || undefined, onClick: () => { if (focusedTerminalPaneId) termManager.jumpPromptInPane(focusedTerminalPaneId, 'prev'); }, disabled: modalOpen || !focusedTerminalPaneId },
        { label: 'Next Prompt', shortcut: formatChord(resolvedBindings['terminal.nextPrompt']) || undefined, onClick: () => { if (focusedTerminalPaneId) termManager.jumpPromptInPane(focusedTerminalPaneId, 'next'); }, disabled: modalOpen || !focusedTerminalPaneId },
        { label: 'Jump to Next Waiting', shortcut: formatChord(resolvedBindings['session.nextWaiting']) || undefined, onClick: handleJumpToNextWaiting, disabled: attention.length === 0 },
        { label: 'Switch to Previous Session', shortcut: formatChord(resolvedBindings['session.lastFocused']) || undefined, onClick: handleSwitchToPreviousSession, disabled: !previousSessionId },
        { separator: true },
        { label: activeSession?.parked ? 'Unpark Session' : 'Park Session', onClick: () => { if (activeSession) void handleToggleParked(activeSession.id, !activeSession.parked); }, disabled: !activeSession },
        { label: 'Stop Session', shortcut: formatChord(resolvedBindings['session.stop']) || undefined, onClick: () => { if (activeSessionId) void handleStopActive(activeSessionId); }, disabled: !isAlive },
        { label: 'Duplicate Session', onClick: () => { if (activeSessionId) handleDuplicate(activeSessionId); }, disabled: !activeSession || !!activeSession.alwaysOnId },
        { label: 'Git Changes', onClick: () => { if (activeSessionId) workflows.toggleChanges(activeSessionId); }, disabled: !activeSession },
        { label: 'Pop a Shell Here', onClick: () => { if (activeSessionId) workflows.toggleShell(activeSessionId); }, disabled: !isAlive },
        { label: 'Hand Off to Another CLI...', onClick: () => { if (activeSessionId) workflows.openHandoff(activeSessionId); }, disabled: !activeSession || !!activeSession.alwaysOnId },
        { label: 'Send Once to Selected Sessions...', onClick: workflows.openSendOnce, disabled: sessions.length === 0 },
        { label: 'Check / Update CLI...', onClick: () => { if (activeSessionId) setMaintenanceTarget({ sessionId: activeSessionId }); }, disabled: !activeSession || !CLI_TOOL_REGISTRY[activeSession.cliTool ?? 'claude'].maintenance },
        { separator: true },
        { label: 'Next Pane', shortcut: formatChord(resolvedBindings['session.next']) || undefined, onClick: shortcutActions.onNextSession, disabled: !layoutState.root || getLeaves(layoutState.root).length < 2 },
        { label: 'Previous Pane', shortcut: formatChord(resolvedBindings['session.prev']) || undefined, onClick: shortcutActions.onPrevSession, disabled: !layoutState.root || getLeaves(layoutState.root).length < 2 },
        { label: 'Clear Broadcast Input Targets', onClick: handleClearBroadcastTargets, disabled: broadcastPaneIds.size === 0 },
        { separator: true },
        { label: 'Remove Session', onClick: () => { if (activeSessionId) handleRemove(activeSessionId); }, disabled: !activeSession, danger: true },
      ],
    },
    {
      label: 'View',
      items: [
        { label: 'Canvas Mode', checked: canvasEnabled, disabled: !workspaceReady, onClick: () => handleCanvasMode(!canvasEnabled) },
        { label: 'Compact Single-Pane Bar', checked: compactSinglePane, onClick: handleToggleCompactSinglePane },
        { label: 'Toggle Sidebar', shortcut: formatChord(resolvedBindings['sidebar.toggle']) || undefined, onClick: () => setSidebarVisible(v => !v) },
        { label: 'GIF Panel', checked: gifPanel.settings?.enabled ?? false, disabled: !gifPanel.settings, onClick: () => { void gifPanel.toggle(); setSidebarVisible(true); } },
        { label: 'Pip Sidebar Pet', checked: pip.settings?.enabled ?? false, disabled: !pip.settings || pip.busy, onClick: () => { void pip.toggle(); setSidebarVisible(true); } },
        { separator: true },
        { label: 'Repair Display', shortcut: formatChord(REPAIR_DISPLAY_CHORD), onClick: () => { void handleRepairDisplay(); } },
        { separator: true },
        ...themeList.map(t => ({
          label: t.label,
          checked: themeName === t.name,
          onClick: () => setTheme(t.name),
        })),
      ],
    },
    {
      label: 'Help',
      items: [
        { label: 'Keyboard Shortcuts', shortcut: formatChord(resolvedBindings['shortcuts.show']) || undefined, onClick: () => setShortcutsOpen(true) },
        { separator: true },
        { label: 'Documentation', onClick: () => window.electronAPI.docs.open() },
        { separator: true },
        { label: 'Setup Wizard...', onClick: () => setSetupWizardOpen(true) },
        { separator: true },
        { label: 'Check for Updates...', onClick: handleCheckForUpdates },
        { separator: true },
        { label: 'About Tether', onClick: () => setAboutOpen(true) },
      ],
    },
  ], [activeSessionId, activeSession, focusedTerminalPaneId, isAlive, layoutState.root, layoutState.focusedPaneId, themeName, themeList, setTheme, handleToggleParked, handleStopActive, handleRemove, handleDuplicate, shortcutActions, handleCheckForUpdates, resolvedBindings, handleClearBroadcastTargets, broadcastPaneIds.size, handleJumpToNextWaiting, handleSwitchToPreviousSession, previousSessionId, attention.length, canvasEnabled, compactSinglePane, handleToggleCompactSinglePane, handleCanvasMode, workspaceReady, gifPanel.settings, gifPanel.toggle, pip.settings, pip.busy, pip.toggle, handleOpenTerminalSearch, modalOpen, workspaceRecipes.open, workspaceRecipes.busy, maintenanceTarget, handleRepairDisplay, sessions.length, workflows.toggleChanges, workflows.toggleShell, workflows.openHandoff, workflows.openSendOnce, termManager]);

  const launcherItems = useMemo(() => {
    if (!searchOpen) return [];
    const { homeDir } = globalThis.electronAPI;
    const resume = () => {
      if (activeSession && canResumePrevious(activeSession)) handleOpenResumePicker(activeSession.id);
      else handleWelcomeResume();
    };
    const panes = (name: string, limit: number | 'canvas') => ({ name: `Panes: ${name}`, run: () => handlePaneLimitChange(limit) });
    return [
      ...sessionItems(sessions, environments, homeDir, handleActivateFromSearch),
      ...projectItems(projectLaunches, recentProjects, environments, homeDir, {
        start: launch => { void handleStartProject(launch); }, openDialog: openNewSessionIn,
      }),
      ...commandItems(menus, [
        { name: 'Search conversation history', keywords: 'transcript past chat grep find ?', featured: true, narrowTo: '? ' },
        { name: 'Resume a previous conversation', keywords: 'history transcript chat', featured: true, run: resume },
        { name: 'Show usage history', keywords: 'cost spend tokens price', featured: true, run: () => setUsageHistoryOpen(true) },
        { name: 'Change the number of panes', keywords: 'split layout canvas', featured: true, narrowTo: 'Panes: ' },
        { name: 'Change theme', keywords: 'color dark light', featured: true, narrowTo: 'Theme: ' },
        panes('single', 1), panes('up to 2', 2), panes('up to 4', 4), panes('canvas', 'canvas'),
      ], new Set(themeList.map(theme => theme.label))),
    ];
  }, [searchOpen, sessions, environments, handleActivateFromSearch, projectLaunches, recentProjects, handleStartProject, openNewSessionIn,
    menus, activeSession, canResumePrevious, handleOpenResumePicker, handleWelcomeResume, handlePaneLimitChange, themeList]);

  return (
    <div className="app-layout" data-density={uiDensity}>
      <MenuBar menus={menus} onSearch={() => setSearchOpen(true)} searchShortcut={formatChord(resolvedBindings['search.open'])}
        paneLimit={canvasEnabled ? 'canvas' : effectiveMaxPanes} layoutReady={workspaceReady}
        onPaneLimitChange={handlePaneLimitChange} />
      <div className="app-body">
      <aside
        className="sidebar"
        style={{
          width: sidebarVisible ? sidebarWidth : 0,
          minWidth: sidebarVisible ? SIDEBAR_MIN_WIDTH : 0,
          maxWidth: SIDEBAR_MAX_WIDTH,
          overflow: sidebarVisible ? undefined : 'hidden',
          borderRight: sidebarVisible ? undefined : 'none',
        }}
      >
        <div className="sidebar-header">
          <button className="new-session-btn" onClick={() => setSessionDialogOpen(true)}>
            <Icon name="plus" /> New session
          </button>
        </div>
        <div className="sidebar-section-heading">
          <span>Environments</span>
          <button className="icon-button" aria-label="Add environment" title="Add environment" onClick={() => setEnvDialogOpen(true)}><Icon name="plus" /></button>
        </div>
        <div className="sidebar-content">
          {environments.map((env, envIndex) => {
            const envSessions = sessionsForEnvironment(env, sidebarSessions);
            const envPrefs = repoGroupPrefs.filter(p => p.environmentId === env.id);
            const groupEntries = groupSessions(envSessions, envPrefs);
            const isHome = (dir: string) => isHomeGroup(dir, envPrefs, { type: env.type, homeDir });
            const isCollapsed = collapsedGroups.has(env.id);
            const alwaysOnRows = sessionsForEnvironment(env, alwaysOn.rows);
            const runningCount = envSessions.filter(isSessionActive).length + alwaysOnRows.filter(row => row.status === 'running').length;

            return (
              <div key={env.id} className="env-group">
                <EnvironmentGroupHeader
                  environment={env}
                  collapsed={isCollapsed}
                  runningCount={runningCount}
                  menuOpen={envMenuOpenId === env.id}
                  menuRef={envMenuRef}
                  position={envIndex}
                  canMoveUp={envIndex > 0}
                  canMoveDown={envIndex < environments.length - 1}
                  onToggleCollapsed={() => toggleGroup(env.id)}
                  onToggleMenu={() => setEnvMenuOpenId(prev => prev === env.id ? null : env.id)}
                  onCloseMenu={() => setEnvMenuOpenId(null)}
                  onEdit={() => { setEditingEnv(env); setEnvDialogOpen(true); }}
                  onCliTools={() => setMaintenanceTarget({ environmentId: env.id })}
                  onTestHealth={() => setHealthEnv(env)}
                  onDelete={() => handleDeleteEnvironment(env)}
                  onMove={direction => handleMoveEnvironment(env.id, direction)}
                  onDropEnvironment={handleDropEnvironment}
                  homeFolderActions={homeFolderActions(env.id, groupEntries.filter(([dir]) => isHome(dir)))}
                />
                {!isCollapsed && (
                  <AlwaysOnSection
                    environment={env}
                    rows={alwaysOnRows}
                    sessions={sessions}
                    activeSessionId={activeSessionId}
                    paneLocations={paneLocations}
                    hiddenPaneIds={hiddenPaneIds}
                    onSelectSession={handleSelectSession}
                    onStart={id => { void alwaysOn.start(id, true); }}
                    onStop={row => { void alwaysOn.stop(row.id); }}
                    onRename={alwaysOn.rename}
                    onRemove={alwaysOn.remove}
                    onCopyHandoff={alwaysOn.copyHandoff}
                    onToggleNotificationsMuted={handleToggleNotificationsMuted}
                    onDragStart={handleDragStart}
                    onDragEnd={handleDragEnd}
                    onFocusPane={handleFocusPane}
                    getPreviewLines={handleGetPreviewLines}
                  />
                )}
                {!isCollapsed && groupEntries.length > 0 && (
                  (() => {
                    const sortedEntries = sortRepoGroups(groupEntries, env);
                    return sortedEntries.map(([dir, dirSessions], idx) => (
                      <RepoGroup
                        key={repoGroupKey(env.id, dir)}
                        staggerIndex={idx}
                        repoPath={dir}
                        environmentId={env.id}
                        environmentType={env.type}
                        sessions={sortSessionsInGroup(env.id, dir, dirSessions)}
                        collapsed={collapsedRepoGroupKeys.has(repoGroupKey(env.id, dir))}
                        onToggleCollapsed={() => toggleRepoGroup(env.id, dir)}
                        activeSessionId={activeSessionId}
                        seenSessionIds={seenSessionIds}
                        showHeading={!isHome(dir)}
                        pinned={repoGroupPrefs.find(p => p.environmentId === env.id && p.workingDir === dir)?.pinned ?? false}
                        displayName={repoGroupPrefs.find(p => p.environmentId === env.id && p.workingDir === dir)?.displayName}
                        onRenameGroup={handleRenameGroup}
                        onTogglePin={handleTogglePin}
                        onDropRepoGroup={handleDropRepoGroup}
                        onSelectSession={handleSelectSession}
                        onStop={handleStop}
                        onRename={handleRename}
                        onRemove={handleRemove}
                        onDuplicate={handleDuplicate}
                        onOpenChanges={workflows.openChanges}
                        onToggleShell={sessionId => { handleSelectSession(sessionId); workflows.toggleShell(sessionId); }}
                        onHandoff={workflows.openHandoff}
                        onResumePrevious={handleOpenResumePicker}
                        onCliMaintenance={sessionId => setMaintenanceTarget({ sessionId })}
                        canResumePrevious={canResumePrevious}
                        showResumeBadge={showResumeBadge}
                        onToggleNotificationsMuted={handleToggleNotificationsMuted}
                        onToggleParked={handleToggleParked}
                        onMoveToGroup={(environmentId, sessionId) => sessionGroups.openMove({ environmentId, sessionId })}
                        onDropSession={(sessionId, groupKey) => { void sessionGroups.moveSession(sessionId, namedGroupId(groupKey) ?? null); }}
                        onNewSessionInGroup={handleNewSessionInGroup}
                        onRemoveGroup={sessionGroups.removeGroup}
                        onDragStart={handleDragStart}
                        onDragEnd={handleDragEnd}
                        onReorderSession={handleReorderSession}
                        onStopAllInGroup={handleStopAllInGroup}
                        onRestartAllInGroup={handleRestartAllInGroup}
                        onClearAllInGroup={handleClearAllInGroup}
                        paneLocations={paneLocations}
                        hiddenPaneIds={hiddenPaneIds}
                        onFocusPane={handleFocusPane}
                        getPreviewLines={handleGetPreviewLines}
                        childAgents={childAgents.lists}
                        expandedChildAgents={childAgents.expandedIds}
                        onToggleChildAgents={childAgents.toggleExpanded}
                        onOpenChildAgent={handleOpenChildAgent}
                        viewedChildAgent={viewedChildAgentRow}
                      />
                    ));
                  })()
                )}
                {!isCollapsed && groupEntries.length === 0 && alwaysOnRows.length === 0 && (
                  <div className="session-item" style={{ opacity: 0.5 }}>
                    <span className="status-dot status-dot--idle" />
                    <div className="session-info">
                      <span className="session-path">No sessions</span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {sidebarVisible && gifPanel.settings?.enabled && <GifPanel settings={gifPanel.settings} onSettingsChange={gifPanel.setSettings} />}
        {sidebarVisible && pip.settings?.enabled && <PipPanel settings={pip.settings} sessions={sessions} childCounts={runningChildCounts} updateVersion={availableUpdate}
          activeSessionId={activeSessionId} busy={pip.busy} onSettingsChange={pip.update}
          onOpenSettings={() => { setSettingsInitialSection('pip'); setSettingsOpen(true); }} onActivateSession={handleActivateFromSearch} />}
        <QuotaFooter expanded={usageExpanded} onToggleExpanded={toggleUsageExpanded}
          onQuotaLow={notifyCodexQuotaLow} confirm={confirmDialog} onCodexReset={notifyCodexReset} />
        <GlobalUsageFooter
          expanded={usageExpanded}
          environments={environments}
          onOpenHistory={() => setUsageHistoryOpen(true)}
          onBudgetCrossed={notifyBudgetCrossed}
        />
        <VaultStatusPill onAuthError={notifyVaultAuthError} />
        <SidebarUtilities
          queue={attention}
          nextWaitingShortcut={formatChord(resolvedBindings['session.nextWaiting'])}
          onOpenSettings={() => setSettingsOpen(true)}
          onActivateSession={handleActivateFromSearch}
          onMarkFinishedSeen={handleMarkFinishedSeen}
        />
      </aside>
      {sidebarVisible && <SidebarResizeHandle width={sidebarWidth} onResize={setSidebarWidth} onResizeEnd={handleSidebarResizeEnd} />}
      <main
        className={`terminal-panel ${isDragging && !layoutState.root ? 'terminal-panel--drop-active' : ''}`}
        onDragOver={handleMainDragOver}
        onDrop={handleMainDrop}
        style={{ position: 'relative' }}
      >
        {canvasEnabled ? (
          <CanvasLayout state={canvasState} dispatch={canvasDispatch} termManager={termManager}
            sessions={sessions} environments={environments} defaultFontSize={defaultTerminalFontSize}
            onFontSizeDelta={handleSessionFontSizeChange} onRestartInPane={handleRestartInPane}
            onAttachFiles={attachments.attach}
            onChooseSession={() => sessions.length ? setSearchOpen(true) : setSessionDialogOpen(true)}
            onDropComplete={() => setIsDragging(false)}
            searchPaneId={terminalSearchPaneId}
            searchFocusRequest={terminalSearchFocusRequest}
            onOpenTerminalSearch={handleOpenTerminalSearch}
            onCloseTerminalSearch={handleCloseTerminalSearch}
            paneWorkflows={paneWorkflows} />
        ) : layoutState.root ? (
          <SplitLayout
            node={layoutState.maximizedPaneId
              ? findLeaf(layoutState.root, layoutState.maximizedPaneId) || layoutState.root
              : layoutState.root}
            layoutDispatch={layoutDispatch}
            termManager={termManager}
            sessions={sessions}
            environments={environments}
            onChooseSession={paneId => {
              layoutDispatch({ type: 'SET_FOCUS', paneId });
              setSearchOpen(true);
            }}
            isDragging={isDragging}
            draggingPaneId={draggingPaneId}
            onDragStateChange={handlePaneDragStateChange}
            focusedPaneId={layoutState.focusedPaneId}
            maximizedPaneId={layoutState.maximizedPaneId}
            enablePaneSplitting={enablePaneSplitting}
            currentLeafCount={currentLeafCount}
            maxPanes={effectiveMaxPanes}
            defaultFontSize={defaultTerminalFontSize}
            onFontSizeDelta={handleSessionFontSizeChange}
            broadcastPaneIds={broadcastPaneIds}
            broadcastActive={broadcastActive}
            broadcastTargetCount={broadcastSessionIds.length}
            onToggleBroadcastTarget={handleToggleBroadcastTarget}
            searchPaneId={terminalSearchPaneId}
            searchFocusRequest={terminalSearchFocusRequest}
            onOpenTerminalSearch={handleOpenTerminalSearch}
            onCloseTerminalSearch={handleCloseTerminalSearch}
            onRestartInPane={handleRestartInPane}
            onAttachFiles={attachments.attach}
            paneWorkflows={paneWorkflows}
          />
        ) : (
          <div className="terminal-container">
            <WelcomePane
              environments={environments}
              enableResumePicker={enableResumePicker}
              recentProjects={recentProjects}
              onDismissProject={handleDismissProject}
              onOpenProject={project => openNewSessionIn(project.environmentId, project.workingDir)}
              onNewLocalSession={handleWelcomeNewLocal}
              onConnectSsh={handleWelcomeConnectSsh}
              onOpenCoder={handleWelcomeOpenCoder}
              onResume={handleWelcomeResume}
            />
          </div>
        )}
      </main>
      <SessionRightDrawer
        width={childAgentViewer.width}
        activeTab={workflows.rightDrawerTab}
        onSelectTab={workflows.setRightDrawerTab}
        onResize={childAgentViewer.setWidth}
        onResizeEnd={childAgentViewer.saveWidth}
        changesSession={(() => {
          const s = workflows.changesSessionId ? sessions.find(item => item.id === workflows.changesSessionId) : undefined;
          return s ? { id: s.id, label: s.label } : null;
        })()}
        onCloseChanges={workflows.closeChanges}
        viewedChildAgent={viewedChildAgent ? {
          sessionId: viewedChildAgent.sessionId,
          sessionLabel: sessions.find(s => s.id === viewedChildAgent.sessionId)?.label,
          agent: viewedChildAgent.agent,
          focusOnOpen: viewedChildAgent.focusOnOpen,
        } : null}
        onCloseSubagent={childAgentViewer.close}
      />
      </div>

      {workspaceRecipes.isOpen && <WorkspaceRecipesDialog
        sessions={workspaceSessions} environments={environments} launching={workspaceRecipes.busy}
        blocked={vaultPrompt !== null || hostVerifyRequest !== null}
        onClose={workspaceRecipes.close} onCapture={workspaceRecipes.capture}
        onLaunch={workspaceRecipes.launch} onFinish={workspaceRecipes.finish}
        onCancelLaunch={workspaceRecipes.cancel}
      />}
      <NewSessionDialog
        isOpen={sessionDialogOpen}
        environments={environments}
        profiles={profiles}
        initialEnvId={welcomeInitialEnvId}
        initialDirectory={welcomeInitialDirectory}
        onClose={() => { setSessionDialogOpen(false); setWelcomeInitialEnvId(undefined); setWelcomeInitialDirectory(undefined); setNewSessionGroup(null); }}
        groupName={newSessionGroup?.name}
        onCreate={handleCreateFromDialog}
        onCreateAlwaysOn={alwaysOn.create}
        alwaysOnNames={alwaysOn.rows.map(row => row.name)}
        launches={projectLaunches}
        recentFolders={recentProjects}
        onStartAgain={handleStartAgain}
      />
      {moveTarget && movingSession && <MoveToGroupDialog
        session={movingSession}
        groups={namedGroupsFor(moveTarget.environmentId, repoGroupPrefs)}
        onMove={groupId => sessionGroups.moveSession(movingSession.id, groupId)}
        onCreate={name => sessionGroups.moveToNewGroup(moveTarget.environmentId, movingSession.id, name)}
        onClose={sessionGroups.closeMove}
      />}
      <NewEnvironmentDialog
        isOpen={envDialogOpen}
        onClose={() => { setEnvDialogOpen(false); setEditingEnv(null); setWelcomeInitialEnvType(undefined); }}
        onCreate={handleCreateEnvironment}
        editing={editingEnv}
        onUpdate={handleUpdateEnvironment}
        initialType={welcomeInitialEnvType}
      />
      <SettingsDialog
        onOpenCliMaintenance={() => { setSettingsOpen(false); setMaintenanceTarget({}); }}
        initialSection={settingsInitialSection}
        pip={pip}
        isOpen={settingsOpen}
        onClose={() => {
          setSettingsOpen(false);
          setSettingsInitialSection(undefined);
          window.electronAPI.profile.list().then(setProfiles).catch(() => {});
        }}
        currentTheme={themeName}
        onThemeChange={previewTheme}
        availableThemes={themeList}
        localThemeCatalog={localThemeCatalog}
        onReloadThemes={reloadThemes}
        onResetSessionFontSizes={handleResetSessionFontSizes}
        keybindings={resolvedBindings}
        onKeybindingChange={handleKeybindingChange}
        onKeybindingsResetAll={handleResetAllKeybindings}
      />
      <KeyboardShortcutsDialog
        isOpen={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
        bindings={resolvedBindings}
        onChange={handleKeybindingChange}
        onResetAll={handleResetAllKeybindings}
      />
      {maintenanceTarget && <CliMaintenanceDialog
        environments={environments} sessions={sessions} theme={xtermTheme}
        initialEnvironmentId={maintenanceTarget.environmentId}
        initialSessionId={maintenanceTarget.sessionId}
        onClose={() => setMaintenanceTarget(null)}
      />}
      {healthEnv && <EnvironmentHealthDialog
        environment={healthEnv}
        onClose={() => setHealthEnv(null)}
      />}
      <Launcher
        isOpen={searchOpen}
        items={launcherItems}
        onClose={closeLauncher}
        onResumeTranscript={workflows.handleResumeTranscript}
        onPreviewTranscript={workflows.handlePreviewTranscript}
      />
      {(() => {
        const handoffSession = workflows.handoffSessionId
          ? sessions.find(item => item.id === workflows.handoffSessionId)
          : undefined;
        return handoffSession ? (
          <HandoffDialog
            sessionId={handoffSession.id}
            sessionLabel={handoffSession.label}
            sourceCli={handoffSession.cliTool ?? 'claude'}
            onLaunch={workflows.handleLaunchHandoff}
            onClose={workflows.closeHandoff}
          />
        ) : null;
      })()}
      {workflows.sendOnceOpen && (
        <SendOnceDialog
          sessions={sessions}
          environments={environments}
          onClose={workflows.closeSendOnce}
          onSent={(count) => notifyWorkflowInfo('Sent once', `Delivered prompt to ${count} ${count === 1 ? 'session' : 'sessions'}.`)}
        />
      )}
      <TranscriptPreviewDialog
        preview={workflows.transcriptPreview}
        loading={workflows.transcriptPreviewLoading}
        error={workflows.transcriptPreviewError}
        onResume={(preview) => {
          workflows.closeTranscriptPreview();
          workflows.handleResumeTranscript(preview);
        }}
        onClose={workflows.closeTranscriptPreview}
      />
      <UsageHistoryDialog
        isOpen={usageHistoryOpen}
        onClose={() => setUsageHistoryOpen(false)}
      />
      <AboutDialog
        isOpen={aboutOpen}
        onClose={() => setAboutOpen(false)}
      />
      <HostKeyVerifyDialog
        request={hostVerifyRequest}
        onTrust={() => {
          if (hostVerifyRequest) {
            window.electronAPI.ssh.respondToHostVerify(hostVerifyRequest.token, true);
          }
          setHostVerifyRequest(null);
        }}
        onReject={() => {
          if (hostVerifyRequest) {
            window.electronAPI.ssh.respondToHostVerify(hostVerifyRequest.token, false);
          }
          setHostVerifyRequest(null);
        }}
      />
      <SetupWizard
        isOpen={setupWizardOpen}
        onClose={handleSetupWizardClose}
        onComplete={handleSetupWizardComplete}
        onEnvironmentCreated={env => {
          setEnvironments(prev => prev.some(existing => existing.id === env.id) ? prev : [...prev, env]);
        }}
        onThemeChange={setTheme}
      />
      {resumePickerFor && (
        <ResumeChatDialog
          isOpen={true}
          workingDir={resumePickerFor.workingDir}
          cliTool={resumePickerFor.cliTool || 'claude'}
          currentTranscriptId={resumePickerFor.currentTranscriptId}
          onClose={() => setResumePickerFor(null)}
          onPick={handlePickResume}
        />
      )}
      <VaultLoginPromptDialog
        isOpen={!!vaultPrompt}
        reason={vaultPrompt?.reason}
        onLoginSuccess={() => vaultPrompt?.onDone(true)}
        onCancel={() => vaultPrompt?.onDone(false)}
      />
      <Notifications notifications={notifications} onDismiss={dismiss}>
        <TransferCards transfers={attachments.transfers} onConfirm={attachments.confirm} onCancel={attachments.cancel} />
      </Notifications>
      <ConfirmDialog {...confirmDialogProps} />
    </div>
  );
}

function withHiddenXtermCursor(theme: ITheme): ITheme {
  const background = theme.background ?? '#000000';
  return {
    ...theme,
    cursor: background,
    cursorAccent: theme.foreground ?? background,
  };
}

/**
 * Pane limit from the two saved keys. `enablePaneSplitting` predates the Layout control and is still
 * written alongside `maxPanes`, so an older build reads the same layout.
 */
function savedPaneLimit(splitting: string | null | undefined, maxPanes: string | null | undefined): number {
  if (splitting !== 'true') return 1;
  const parsed = Number(maxPanes);
  return clampMaxPanes(Number.isFinite(parsed) ? parsed : 4);
}
