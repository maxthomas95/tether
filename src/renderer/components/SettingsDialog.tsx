import { useState, useEffect, useCallback, useId, useRef } from 'react';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { EnvVarEditor } from './EnvVarEditor';
import { MigrateToVaultDialog } from './MigrateToVaultDialog';
import { VaultPickerDialog } from './VaultPickerDialog';
import { themeList } from '../styles/themes';
import type { LocalThemeCatalog, TetherTheme } from '../../shared/theme-types';
import { LocalThemeControls } from './LocalThemeControls';
import { TerminalAppearancePreview } from './TerminalAppearancePreview';
import { suggestVaultPath, VAULT_REF_PREFIX } from '../utils/vault-path';

const isVaultRef = (v: string): boolean => v.startsWith(VAULT_REF_PREFIX);
import type { GitProviderInfo, GitProviderType, LaunchProfileInfo, VaultConfig, VaultStatus, CliToolId, KnownHostInfo, UsageExportFormat, NotificationPrefs, SessionInfo } from '../../shared/types';
import { DEFAULT_NOTIFICATION_PREFS } from '../../shared/types';
import { CLI_TOOL_REGISTRY, readCliLaunchOption } from '../../shared/cli-tools';
import { parseUpdateChannel, type UpdateChannel } from '../../shared/update-channel';
import { KeybindingsEditor } from './KeybindingsEditor';
import { PipSettingsSection, type PipSettingsControl } from './PipSettingsSection';
import { HelpAnchor } from './HelpAnchor';
import { Icon } from './Icon';
import { CodexLaunchControls, CodexSettingsSection } from './CodexSettingsSection';
import { CliLaunchControls } from './CliLaunchControls';
import type { KeybindingAction, Chord } from '../../shared/keybindings';
import type { TerminalCursorStyle } from '../hooks/useTerminalManager';
import { VaultLoginControls } from './VaultLoginControls';
import { FLAG_TOOLS, buildLaunchProfileOptions } from '../utils/launch-profile-options';
import { playNotificationChime } from '../utils/notification-chime';

const CLI_TOOL_IDS = Object.keys(CLI_TOOL_REGISTRY) as CliToolId[];
const DEFAULT_PROVIDER_URLS: Partial<Record<GitProviderType, string>> = {
  github: 'https://api.github.com',
  ado: 'https://dev.azure.com',
};

function isCliToolId(value: string | null): value is CliToolId {
  return !!value && Object.prototype.hasOwnProperty.call(CLI_TOOL_REGISTRY, value);
}

function defaultProviderUrl(type: GitProviderType): string {
  return DEFAULT_PROVIDER_URLS[type] || '';
}

function formatKnownHostFingerprint(hash: string): string {
  if (/^[a-f0-9]{64}$/i.test(hash)) return `legacy-sha256-hex:${hash.toLowerCase()}`;
  return hash.startsWith('SHA256:') ? hash : `SHA256:${hash}`;
}

/**
 * Preset terminal font stacks. Empty value means "use the Tether default"
 * (Cascadia Code, defined in tokens.css). The dropdown stores the full CSS
 * font-family string so the value can flow straight to `--font-mono-terminal`
 * without translation.
 */
const TERMINAL_FONT_PRESETS: ReadonlyArray<{ label: string; value: string }> = [
  { label: 'Default (Cascadia Code)', value: '' },
  {
    label: 'JetBrains Mono',
    value: "'JetBrains Mono Variable', 'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
  },
  {
    label: 'Iosevka Fixed',
    value: "'Iosevka Fixed', 'JetBrains Mono Variable', Consolas, monospace",
  },
  {
    label: 'IBM Plex Mono',
    value: "'IBM Plex Mono', 'JetBrains Mono Variable', Consolas, monospace",
  },
  {
    label: 'Fira Code',
    value: "'Fira Code', 'Cascadia Code', Consolas, monospace",
  },
  {
    label: 'Cascadia Code',
    value: "'Cascadia Code', Consolas, monospace",
  },
  {
    label: 'Consolas',
    value: "Consolas, 'Courier New', monospace",
  },
];

/**
 * Preset UI font stacks. Default = IBM Plex Sans (Tether's locked identity
 * face). Empty value resets to the tokens.css default. Atkinson Hyperlegible
 * and Inter are bundled via fontsource so they work without OS-side install.
 */
const UI_FONT_PRESETS: ReadonlyArray<{ label: string; value: string }> = [
  { label: 'Default (IBM Plex Sans)', value: '' },
  {
    label: 'Inter',
    value: "'Inter', 'IBM Plex Sans', -apple-system, 'Segoe UI', sans-serif",
  },
  {
    label: 'Atkinson Hyperlegible (high readability)',
    value: "'Atkinson Hyperlegible', 'IBM Plex Sans', -apple-system, 'Segoe UI', sans-serif",
  },
  {
    label: 'System default',
    value: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  },
];

type SettingsSection = 'appearance' | 'general' | 'terminal' | 'sessions' | 'cli-tools' | 'notifications' | 'shortcuts' | 'integrations' | 'usage' | 'pip';

const SECTIONS: ReadonlyArray<{ id: SettingsSection; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'terminal', label: 'Terminal' },
  { id: 'sessions', label: 'Sessions' },
  { id: 'cli-tools', label: 'CLI tools' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'shortcuts', label: 'Shortcuts' },
  { id: 'integrations', label: 'Integrations' },
  { id: 'usage', label: 'Usage' },
  { id: 'pip', label: 'Pip' },
];

/** Per-section docs deep-link target, used by the (?) help icon. */
const SECTION_HELP: Record<SettingsSection, { title: string; anchor: string }> = {
  appearance:    { title: 'Appearance', anchor: 'appearance' },
  general:       { title: 'General',       anchor: 'general' },
  terminal:      { title: 'Terminal',      anchor: 'terminal' },
  sessions:      { title: 'Sessions',      anchor: 'sessions' },
  'cli-tools':   { title: 'CLI tools',     anchor: 'cli-tools' },
  notifications: { title: 'Notifications', anchor: 'notifications' },
  shortcuts:     { title: 'Shortcuts',     anchor: 'shortcuts' },
  integrations:  { title: 'Integrations',  anchor: 'integrations' },
  usage:         { title: 'Usage',         anchor: 'usage' },
  pip:           { title: 'Pip',           anchor: 'pip-sidebar-pet' },
};

function SectionHeader({ section }: Readonly<{ section: SettingsSection }>) {
  const meta = SECTION_HELP[section];
  return (
    <div className="settings-section-header">
      <span className="settings-section-header-title">{meta.title}</span>
      <HelpAnchor page="settings" anchor={meta.anchor} label={meta.title} />
    </div>
  );
}

interface SettingsDialogProps {
  initialSection?: SettingsSection;
  isOpen: boolean;
  onClose: () => void;
  currentTheme: string;
  onThemeChange: (name: string) => void;
  availableThemes?: TetherTheme[];
  localThemeCatalog?: LocalThemeCatalog;
  onReloadThemes?: () => Promise<void>;
  onResetSessionFontSizes: () => void;
  keybindings: Record<KeybindingAction, Chord | null>;
  onKeybindingChange: (action: KeybindingAction, chord: Chord | null) => void;
  onKeybindingsResetAll: () => void;
  onOpenCliMaintenance?: () => void;
  /** Pip's live preferences. They save as they change, not with the dialog's Save button. */
  pip?: PipSettingsControl;
}

export function SettingsDialog({ isOpen, initialSection, onClose, currentTheme, onThemeChange, availableThemes = themeList, localThemeCatalog, onReloadThemes, onResetSessionFontSizes, keybindings, onKeybindingChange, onKeybindingsResetAll, onOpenCliMaintenance, pip }: Readonly<SettingsDialogProps>) {
  const settingsId = useId();
  const [envVars, setEnvVars] = useState<Record<string, string>>({});
  const [cliFlagsPerTool, setCliFlagsPerTool] = useState<Partial<Record<CliToolId, string[]>>>({});
  const [flagTool, setFlagTool] = useState<CliToolId>('claude');
  const [customFlag, setCustomFlag] = useState('');
  const [defaultCliTool, setDefaultCliTool] = useState<CliToolId>('claude');
  const [defaultCustomCliBinary, setDefaultCustomCliBinary] = useState('');
  const [restoreOnLaunch, setRestoreOnLaunch] = useState(true);
  const [resumePreviousChats, setResumePreviousChats] = useState(true);
  const [showResumeBadge, setShowResumeBadge] = useState(false);
  const [showSubagents, setShowSubagents] = useState(true);
  const [enableResumePicker, setEnableResumePicker] = useState(true);
  const [cliHooksEnabled, setCliHooksEnabled] = useState(false);
  const [codexLifecycleHooksEnabled, setCodexLifecycleHooksEnabled] = useState(false);
  const [updateCheckEnabled, setUpdateCheckEnabled] = useState(true);
  const [confirmQuitWithActiveSessions, setConfirmQuitWithActiveSessions] = useState(true);
  const [updateChannel, setUpdateChannel] = useState<UpdateChannel>('stable');
  const [quotaEnabled, setQuotaEnabled] = useState(true);
  const [codexQuotaWarningPercent, setCodexQuotaWarningPercent] = useState(0);
  const [usageStripEnabled, setUsageStripEnabled] = useState(true);
  const [globalUsageEnabled, setGlobalUsageEnabled] = useState(true);
  const [cliToolBreakdownEnabled, setCliToolBreakdownEnabled] = useState(false);
  const [dailyBudgetUsd, setDailyBudgetUsd] = useState('');
  const [weeklyBudgetUsd, setWeeklyBudgetUsd] = useState('');
  const [exportBusy, setExportBusy] = useState<UsageExportFormat | null>(null);
  const [exportStatus, setExportStatus] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);
  const [hideTerminalCursor, setHideTerminalCursor] = useState(true);
  const [terminalCursorStyle, setTerminalCursorStyle] = useState<TerminalCursorStyle>('block');
  const [terminalCursorBlink, setTerminalCursorBlink] = useState(true);
  const [terminalFontSize, setTerminalFontSize] = useState(14);
  const [terminalScrollback, setTerminalScrollback] = useState(10000);
  const [terminalWebgl, setTerminalWebgl] = useState(false);
  const [terminalFontFamily, setTerminalFontFamily] = useState<string>('');
  const [uiFontFamily, setUiFontFamily] = useState<string>('');
  const [uiDensity, setUiDensity] = useState('comfortable');
  const [compactSinglePane, setCompactSinglePane] = useState(false);
  const openingTheme = useRef<string | null>(null);
  const [sectionQuery, setSectionQuery] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [activeSection, setActiveSection] = useState<SettingsSection>('general');

  useEffect(() => {
    if (isOpen && initialSection) { setActiveSection(initialSection); setSectionQuery(''); }
  }, [isOpen, initialSection]);

  // Profile state
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [profiles, setProfiles] = useState<LaunchProfileInfo[]>([]);
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [newProfileName, setNewProfileName] = useState('');
  const [newProfileEnvVars, setNewProfileEnvVars] = useState<Record<string, string>>({});
  const [newProfileCliFlagsPerTool, setNewProfileCliFlagsPerTool] = useState<Partial<Record<CliToolId, string[]>>>({});
  const [profileFlagTool, setProfileFlagTool] = useState<CliToolId>('claude');
  const [showNewProfile, setShowNewProfile] = useState(false);

  // SSH known hosts
  const [knownHosts, setKnownHosts] = useState<KnownHostInfo[]>([]);

  // Git provider state
  const [gitProviders, setGitProviders] = useState<GitProviderInfo[]>([]);
  const [showAddProvider, setShowAddProvider] = useState(false);
  const [newProviderType, setNewProviderType] = useState<GitProviderType>('gitea');
  const [newProviderName, setNewProviderName] = useState('');
  const [newProviderUrl, setNewProviderUrl] = useState('');
  const [newProviderOrg, setNewProviderOrg] = useState('');
  const [newProviderDefaultProject, setNewProviderDefaultProject] = useState('');
  const [newProviderToken, setNewProviderToken] = useState('');
  const [newProviderStoreInVault, setNewProviderStoreInVault] = useState(false);
  const [newProviderVaultPath, setNewProviderVaultPath] = useState('');
  const [newProviderError, setNewProviderError] = useState<string | null>(null);
  const [providerTestResult, setProviderTestResult] = useState<Record<string, { ok: boolean; error?: string }>>({});

  // Notification prefs state. Loaded once on dialog open via the notifications
  // IPC (single round trip, returns the full struct with defaults applied
  // server-side). Saved on dialog close along with the rest of the prefs.
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPrefs>(DEFAULT_NOTIFICATION_PREFS);

  // Vault state
  const [vaultConfig, setVaultConfig] = useState<VaultConfig>({
    enabled: false, addr: '', role: '', mount: 'secret', namespace: '',
  });
  const [vaultStatus, setVaultStatus] = useState<VaultStatus>({ enabled: false, loggedIn: false });
  const [vaultLoginError, setVaultLoginError] = useState<string | null>(null);
  const [vaultLoggingIn, setVaultLoggingIn] = useState(false);
  const [showMigrateDialog, setShowMigrateDialog] = useState(false);
  const [showProviderVaultPicker, setShowProviderVaultPicker] = useState(false);

  useEffect(() => {
    if (!isOpen) { setLoaded(false); return; }
    let cancelled = false;
    setSaveError('');
    void Promise.all([
      window.electronAPI.config.getDefaultEnvVars?.()?.catch(() => ({})),
      window.electronAPI.config.get?.('restoreOnLaunch')?.catch(() => null),
      window.electronAPI.config.getDefaultCliFlagsPerTool?.()?.catch(() => ({})),
      window.electronAPI.config.get?.('defaultCliTool')?.catch(() => null),
      window.electronAPI.config.get?.('defaultCustomCliBinary')?.catch(() => null),
      window.electronAPI.config.get?.('resumePreviousChats')?.catch(() => null),
      window.electronAPI.config.get?.('showResumeBadge')?.catch(() => null),
      window.electronAPI.config.get?.('enableResumePicker')?.catch(() => null),
      window.electronAPI.config.get?.('updateCheckEnabled')?.catch(() => null),
      window.electronAPI.config.get?.('confirmQuitWithActiveSessions')?.catch(() => null),
      window.electronAPI.config.get?.('quotaEnabled')?.catch(() => null),
      window.electronAPI.config.get?.('codexQuotaWarningPercent')?.catch(() => null),
      window.electronAPI.config.get?.('usageStripEnabled')?.catch(() => null),
      window.electronAPI.config.get?.('globalUsageEnabled')?.catch(() => null),
      window.electronAPI.config.get?.('cliToolBreakdownEnabled')?.catch(() => null),
      window.electronAPI.config.get?.('usageBudget.dailyUsd')?.catch(() => null),
      window.electronAPI.config.get?.('usageBudget.weeklyUsd')?.catch(() => null),
      window.electronAPI.config.get?.('hideTerminalCursor')?.catch(() => null),
      window.electronAPI.config.get?.('terminalFontSize')?.catch(() => null),
      window.electronAPI.config.get?.('terminalFontFamily')?.catch(() => null),
      window.electronAPI.config.get?.('uiFontFamily')?.catch(() => null),
      window.electronAPI.config.get?.('terminalCursorStyle')?.catch(() => null),
      window.electronAPI.config.get?.('terminalCursorBlink')?.catch(() => null),
      window.electronAPI.config.get?.('terminalScrollback')?.catch(() => null),
      window.electronAPI.config.get?.('cliHooksEnabled')?.catch(() => null),
      window.electronAPI.config.get?.('codexLifecycleHooksEnabled')?.catch(() => null),
      window.electronAPI.config.get?.('updateChannel')?.catch(() => null),
      window.electronAPI.config.get('uiDensity').catch(() => null),
      window.electronAPI.config.get?.('showSubagentsInSidebar')?.catch(() => null),
      window.electronAPI.config.get?.('terminalWebgl')?.catch(() => null),
      window.electronAPI.config.get?.('compactSinglePane')?.catch(() => null),
    ]).then(([vars, restore, perToolFlags, cliToolSetting, customCliBinarySetting, resumeChats, badge, picker, updateCheck, confirmQuit, quota, codexQuotaWarning, usageStrip, globalUsage, cliBreakdown, dailyBudget, weeklyBudget, hideCursor, fontSize, fontFamily, uiFont, cursorStyle, cursorBlink, scrollback, cliHooks, codexLifecycleHooks, updateCh, densityValue, subagentsSetting, webglSetting, compactSinglePaneSetting]) => {
      if (cancelled) return;
      setEnvVars(vars || {});
      setRestoreOnLaunch(restore !== 'false');
      setCliFlagsPerTool(perToolFlags || {});
      setDefaultCliTool(isCliToolId(cliToolSetting) ? cliToolSetting : 'claude');
      setFlagTool(isCliToolId(cliToolSetting) && cliToolSetting !== 'custom' ? cliToolSetting : 'claude');
      setDefaultCustomCliBinary(trimmedSetting(customCliBinarySetting));
      setResumePreviousChats(resumeChats !== 'false');
      setShowResumeBadge(badge === 'true');
      setShowSubagents(subagentsSetting !== 'false');
      setEnableResumePicker(picker !== 'false');
      setUpdateCheckEnabled(updateCheck !== 'false');
      setConfirmQuitWithActiveSessions(confirmQuit !== 'false');
      setQuotaEnabled(quota !== 'false');
      setCodexQuotaWarningPercent(parsePercentSetting(codexQuotaWarning));
      setUsageStripEnabled(usageStrip !== 'false');
      setGlobalUsageEnabled(globalUsage !== 'false');
      setCliToolBreakdownEnabled(cliBreakdown === 'true');
      setDailyBudgetUsd(dailyBudget ?? '');
      setWeeklyBudgetUsd(weeklyBudget ?? '');
      setHideTerminalCursor(hideCursor !== 'false');
      const savedFontSize = parseTerminalFontSize(fontSize);
      if (savedFontSize !== null) setTerminalFontSize(savedFontSize);
      setTerminalFontFamily(trimmedSetting(fontFamily));
      setUiFontFamily(trimmedSetting(uiFont));
      if (isTerminalCursorStyle(cursorStyle)) setTerminalCursorStyle(cursorStyle);
      setTerminalCursorBlink(cursorBlink !== 'false');
      const savedScrollback = parseTerminalScrollback(scrollback);
      if (savedScrollback !== null) setTerminalScrollback(savedScrollback);
      // cliHooksEnabled: default-off, opt-in. Only literal 'true' enables —
      // matches the read on the main side (`=== 'true'`). Missing key, empty
      // string, or any other value counts as disabled.
      setCliHooksEnabled(cliHooks === 'true');
      setCodexLifecycleHooksEnabled(codexLifecycleHooks === 'true');
      setUpdateChannel(parseUpdateChannel(updateCh));
      setUiDensity(densityValue === 'compact' ? 'compact' : 'comfortable');
      setTerminalWebgl(webglSetting === 'true');
      setCompactSinglePane(compactSinglePaneSetting === 'true');
      setLoaded(true);
    });
    window.electronAPI.session.list().then(setSessions).catch(() => {});
    window.electronAPI.profile.list().then(setProfiles).catch(() => {});
    window.electronAPI.gitProvider.list().then(setGitProviders).catch(() => {});
    window.electronAPI.knownHosts.list().then(setKnownHosts).catch(() => {});
    window.electronAPI.vault.getConfig().then(setVaultConfig).catch(() => {});
    window.electronAPI.vault.status().then(setVaultStatus).catch(() => {});
    window.electronAPI.notifications.getPrefs()
      .then(p => { if (p) setNotificationPrefs(p); })
      .catch(() => { /* leave defaults */ });
    return () => { cancelled = true; };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && openingTheme.current === null) openingTheme.current = currentTheme;
    if (!isOpen) openingTheme.current = null;
  }, [isOpen, currentTheme]);

  const handleCancel = useCallback(() => {
    if (saving) return;
    if (openingTheme.current) onThemeChange(openingTheme.current);
    setSectionQuery('');
    onClose();
  }, [onClose, onThemeChange, saving]);

  // Live status updates from main
  useEffect(() => {
    const unsubVault = window.electronAPI.vault.onStatusChange(setVaultStatus);
    return () => { unsubVault(); };
  }, []);

  const handleSave = useCallback(async () => {
    if (saving || !loaded) return;
    setSaving(true);
    setSaveError('');
    try {
      await window.electronAPI.config.setMany({
        restoreOnLaunch: restoreOnLaunch ? 'true' : 'false',
        resumePreviousChats: resumePreviousChats ? 'true' : 'false',
        showResumeBadge: showResumeBadge ? 'true' : 'false',
        showSubagentsInSidebar: showSubagents ? 'true' : 'false',
        enableResumePicker: enableResumePicker ? 'true' : 'false',
        updateCheckEnabled: updateCheckEnabled ? 'true' : 'false',
        confirmQuitWithActiveSessions: confirmQuitWithActiveSessions ? 'true' : 'false',
        updateChannel,
        quotaEnabled: quotaEnabled ? 'true' : 'false',
        codexQuotaWarningPercent: String(parsePercentSetting(String(codexQuotaWarningPercent))),
        usageStripEnabled: usageStripEnabled ? 'true' : 'false',
        globalUsageEnabled: globalUsageEnabled ? 'true' : 'false',
        cliToolBreakdownEnabled: cliToolBreakdownEnabled ? 'true' : 'false',
        'usageBudget.dailyUsd': dailyBudgetUsd.trim(),
        'usageBudget.weeklyUsd': weeklyBudgetUsd.trim(),
        hideTerminalCursor: hideTerminalCursor ? 'true' : 'false',
        terminalCursorStyle,
        terminalCursorBlink: terminalCursorBlink ? 'true' : 'false',
        // Write the literal string the read-side compares against. Default-off,
        // opt-in semantics live on the read side: only the exact string 'true'
        // enables CLI hooks. Missing key / any other value counts as disabled.
        cliHooksEnabled: cliHooksEnabled ? 'true' : 'false',
        codexLifecycleHooksEnabled: codexLifecycleHooksEnabled ? 'true' : 'false',
        terminalFontSize: String(terminalFontSize),
        terminalScrollback: String(terminalScrollback),
        terminalWebgl: terminalWebgl ? 'true' : 'false',
        terminalFontFamily,
        uiFontFamily,
        defaultCliTool,
        defaultCustomCliBinary: defaultCliTool === 'custom' ? defaultCustomCliBinary.trim() : '',
        uiDensity,
        compactSinglePane: compactSinglePane ? 'true' : 'false',
        theme: currentTheme,
      });
      await window.electronAPI.config.setDefaultEnvVars?.(envVars);
      await window.electronAPI.quota.setEnabled(quotaEnabled);
      for (const toolId of FLAG_TOOLS) {
        await window.electronAPI.config.setDefaultCliFlagsForTool?.(toolId, cliFlagsPerTool[toolId] || []);
      }
      await window.electronAPI.vault.setConfig(vaultConfig);
      await window.electronAPI.notifications.setPrefs(notificationPrefs);
      window.dispatchEvent(new CustomEvent('tether:settings-changed'));
      setSectionQuery('');
      onClose();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Some settings could not be saved. Please try again.');
    } finally {
      setSaving(false);
    }
  }, [saving, loaded, currentTheme, uiDensity, compactSinglePane, envVars, restoreOnLaunch, resumePreviousChats, showResumeBadge, showSubagents, enableResumePicker, updateCheckEnabled, confirmQuitWithActiveSessions, updateChannel, quotaEnabled, codexQuotaWarningPercent, usageStripEnabled, globalUsageEnabled, cliToolBreakdownEnabled, dailyBudgetUsd, weeklyBudgetUsd, hideTerminalCursor, terminalCursorStyle, terminalCursorBlink, cliHooksEnabled, codexLifecycleHooksEnabled, terminalFontSize, terminalScrollback, terminalWebgl, terminalFontFamily, uiFontFamily, defaultCliTool, defaultCustomCliBinary, cliFlagsPerTool, vaultConfig, notificationPrefs, onClose]);

  const handleExportUsage = async (format: UsageExportFormat) => {
    setExportBusy(format);
    setExportStatus(null);
    try {
      const result = await window.electronAPI.usage.export(format);
      if (!result.ok) {
        // No filePath means the user cancelled the save dialog — leave status alone.
        if (result.error) {
          setExportStatus({ kind: 'error', message: `Export failed: ${result.error}` });
        }
        return;
      }
      const count = result.sessionCount ?? 0;
      const noun = count === 1 ? 'session' : 'sessions';
      setExportStatus({
        kind: 'ok',
        message: `Exported ${count} ${noun} to ${result.filePath}`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setExportStatus({ kind: 'error', message: `Export failed: ${message}` });
    } finally {
      setExportBusy(null);
    }
  };

  const handleVaultLogin = async () => {
    setVaultLoginError(null);
    setVaultLoggingIn(true);
    try {
      // Persist the latest config first so the login flow uses it
      await window.electronAPI.vault.setConfig(vaultConfig);
      const status = await window.electronAPI.vault.login();
      setVaultStatus(status);
    } catch (err) {
      setVaultLoginError(err instanceof Error ? err.message : String(err));
    } finally {
      setVaultLoggingIn(false);
    }
  };

  const handleVaultLogout = async () => {
    await window.electronAPI.vault.logout();
    const status = await window.electronAPI.vault.status();
    setVaultStatus(status);
  };

  const currentToolFlags = cliFlagsPerTool[flagTool] || [];
  const currentProfileToolFlags = newProfileCliFlagsPerTool[profileFlagTool] || [];

  const toggleFlag = (flag: string) => {
    setCliFlagsPerTool(prev => {
      const cur = prev[flagTool] || [];
      const next = cur.includes(flag) ? cur.filter(f => f !== flag) : [...cur, flag];
      return { ...prev, [flagTool]: next };
    });
  };

  const addCustomFlag = () => {
    const f = customFlag.trim();
    if (f && !currentToolFlags.includes(f)) {
      setCliFlagsPerTool(prev => ({
        ...prev,
        [flagTool]: [...(prev[flagTool] || []), f],
      }));
      setCustomFlag('');
    }
  };

  const removeFlag = (flag: string) => {
    setCliFlagsPerTool(prev => ({
      ...prev,
      [flagTool]: (prev[flagTool] || []).filter(f => f !== flag),
    }));
  };

  const suggestedProviderVaultPath = suggestVaultPath(
    { mount: vaultConfig.mount },
    { identity: vaultStatus.identity },
    'git',
    newProviderName || newProviderType,
    'token',
  );

  const newProviderEffectiveBaseUrl = newProviderUrl.trim() || defaultProviderUrl(newProviderType);
  const newProviderCanSave = !!newProviderName.trim()
    && !!newProviderEffectiveBaseUrl
    && !!newProviderToken.trim()
    && (newProviderType !== 'ado' || !!newProviderOrg.trim());

  const handleAddProvider = async () => {
    if (!newProviderCanSave) return;
    setNewProviderError(null);
    try {
      let tokenToStore = newProviderToken.trim();
      if (isVaultRef(tokenToStore)) {
        // Already a vault:// ref — store verbatim, no upload.
      } else if (newProviderStoreInVault) {
        const ref = (newProviderVaultPath || suggestedProviderVaultPath).trim();
        try {
          await window.electronAPI.vault.writeSecret(ref, tokenToStore);
        } catch (err) {
          setNewProviderError(`Failed to write to Vault: ${err instanceof Error ? err.message : String(err)}`);
          return;
        }
        tokenToStore = ref;
      }
      const provider = await window.electronAPI.gitProvider.create({
        name: newProviderName.trim(),
        type: newProviderType,
        baseUrl: newProviderEffectiveBaseUrl,
        organization: newProviderType === 'ado' ? newProviderOrg.trim() : undefined,
        defaultProject: newProviderType === 'ado' && newProviderDefaultProject.trim() ? newProviderDefaultProject.trim() : undefined,
        token: tokenToStore,
      });
      setGitProviders(prev => [...prev, provider]);
      setShowAddProvider(false);
      setNewProviderName('');
      setNewProviderUrl('');
      setNewProviderOrg('');
      setNewProviderDefaultProject('');
      setNewProviderToken('');
      setNewProviderStoreInVault(false);
      setNewProviderVaultPath('');
      setNewProviderError(null);
    } catch { /* ignore */ }
  };

  const handleDeleteProvider = async (id: string) => {
    await window.electronAPI.gitProvider.delete(id);
    setGitProviders(prev => prev.filter(p => p.id !== id));
    setProviderTestResult(prev => { const next = { ...prev }; delete next[id]; return next; });
  };

  const handleTestProvider = async (id: string) => {
    setProviderTestResult(prev => ({ ...prev, [id]: { ok: false, error: 'Testing...' } }));
    const result = await window.electronAPI.gitProvider.test(id);
    setProviderTestResult(prev => ({ ...prev, [id]: result }));
  };

  useEscapeKey(handleCancel, isOpen);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, isOpen);


  const sectionTerms: Record<SettingsSection, string> = {
    appearance: 'theme color dark light font interface density comfortable compact single pane bar sidebar subagents',
    general: 'restore resume startup launch update quit close folder logs usage cache',
    terminal: 'terminal cursor font size scrollback blink webgl gpu hardware renderer',
    sessions: 'profiles environment variables hooks advanced',
    'cli-tools': 'claude codex grok antigravity agy gemini google opencode copilot cli default flags update account usage quota configuration model agent reasoning profile hooks lifecycle mcp skill',
    notifications: 'notifications alerts sound chime taskbar badge waiting idle webhook',
    shortcuts: 'shortcuts keyboard keybindings remap',
    integrations: 'integrations git github ado gitea vault ssh known hosts',
    usage: 'usage quota tokens cost budget export',
    pip: 'pip sidebar pet companion quips ai personality quiet nudges limit hourly',
  };
  const matchingSections = SECTIONS.filter(section =>
    `${section.label} ${sectionTerms[section.id]}`.toLowerCase().includes(sectionQuery.trim().toLowerCase()));
  const handleSectionSearch = (query: string) => {
    setSectionQuery(query);
    const tool = FLAG_TOOLS.find(id => query.toLowerCase().includes(id));
    if (tool) { setFlagTool(tool); setCustomFlag(''); }
    const match = SECTIONS.find(section => `${section.label} ${sectionTerms[section.id]}`.toLowerCase().includes(query.trim().toLowerCase()));
    if (match) setActiveSection(match.id);
  };

  // Keyboard navigation for the section tablist (ArrowUp/ArrowDown move
  // between tabs and move focus, per the WAI-ARIA tablist pattern).
  const handleTablistKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    if (matchingSections.length === 0) return;
    const idx = matchingSections.findIndex(s => s.id === activeSection);
    const delta = e.key === 'ArrowDown' ? 1 : -1;
    const next = matchingSections[(idx + delta + matchingSections.length) % matchingSections.length];
    setActiveSection(next.id);
    document.getElementById(`settings-tab-${next.id}`)?.focus();
  };

  if (!isOpen) return null;

  const toolDef = CLI_TOOL_REGISTRY[flagTool];
  const commonFlags = toolDef?.commonFlags || [];
  const commonFlagSet = new Set(commonFlags.map(f => f.flag));
  // A flag the guided fields own (for example `--model opus`) is edited there, not listed again as a chip.
  const guidedOptions = toolDef?.launchOptions ?? [];
  const extraFlags = currentToolFlags.filter(f => !commonFlagSet.has(f)
    && !guidedOptions.some(option => readCliLaunchOption([f], option) !== ''));

  return (
    <div className="dialog-overlay">
      <div ref={dialogRef} className="dialog dialog--settings" role="dialog" aria-modal="true" aria-label="Settings">
        <div className="dialog-header">
          <h2 className="dialog-title">Settings</h2>
          <div className="settings-search">
            <Icon name="search" size={14} />
            <input className="form-input" type="search" aria-label="Find settings sections" placeholder="Find a settings section…" value={sectionQuery} onChange={e => handleSectionSearch(e.target.value)} />
          </div>
          <button className="dialog-close" aria-label="Close dialog" onClick={handleCancel} disabled={saving}><Icon name="close" /></button>
        </div>
        <div className="dialog-body">
        <div className="settings-layout">
          <div className="settings-nav" role="tablist" aria-orientation="vertical" aria-label="Settings sections" onKeyDown={handleTablistKeyDown}>
            {matchingSections.map(s => (
              <button
                key={s.id}
                id={`settings-tab-${s.id}`}
                role="tab"
                aria-selected={activeSection === s.id}
                aria-controls="settings-tabpanel"
                tabIndex={activeSection === s.id ? 0 : -1}
                className="settings-nav-item"
                onClick={() => setActiveSection(s.id)}
              >
                {s.label}
              </button>
            ))}
          </div>
          <div
            key={activeSection}
            className="settings-content"
            role="tabpanel"
            id="settings-tabpanel"
            aria-labelledby={matchingSections.length ? `settings-tab-${activeSection}` : undefined}
            aria-label={matchingSections.length ? undefined : 'Settings search results'}
          >


          {matchingSections.length === 0 && <p className="form-hint" role="status">No settings sections match “{sectionQuery}”. Try “theme”, “hooks”, or “usage”.</p>}
          {activeSection === 'appearance' && matchingSections.length > 0 && (
            <>
              <SectionHeader section="appearance" />
              <fieldset className="appearance-themes">
                <legend className="form-label">Theme</legend>
                <p className="form-hint">Preview a theme. Save keeps it; Cancel restores your previous theme.</p>
                <div className="theme-grid">
                  {availableThemes.map(theme => (
                    <button key={theme.name} type="button" className={`theme-option ${currentTheme === theme.name ? 'theme-option--selected' : ''}`} aria-label={theme.label} aria-pressed={currentTheme === theme.name} disabled={saving} onClick={() => onThemeChange(theme.name)}>
                      <span className="theme-option-preview" style={{ background: theme.css['--bg-primary'], borderColor: theme.css['--border-color'] }} aria-hidden="true">
                        <span style={{ background: theme.css['--bg-sidebar'] }} />
                        <span style={{ color: theme.css['--text-primary'] }}>Aa <i style={{ background: theme.css['--accent'] }} /></span>
                      </span>
                      <span>{theme.label}{theme.name.startsWith('local:') ? ' (Local)' : ''}</span>
                    </button>
                  ))}
                </div>
              </fieldset>
              {localThemeCatalog && onReloadThemes && <LocalThemeControls catalog={localThemeCatalog} onReload={onReloadThemes} disabled={saving} />}
          <div className="form-group">
            <label className="form-label" htmlFor="ui-font-family-select">
              UI font family
            </label>
            <select
              id="ui-font-family-select"
              className="form-input"
              value={uiFontFamily}
              onChange={e => setUiFontFamily(e.target.value)}
            >
              {UI_FONT_PRESETS.map(preset => (
                <option key={preset.label} value={preset.value}>
                  {preset.label}
                </option>
              ))}
            </select>
            <p className="form-hint">
              Choose a font for the sidebar, dialogs, and menus. Terminal text is configured separately.
            </p>
          </div>

              <div className="form-group">
                <label className="form-label" htmlFor="ui-density">Interface density</label>
                <select id="ui-density" className="form-input" value={uiDensity} onChange={e => setUiDensity(e.target.value)}>
                  <option value="comfortable">Comfortable</option>
                  <option value="compact">Compact</option>
                </select>
                <p className="form-hint">Adjusts sidebar spacing and pane headers. Terminal text keeps its own size.</p>
              </div>

              <div className="form-group">
                <label className="form-radio-label">
                  <input
                    type="checkbox"
                    checked={compactSinglePane}
                    onChange={e => setCompactSinglePane(e.target.checked)}
                  />
                  Compact single-pane bar
                </label>
                <p className="form-hint">
                  In single-pane mode, folds the pane header and bottom usage strip into one slim bar along the top to reclaim extra terminal lines. Multi-pane and Canvas layouts keep full per-pane headers.
                </p>
              </div>

              <div className="form-group">
                <label className="form-radio-label">
                  <input
                    type="checkbox"
                    checked={showSubagents}
                    onChange={e => setShowSubagents(e.target.checked)}
                  />
                  Show subagents in sidebar
                </label>
                <p className="form-hint">
                  Lists the subagents a Claude Code session (local, SSH or Coder) has started under that session, with their status and token use. Click one to read its transcript.
                </p>
              </div>
            </>
          )}

          {activeSection === 'general' && matchingSections.length > 0 && (
            <>
          <SectionHeader section="general" />
          <div className="form-group">
            <label className="form-radio-label">
              <input
                type="checkbox"
                checked={restoreOnLaunch}
                onChange={e => setRestoreOnLaunch(e.target.checked)}
              />
              Restore sessions on launch
            </label>
            <p className="form-hint">
              Automatically reopen your sessions when Tether starts.
            </p>

            <div className="settings-restore-options">
              <label className="form-radio-label">
                <input
                  type="checkbox"
                  checked={resumePreviousChats}
                  disabled={!restoreOnLaunch}
                  onChange={e => setResumePreviousChats(e.target.checked)}
                />
                Resume previous conversations
              </label>
              <p className="form-hint">
                Reopen the saved Claude Code, Codex CLI, Grok Build, Antigravity CLI, OpenCode, or GitHub Copilot CLI conversation when its history is available.
                SSH and Coder Claude/Codex sessions also resume when their conversation ID was captured.
              </p>

              <label className="form-radio-label">
                <input
                  type="checkbox"
                  checked={showResumeBadge}
                  disabled={!restoreOnLaunch || !resumePreviousChats}
                  onChange={e => setShowResumeBadge(e.target.checked)}
                />
                Show a badge on resumed sessions
              </label>
              <p className="form-hint">
                Shows ↻ for verified history, ↻? for unverified remote resume requests, and Fresh for local fallbacks.
              </p>
            </div>
          </div>

          <div className="form-group">
            <label className="form-radio-label">
              <input
                type="checkbox"
                checked={enableResumePicker}
                onChange={e => setEnableResumePicker(e.target.checked)}
              />
              Enable conversation resume
            </label>
            <p className="form-hint">
              Lets you pick an older Claude Code, Codex CLI, Grok Build, Antigravity CLI, OpenCode, or GitHub Copilot CLI conversation for a local working directory.
            </p>
          </div>

          <div className="form-group" style={{ marginTop: 20 }}>
            <label className="form-radio-label">
              <input
                type="checkbox"
                checked={confirmQuitWithActiveSessions}
                onChange={e => setConfirmQuitWithActiveSessions(e.target.checked)}
              />
              Confirm before quitting while sessions are working
            </label>
          </div>

          {/* Updates */}
          <div className="form-group" style={{ marginTop: 20 }}>
            <div className="form-label settings-subheading">
              Updates
            </div>
            <label className="form-radio-label">
              <input
                type="checkbox"
                checked={updateCheckEnabled}
                onChange={e => setUpdateCheckEnabled(e.target.checked)}
              />
              Check for updates on launch
            </label>
            <p className="form-hint">
              Automatically check GitHub for new Tether releases when the app starts.
            </p>

            <label className="form-label" htmlFor="update-channel-select" style={{ marginTop: 12 }}>
              Update channel
            </label>
            <select
              id="update-channel-select"
              className="form-input"
              value={updateChannel}
              onChange={e => setUpdateChannel(parseUpdateChannel(e.target.value))}
              disabled={!updateCheckEnabled}
            >
              <option value="stable">Stable</option>
              <option value="beta">Beta</option>
              <option value="next">Next (experimental)</option>
            </select>
            {updateChannel === 'next' ? (
              <p className="form-hint" role="note" style={{ color: 'var(--status-waiting)' }}>
                <strong>Next will have bugs. Use it at your own risk.</strong> These builds try out
                unfinished features that may change, break or be removed. A Next build replaces this
                copy of Tether and uses the same settings. To go back you have to uninstall it first.
              </p>
            ) : (
              <p className="form-hint">
                <strong>Stable</strong> only shows final releases. <strong>Beta</strong> also
                shows pre-release builds with finished features and fixes. <strong>Next</strong> shows
                experimental builds.
              </p>
            )}
          </div>

          {/* Folders */}
          <div className="form-group" style={{ marginTop: 20 }}>
            <div className="form-label settings-subheading">
              Folders
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                className="form-btn"
                onClick={() => { void window.electronAPI.diagnostics.openUserDataFolder(); }}
              >
                Open user data folder
              </button>
              <button
                className="form-btn"
                onClick={() => { void window.electronAPI.diagnostics.openLogsFolder(); }}
              >
                Open logs folder
              </button>
            </div>
            <p className="form-hint">
              <strong>User data</strong> holds <code>data.json</code> (environments, sessions, profiles, git
              providers, known hosts), <code>usage-cache.json</code> (historical usage summaries), and the cached LiteLLM pricing table.{' '}
              <strong>Logs</strong> holds Tether&rsquo;s runtime log files — handy when filing a bug or
              tailing what the app is doing.
            </p>
          </div>
            </>
          )}

          {activeSection === 'terminal' && matchingSections.length > 0 && (
            <>
          <SectionHeader section="terminal" />
          <div className="form-group">
            <label className="form-radio-label">
              <input
                type="checkbox"
                checked={hideTerminalCursor}
                onChange={e => setHideTerminalCursor(e.target.checked)}
              />
              Hide terminal cursor
            </label>
            <p className="form-hint">
              Suppress the xterm.js block cursor. Claude Code, Codex, and OpenCode draw
              their own input indicator, so the xterm cursor often reads as a redundant
              second cursor that bounces around during thinking animations.
              Turn this off if you use plain shells, vim, or htop in Tether.
            </p>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="terminal-cursor-style-select">
              Cursor shape
            </label>
            <select
              id="terminal-cursor-style-select"
              className="form-input"
              value={terminalCursorStyle}
              onChange={e => setTerminalCursorStyle(e.target.value as TerminalCursorStyle)}
              disabled={hideTerminalCursor}
            >
              <option value="block">Block</option>
              <option value="underline">Underline</option>
              <option value="bar">Bar</option>
            </select>
            <p className="form-hint">
              Shape of the xterm.js cursor when visible. Has no effect while
              &ldquo;Hide terminal cursor&rdquo; is on.
            </p>
          </div>

          <div className="form-group">
            <label className="form-radio-label">
              <input
                type="checkbox"
                checked={terminalCursorBlink}
                onChange={e => setTerminalCursorBlink(e.target.checked)}
                disabled={hideTerminalCursor}
              />
              Blink terminal cursor
            </label>
            <p className="form-hint">
              Blink the xterm.js cursor when visible. Has no effect while
              &ldquo;Hide terminal cursor&rdquo; is on.
            </p>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="terminal-font-size-input">
              Default terminal font size
            </label>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                id="terminal-font-size-input"
                className="form-input"
                type="number"
                min={8}
                max={32}
                step={1}
                value={terminalFontSize}
                onChange={e => {
                  const n = parseInt(e.target.value, 10);
                  if (Number.isFinite(n)) setTerminalFontSize(Math.max(8, Math.min(32, n)));
                }}
                style={{ width: 80 }}
              />
              <button
                type="button"
                className="form-btn"
                onClick={onResetSessionFontSizes}
              >
                Reset all session font sizes
              </button>
            </div>
            <p className="form-hint">
              Base size in pixels (8&ndash;32). Ctrl+wheel on a terminal pane sets a
              per-session override that lasts for the session&rsquo;s lifetime; the reset
              button clears all overrides so panes pick up the default again.
            </p>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="terminal-scrollback-input">
              Terminal scrollback buffer
            </label>
            <input
              id="terminal-scrollback-input"
              className="form-input"
              type="number"
              min={100}
              max={100000}
              step={100}
              value={terminalScrollback}
              onChange={e => {
                const n = parseInt(e.target.value, 10);
                if (Number.isFinite(n)) setTerminalScrollback(Math.max(100, Math.min(100000, n)));
              }}
              style={{ width: 120 }}
            />
            <p className="form-hint">
              Lines of scrollback kept per pane (100&ndash;100,000; default 10,000).
              xterm.js&rsquo;s built-in default of 1,000 is exhausted in seconds by
              agentic CLI output. Larger values keep more history but cost more
              memory per pane; changes apply to existing panes when you save.
            </p>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="terminal-font-family-select">
              Terminal font family
            </label>
            <select
              id="terminal-font-family-select"
              className="form-input"
              value={terminalFontFamily}
              onChange={e => setTerminalFontFamily(e.target.value)}
            >
              {TERMINAL_FONT_PRESETS.map(preset => (
                <option key={preset.label} value={preset.value}>
                  {preset.label}
                </option>
              ))}
            </select>
            <p className="form-hint">
              Applies to terminal panes only; Appearance controls the UI font separately.
              JetBrains Mono, Iosevka Fixed, and IBM Plex Mono are bundled with Tether.
              Other fonts use installed system
              faces, with fallback fonts if the selected face is unavailable.
            </p>
          </div>

          <div className="form-group">
            <label className="form-radio-label">
              <input
                type="checkbox"
                checked={terminalWebgl}
                onChange={e => setTerminalWebgl(e.target.checked)}
              />
              Hardware-accelerated terminal renderer (WebGL)
            </label>
            <p className="form-hint">
              Uses xterm.js WebGL rendering for visible panes for smoother high-throughput output. Background sessions stay off-DOM with zero GPU contexts, and Tether automatically falls back to the DOM renderer if the GPU resets or you run Repair display.
            </p>
          </div>

          <TerminalAppearancePreview
            themeName={currentTheme}
            fontFamily={terminalFontFamily}
            fontSize={terminalFontSize}
          />

            </>
          )}

          {activeSection === 'sessions' && matchingSections.length > 0 && (
            <>
          <SectionHeader section="sessions" />
          {/* === Launch Profiles === */}
          {loaded && (
            <div className="form-group" style={{ marginTop: 20 }}>
              <div className="form-label settings-subheading">
                Launch Profiles
              </div>
              <p className="form-hint" style={{ marginBottom: 12 }}>
                Named presets of env vars and CLI flags. Pick a profile when creating a session to quickly switch between configurations (e.g. subscription vs API mode).
              </p>

              {profiles.map(p => (
                <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, padding: '6px 8px', background: 'var(--bg-primary)', borderRadius: 4 }}>
                  <span style={{ flex: 1, fontWeight: 500 }}>
                    {p.name}
                    {p.isDefault && <span style={{ marginLeft: 6, fontSize: 11, opacity: 0.6 }}>(default)</span>}
                  </span>
                  {!p.isDefault && (
                    <button className="form-btn" style={{ fontSize: 11, padding: '2px 6px' }} onClick={async () => {
                      await window.electronAPI.profile.update(p.id, { isDefault: true });
                      const updated = await window.electronAPI.profile.list().catch(() => []);
                      setProfiles(updated);
                    }}>Set Default</button>
                  )}
                  <button className="form-btn" style={{ fontSize: 11, padding: '2px 6px' }} onClick={() => {
                    setEditingProfileId(p.id);
                    setNewProfileName(p.name);
                    setNewProfileEnvVars(p.envVars);
                    setNewProfileCliFlagsPerTool(p.cliFlagsPerTool || (p.cliFlags.length > 0 ? { claude: p.cliFlags } : {}));
                    setProfileFlagTool('claude');
                    setShowNewProfile(true);
                  }}>Edit</button>
                  <button className="env-editor-btn env-editor-btn--remove" onClick={async () => {
                    await window.electronAPI.profile.delete(p.id);
                    const updated = await window.electronAPI.profile.list().catch(() => []);
                    setProfiles(updated);
                  }}>&times;</button>
                </div>
              ))}

              {!showNewProfile && (
                <button className="form-btn" style={{ marginTop: 4 }} onClick={() => {
                  setEditingProfileId(null);
                  setNewProfileName('');
                  setNewProfileEnvVars({});
                  setNewProfileCliFlagsPerTool({});
                  setProfileFlagTool('claude');
                  setShowNewProfile(true);
                }}>Add Profile</button>
              )}

              {showNewProfile && (
                <div style={{ marginTop: 8, padding: 10, border: '1px solid var(--border-color)', borderRadius: 4 }}>
                  <div className="form-group" style={{ marginBottom: 8 }}>
                    <label className="form-label" htmlFor={`${settingsId}-profile-name`}>Profile Name</label>
                    <input
                      id={`${settingsId}-profile-name`}
                      className="form-input"
                      value={newProfileName}
                      onChange={e => setNewProfileName(e.target.value)}
                      placeholder="e.g. API Mode"
                    />
                  </div>
                  <div className="form-group" style={{ marginBottom: 8 }}>
                    <div className="form-label">Environment Variables</div>
                    <EnvVarEditor vars={newProfileEnvVars} onChange={setNewProfileEnvVars} cliTool={profileFlagTool} compact vaultEnabled={vaultStatus.enabled} />
                  </div>
                  <div className="form-group" style={{ marginBottom: 8 }}>
                    <div className="form-label">CLI Flags</div>
                    <div style={{ display: 'flex', gap: 4, marginBottom: 8 }}>
                      {FLAG_TOOLS.map(id => (
                        <button
                          key={id}
                          className={`form-btn${profileFlagTool === id ? ' form-btn--primary' : ''}`}
                          style={{ fontSize: 12, padding: '3px 10px' }}
                          onClick={() => setProfileFlagTool(id)}
                        >
                          {CLI_TOOL_REGISTRY[id].displayName}
                        </button>
                      ))}
                    </div>
                    {currentProfileToolFlags.map(flag => (
                      <div key={flag} className="cli-flag-custom">
                        <code className="cli-flag-code">{flag}</code>
                        <button
                          className="env-editor-btn env-editor-btn--remove"
                          onClick={() => setNewProfileCliFlagsPerTool(prev => ({
                            ...prev,
                            [profileFlagTool]: (prev[profileFlagTool] || []).filter(f => f !== flag),
                          }))}
                        >&times;</button>
                      </div>
                    ))}
                    <div className="form-row">
                      <input
                        className="form-input"
                        aria-label={`Custom profile ${CLI_TOOL_REGISTRY[profileFlagTool].displayName} flag`}
                        placeholder="--flag-name"
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const f = (e.target as HTMLInputElement).value.trim();
                            if (f && !currentProfileToolFlags.includes(f)) {
                              setNewProfileCliFlagsPerTool(prev => ({
                                ...prev,
                                [profileFlagTool]: [...(prev[profileFlagTool] || []), f],
                              }));
                              (e.target as HTMLInputElement).value = '';
                            }
                          }
                        }}
                      />
                      <button className="form-btn" onClick={e => {
                        const input = (e.target as HTMLElement).parentElement?.querySelector('input') as HTMLInputElement;
                        const f = input?.value?.trim();
                        if (f && !currentProfileToolFlags.includes(f)) {
                          setNewProfileCliFlagsPerTool(prev => ({
                            ...prev,
                            [profileFlagTool]: [...(prev[profileFlagTool] || []), f],
                          }));
                          if (input) input.value = '';
                        }
                      }}>Add</button>
                    </div>
                    <CliLaunchControls
                      key={profileFlagTool}
                      tool={profileFlagTool}
                      title={`Guided ${CLI_TOOL_REGISTRY[profileFlagTool].displayName} launch`}
                      flags={currentProfileToolFlags}
                      onFlagsChange={flags => setNewProfileCliFlagsPerTool(prev => ({ ...prev, [profileFlagTool]: flags }))}
                    />
                    {profileFlagTool === 'codex' && (
                      <CodexLaunchControls
                        title="Guided Codex launch"
                        flags={currentProfileToolFlags}
                        onFlagsChange={flags => setNewProfileCliFlagsPerTool(prev => ({ ...prev, codex: flags }))}
                        configuration={null}
                      />
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="form-btn form-btn--primary" onClick={async () => {
                      if (!newProfileName.trim()) return;
                      const opts = buildLaunchProfileOptions(newProfileName, newProfileEnvVars, newProfileCliFlagsPerTool);
                      if (editingProfileId) {
                        await window.electronAPI.profile.update(editingProfileId, opts);
                      } else {
                        await window.electronAPI.profile.create(opts);
                      }
                      const updated = await window.electronAPI.profile.list().catch(() => []);
                      setProfiles(updated);
                      setShowNewProfile(false);
                      setEditingProfileId(null);
                      setNewProfileName('');
                      setNewProfileEnvVars({});
                      setNewProfileCliFlagsPerTool({});
                      setProfileFlagTool('claude');
                    }}>
                      {editingProfileId ? 'Update' : 'Save'}
                    </button>
                    <button className="form-btn" onClick={() => {
                      setShowNewProfile(false);
                      setEditingProfileId(null);
                      setNewProfileName('');
                      setNewProfileEnvVars({});
                      setNewProfileCliFlagsPerTool({});
                      setProfileFlagTool('claude');
                    }}>Cancel</button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="form-group" style={{ marginTop: 20 }}>
            <div className="form-label settings-subheading">
              Default Environment Variables
            </div>
            <p className="form-hint" style={{ marginBottom: 12 }}>
              Applied to all sessions. Environments and sessions can override individual values.
            </p>
            {loaded && <EnvVarEditor vars={envVars} onChange={setEnvVars} vaultEnabled={vaultStatus.enabled} />}
          </div>
          <details className="settings-advanced">
            <summary>Advanced session options</summary>
          <div className="form-group">
            <label className="form-radio-label">
              <input
                type="checkbox"
                checked={cliHooksEnabled}
                onChange={e => setCliHooksEnabled(e.target.checked)}
              />
              <span>Use CLI hooks for smarter status detection</span>
            </label>
            <p className="form-hint">
              When on, Tether installs an additive entry in your
              <code> ~/.claude/settings.json </code> and
              <code> ~/.codex/config.toml </code>
              so Claude/Codex tell us directly when a turn finishes or input is needed.
              When off, Tether falls back to passive output observation only.
              Takes effect on the next Tether launch. SSH environments additionally
              need &ldquo;Install CLI status hooks on this host&rdquo; enabled per
              environment — Tether never writes to a remote host without that opt-in.
            </p>
          </div>

          </details>
            </>
          )}

          {activeSection === 'cli-tools' && matchingSections.length > 0 && (
            <>
              <SectionHeader section="cli-tools" />
          <div className="form-group">
            <label className="form-label settings-subheading" htmlFor={`${settingsId}-default-cli-tool`}>
              Default tool
            </label>
            <select
              id={`${settingsId}-default-cli-tool`}
              className="form-input"
              value={defaultCliTool}
              onChange={e => setDefaultCliTool(e.target.value as CliToolId)}
            >
              {CLI_TOOL_IDS.map(id => (
                <option key={id} value={id}>{CLI_TOOL_REGISTRY[id].displayName}</option>
              ))}
            </select>
            {defaultCliTool === 'custom' && (
              <input
                className="form-input"
                aria-label="Custom CLI binary"
                value={defaultCustomCliBinary}
                onChange={e => setDefaultCustomCliBinary(e.target.value)}
                placeholder="my-agent-cli"
                spellCheck={false}
                style={{ marginTop: 8 }}
              />
            )}
            <p className="form-hint">
              Preselected when you open the New Session dialog. You can still change it per session.
            </p>
          </div>

          <div className="form-group cli-tool-defaults">
            <div className="form-label settings-subheading">Launch defaults</div>
            <p className="form-hint">
              Added to every new session of the selected tool. Launch profiles and individual sessions can add their own on top.
            </p>

            <div className="cli-tool-tabs">
              {FLAG_TOOLS.map(id => (
                <button
                  key={id}
                  type="button"
                  className="cli-tool-tab"
                  aria-pressed={flagTool === id}
                  data-default={defaultCliTool === id || undefined}
                  title={defaultCliTool === id ? `${CLI_TOOL_REGISTRY[id].displayName} is the default tool` : undefined}
                  onClick={() => { setFlagTool(id); setCustomFlag(''); }}
                >
                  {CLI_TOOL_REGISTRY[id].displayName}
                </button>
              ))}
            </div>

            <div className="cli-tool-panel">
            <CliLaunchControls
              key={flagTool}
              tool={flagTool}
              title={`Default ${toolDef.displayName} launch`}
              flags={currentToolFlags}
              onFlagsChange={flags => setCliFlagsPerTool(prev => ({ ...prev, [flagTool]: flags }))}
            />
            {loaded && (
              <>
                <div className="form-label">Common flags</div>
                {commonFlags.length > 0 ? (
                  <div className="cli-flag-list">
                    {commonFlags.map(({ flag, label }) => (
                      <label key={flag} className="cli-flag-option">
                        <input
                          type="checkbox"
                          checked={currentToolFlags.includes(flag)}
                          onChange={() => toggleFlag(flag)}
                        />
                        <code className="cli-flag-code">{flag}</code>
                        <span className="cli-flag-option-label">{label}</span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <p className="form-hint">No common flags defined for {toolDef?.displayName || flagTool}.</p>
                )}

                <div className="form-label" style={{ marginTop: 14 }}>Other flags</div>
                {extraFlags.length > 0 && (
                  <div className="cli-flag-chips">
                    {extraFlags.map(flag => (
                      <div key={flag} className="cli-flag-custom">
                        <code className="cli-flag-code">{flag}</code>
                        <button type="button" className="env-editor-btn env-editor-btn--remove" aria-label={`Remove ${flag}`} onClick={() => removeFlag(flag)}>&times;</button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="form-row">
                  <input
                    className="form-input"
                    aria-label={`Custom ${toolDef?.displayName || flagTool} flag`}
                    value={customFlag}
                    onChange={e => setCustomFlag(e.target.value)}
                    placeholder="--flag or --flag value"
                    spellCheck={false}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCustomFlag(); } }}
                  />
                  <button type="button" className="form-btn" disabled={!customFlag.trim()} onClick={addCustomFlag}>Add flag</button>
                </div>
              </>
            )}
            </div>
          </div>

              {flagTool === 'codex' && (
              <CodexSettingsSection
                cliFlagsPerTool={cliFlagsPerTool}
                onCliFlagsPerToolChange={setCliFlagsPerTool}
                profileCliFlagsPerTool={newProfileCliFlagsPerTool}
                onProfileCliFlagsPerToolChange={setNewProfileCliFlagsPerTool}
                showProfileControls={showNewProfile && profileFlagTool === 'codex'}
                cliHooksEnabled={cliHooksEnabled}
                codexLifecycleHooksEnabled={codexLifecycleHooksEnabled}
                onCodexLifecycleHooksEnabledChange={setCodexLifecycleHooksEnabled}
                quotaWarningPercent={codexQuotaWarningPercent}
                onQuotaWarningPercentChange={setCodexQuotaWarningPercent}
                sessions={sessions}
              />
              )}

          {onOpenCliMaintenance && (
            <div className="form-group cli-tool-updates">
              <div>
                <div className="form-label settings-subheading">Versions and updates</div>
                <p className="form-hint">Check versions and update Claude Code, Codex, Grok Build, Antigravity CLI, or OpenCode on your local machine, an SSH host, or a Coder workspace.</p>
              </div>
              <button type="button" className="form-btn" onClick={onOpenCliMaintenance}>Manage CLI tools…</button>
            </div>
          )}
            </>
          )}

          {activeSection === 'pip' && matchingSections.length > 0 && (
            <>
              <SectionHeader section="pip" />
              <PipSettingsSection settings={pip?.settings ?? null} busy={pip?.busy ?? true} update={pip?.update ?? (async () => {})} />
            </>
          )}

          {activeSection === 'notifications' && matchingSections.length > 0 && (
            <>
            <SectionHeader section="notifications" />
            <div className="form-group">
              <p className="form-hint" style={{ marginBottom: 12 }}>
                Tether can post an OS desktop notification when a session changes state, so you can
                step away from the window and still know when it needs attention. Mute an individual
                session from its right-click menu in the sidebar.
              </p>

              <label className="form-radio-label">
                <input
                  type="checkbox"
                  checked={notificationPrefs.onWaiting}
                  onChange={e => setNotificationPrefs(p => ({ ...p, onWaiting: e.target.checked }))}
                />
                Notify when a session needs you
              </label>
              <p className="form-hint">
                Fires when the CLI cannot go on without you: a permission prompt, a question, a
                sign-in or an error.
              </p>

              <label className="form-radio-label" style={{ marginTop: 8 }}>
                <input
                  type="checkbox"
                  checked={notificationPrefs.onFinished}
                  onChange={e => setNotificationPrefs(p => ({ ...p, onFinished: e.target.checked }))}
                />
                Notify when a session finishes
              </label>
              <p className="form-hint">
                Fires when the CLI ends its turn. Turn this off to hear only about sessions that are
                stuck without you.
              </p>

              <label className="form-radio-label" style={{ marginTop: 8 }}>
                <input
                  type="checkbox"
                  checked={notificationPrefs.onIdle}
                  onChange={e => setNotificationPrefs(p => ({ ...p, onIdle: e.target.checked }))}
                />
                Notify when a session goes idle
              </label>
              <p className="form-hint">
                Fires after the session has been silent past the idle timeout.
              </p>

              <label className="form-radio-label" style={{ marginTop: 8 }}>
                <input
                  type="checkbox"
                  checked={notificationPrefs.onError}
                  onChange={e => setNotificationPrefs(p => ({ ...p, onError: e.target.checked }))}
                />
                Notify when a session exits unexpectedly
              </label>
              <p className="form-hint">
                Fires on non-zero exit codes. Clean exits (you closed the session) stay quiet.
              </p>

              <label className="form-radio-label" style={{ marginTop: 8 }}>
                <input
                  type="checkbox"
                  checked={notificationPrefs.onBell}
                  onChange={e => setNotificationPrefs(p => ({ ...p, onBell: e.target.checked }))}
                />
                Notify on terminal bell
              </label>
              <p className="form-hint">
                Fires when the CLI emits an ASCII BEL (<code>\x07</code>). Coalesced so a noisy
                session won&rsquo;t spam your notification center.
              </p>

              <label className="form-radio-label" style={{ marginTop: 14 }}>
                <input
                  type="checkbox"
                  checked={notificationPrefs.suppressWhenFocused}
                  onChange={e => setNotificationPrefs(p => ({ ...p, suppressWhenFocused: e.target.checked }))}
                />
                Suppress notifications while Tether is focused
              </label>
              <p className="form-hint">
                If you&rsquo;re already looking at Tether, the OS toast is redundant. Turn this off if
                you want the alert even when the window has focus.
              </p>
            </div>

            <div className="form-group" style={{ marginTop: 20 }}>
              <div className="form-label settings-subheading">
                Taskbar badge &amp; sound chimes
              </div>
              <p className="form-hint" style={{ marginBottom: 12 }}>
                Quieter attention cues that still work even when Windows desktop notifications are off.
              </p>

              <label className="form-radio-label">
                <input
                  type="checkbox"
                  checked={notificationPrefs.taskbarBadge}
                  onChange={e => setNotificationPrefs(p => ({ ...p, taskbarBadge: e.target.checked }))}
                />
                Show attention badge on taskbar icon
              </label>
              <p className="form-hint">
                Adds an amber <strong>!</strong> badge when a session needs you, or a blue <strong>✓</strong> badge when
                unseen work finishes (Windows).
              </p>

              <div className="form-row" style={{ marginTop: 10, justifyContent: 'space-between', alignItems: 'center' }}>
                <label className="form-radio-label">
                  <input
                    type="checkbox"
                    checked={notificationPrefs.soundOnWaiting}
                    onChange={e => setNotificationPrefs(p => ({ ...p, soundOnWaiting: e.target.checked }))}
                  />
                  Play a soft chime when a session needs you
                </label>
                <button
                  type="button"
                  className="form-btn"
                  onClick={() => playNotificationChime('waiting')}
                >
                  Test
                </button>
              </div>

              <div className="form-row" style={{ marginTop: 8, justifyContent: 'space-between', alignItems: 'center' }}>
                <label className="form-radio-label">
                  <input
                    type="checkbox"
                    checked={notificationPrefs.soundOnFinished}
                    onChange={e => setNotificationPrefs(p => ({ ...p, soundOnFinished: e.target.checked }))}
                  />
                  Play a soft chime when a session finishes
                </label>
                <button
                  type="button"
                  className="form-btn"
                  onClick={() => playNotificationChime('finished')}
                >
                  Test
                </button>
              </div>
              <p className="form-hint">
                Respects per-session mute, parked sessions, and focus suppression above.
              </p>
            </div>

            <div className="form-group" style={{ marginTop: 20 }}>
              <div className="form-label settings-subheading">
                Generic outbound webhook
              </div>
              <p className="form-hint" style={{ marginBottom: 12 }}>
                POST a small JSON payload to your own HTTP endpoint when selected session events occur.
                Leave the URL blank to disable webhook delivery.
              </p>

              <div className="form-group">
                <label className="form-label" htmlFor={`${settingsId}-webhook-url`}>Webhook URL</label>
                <input
                  id={`${settingsId}-webhook-url`}
                  className="form-input"
                  value={notificationPrefs.webhook.url}
                  onChange={e => setNotificationPrefs(p => ({
                    ...p,
                    webhook: { ...p.webhook, url: e.target.value },
                  }))}
                  placeholder="https://example.com/tether-webhook"
                  spellCheck={false}
                />
                <p className="form-hint">
                  Only http:// and https:// URLs are used. Use the token field below instead of
                  embedding credentials in the URL.
                </p>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor={`${settingsId}-webhook-token`}>Webhook token (optional)</label>
                <input
                  id={`${settingsId}-webhook-token`}
                  className="form-input"
                  type="password"
                  value={notificationPrefs.webhook.token ?? ''}
                  onChange={e => setNotificationPrefs(p => ({
                    ...p,
                    webhook: { ...p.webhook, token: e.target.value },
                  }))}
                  autoComplete="off"
                  spellCheck={false}
                />
                <p className="form-hint">
                  Sent as Bearer authentication and encrypted with the OS keychain.
                </p>
              </div>

              <label className="form-radio-label" style={{ marginTop: 8 }}>
                <input
                  type="checkbox"
                  checked={notificationPrefs.webhook.onWaiting}
                  onChange={e => setNotificationPrefs(p => ({
                    ...p,
                    webhook: { ...p.webhook, onWaiting: e.target.checked },
                  }))}
                />
                Post when a session is waiting for input
              </label>

              <label className="form-radio-label" style={{ marginTop: 8 }}>
                <input
                  type="checkbox"
                  checked={notificationPrefs.webhook.onIdle}
                  onChange={e => setNotificationPrefs(p => ({
                    ...p,
                    webhook: { ...p.webhook, onIdle: e.target.checked },
                  }))}
                />
                Post when a session goes idle
              </label>

              <label className="form-radio-label" style={{ marginTop: 8 }}>
                <input
                  type="checkbox"
                  checked={notificationPrefs.webhook.onDead}
                  onChange={e => setNotificationPrefs(p => ({
                    ...p,
                    webhook: { ...p.webhook, onDead: e.target.checked },
                  }))}
                />
                Post when a session dies unexpectedly
              </label>

              <label className="form-radio-label" style={{ marginTop: 8 }}>
                <input
                  type="checkbox"
                  checked={notificationPrefs.webhook.onBell}
                  onChange={e => setNotificationPrefs(p => ({
                    ...p,
                    webhook: { ...p.webhook, onBell: e.target.checked },
                  }))}
                />
                Post on terminal bell
              </label>
              <p className="form-hint">
                Session mutes suppress both desktop notifications and generic webhook posts for that
                session.
              </p>
            </div>
            </>
          )}

          {activeSection === 'shortcuts' && matchingSections.length > 0 && (
            <>
            <SectionHeader section="shortcuts" />
            <div className="form-group">
              <div className="form-label settings-subheading">
                Keyboard Shortcuts
              </div>
              <p className="form-hint" style={{ marginBottom: 12 }}>
                Click <strong>Record</strong> on a row to capture a new chord, then press the key combination. Esc cancels. Reserved chords (⚠) still bind but may conflict with terminal or OS behavior.
              </p>
              <KeybindingsEditor bindings={keybindings} onChange={onKeybindingChange} />
              <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
                <button className="form-btn" onClick={onKeybindingsResetAll} type="button">
                  Reset all to defaults
                </button>
              </div>
            </div>
            </>
          )}

          {activeSection === 'integrations' && matchingSections.length > 0 && (
            <>
          <SectionHeader section="integrations" />
          {/* Git Providers */}
          <div className="form-group">
            <div className="form-label settings-subheading">
              Git Providers
            </div>
            <p className="form-hint" style={{ marginBottom: 12 }}>
              Connect to GitHub, Azure DevOps, or Gitea to browse and clone repos from the New Session dialog.
            </p>

            {gitProviders.length > 0 && (
              <div className="provider-list">
                {gitProviders.map(p => (
                  <div key={p.id} className="provider-row">
                    <span className="provider-type-badge">{p.type}</span>
                    <span className="provider-name">{p.name}</span>
                    <span className="provider-url">{p.baseUrl}</span>
                    {p.tokenIsVaultRef && (
                      <span
                        className="form-hint"
                        title={p.tokenVaultRef}
                        style={{ display: 'inline', marginLeft: 4, color: 'var(--accent)' }}
                      >
                        Vault
                      </span>
                    )}
                    <button className="env-editor-btn" onClick={() => handleTestProvider(p.id)}>
                      Test
                    </button>
                    <button className="env-editor-btn env-editor-btn--remove" onClick={() => handleDeleteProvider(p.id)}>
                      &times;
                    </button>
                    {providerTestResult[p.id] && (
                      <span className="form-hint" style={{
                        display: 'inline',
                        marginLeft: 4,
                        color: providerTestResult[p.id].ok ? 'var(--status-running)' : 'var(--status-dead)',
                      }}>
                        {providerTestResult[p.id].ok ? 'OK' : (providerTestResult[p.id].error || 'Failed')}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}

            {!showAddProvider && (
              <button className="env-editor-btn" onClick={() => setShowAddProvider(true)}>
                Add Provider
              </button>
            )}

            {showAddProvider && (
              <div style={{ border: '1px solid var(--border-color)', borderRadius: 4, padding: 12, marginTop: 8 }}>
                <div className="form-group">
                  <label className="form-label" htmlFor={`${settingsId}-provider-type`}>Type</label>
                  <select
                    id={`${settingsId}-provider-type`}
                    className="form-input"
                    value={newProviderType}
                    onChange={e => setNewProviderType(e.target.value as GitProviderType)}
                  >
                    <option value="gitea">Gitea</option>
                    <option value="ado">Azure DevOps</option>
                    <option value="github">GitHub</option>
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor={`${settingsId}-provider-name`}>Name</label>
                  <input
                    id={`${settingsId}-provider-name`}
                    className="form-input"
                    value={newProviderName}
                    onChange={e => setNewProviderName(e.target.value)}
                    placeholder="My Gitea Server"
                  />
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor={`${settingsId}-provider-base-url`}>Base URL</label>
                  <input
                    id={`${settingsId}-provider-base-url`}
                    className="form-input"
                    value={newProviderUrl}
                    onChange={e => setNewProviderUrl(e.target.value)}
                    placeholder={
                      newProviderType === 'gitea' ? 'https://gitea.example.com'
                      : `Default: ${defaultProviderUrl(newProviderType)}`
                    }
                  />
                  {newProviderType === 'github' && (
                    <p className="form-hint" style={{ marginTop: 4 }}>
                      Leave blank for github.com, or use your GHE URL like https://github.example.com/api/v3.
                    </p>
                  )}
                </div>
                {newProviderType === 'ado' && (
                  <>
                    <div className="form-group">
                      <label className="form-label" htmlFor={`${settingsId}-provider-organization`}>Organization</label>
                      <input
                        id={`${settingsId}-provider-organization`}
                        className="form-input"
                        value={newProviderOrg}
                        onChange={e => setNewProviderOrg(e.target.value)}
                        placeholder="my-org"
                      />
                    </div>
                    <div className="form-group">
                      <label className="form-label" htmlFor="provider-default-project">Default project (optional)</label>
                      <input
                        id="provider-default-project"
                        className="form-input"
                        value={newProviderDefaultProject}
                        onChange={e => setNewProviderDefaultProject(e.target.value)}
                        placeholder="my-project"
                      />
                      <p className="form-hint" style={{ marginTop: 4 }}>
                        Pre-fills the project picker when creating a new repo on this provider.
                      </p>
                    </div>
                  </>
                )}
                <div className="form-group">
                  <label className="form-label" htmlFor={`${settingsId}-provider-token`}>Personal Access Token</label>
                  <div className="form-row">
                    <input
                      id={`${settingsId}-provider-token`}
                      type={isVaultRef(newProviderToken) ? 'text' : 'password'}
                      className="form-input"
                      value={newProviderToken}
                      onChange={e => setNewProviderToken(e.target.value)}
                      placeholder="ghp_... or PAT"
                      spellCheck={false}
                    />
                    {vaultStatus.enabled && vaultStatus.loggedIn && !isVaultRef(newProviderToken) && (
                      <button
                        type="button"
                        className="form-btn"
                        onClick={() => setShowProviderVaultPicker(true)}
                        title="Pick an existing token from Vault"
                      >
                        Browse Vault
                      </button>
                    )}
                    {isVaultRef(newProviderToken) && (
                      <button
                        type="button"
                        className="form-btn"
                        onClick={() => setNewProviderToken('')}
                        title="Clear the Vault reference"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  {newProviderType === 'github' && (
                    <p className="form-hint" style={{ marginTop: 4 }}>
                      Classic PAT: <code>repo</code> + <code>read:org</code>. Fine-grained PAT: Contents (Read).
                    </p>
                  )}
                  {newProviderType === 'gitea' && (
                    <p className="form-hint" style={{ marginTop: 4 }}>
                      Scoped token needs <code>read:user</code> + <code>read:repository</code> to browse, plus <code>write:user</code> + <code>write:repository</code> to create new repos.
                    </p>
                  )}
                  {newProviderType === 'ado' && (
                    <p className="form-hint" style={{ marginTop: 4 }}>
                      PAT needs <strong>Code (Read)</strong> to browse, or <strong>Code (Read &amp; write)</strong> to create new repos. <strong>Project and Team (Read)</strong> is also required for the project picker.
                    </p>
                  )}
                  {isVaultRef(newProviderToken) && (
                    <p className="form-hint" style={{ marginTop: 4, color: 'var(--status-running)' }}>
                      Resolved from Vault on each request.
                    </p>
                  )}
                  {vaultStatus.enabled && vaultStatus.loggedIn && !isVaultRef(newProviderToken) && (
                    <>
                      <label className="form-radio-label" style={{ marginTop: 6, marginBottom: 4 }}>
                        <input
                          type="checkbox"
                          checked={newProviderStoreInVault}
                          onChange={e => setNewProviderStoreInVault(e.target.checked)}
                        />
                        Store in Vault
                      </label>
                      {newProviderStoreInVault && (
                        <>
                          <input
                            className="form-input"
                            aria-label="Vault path for provider token"
                            value={newProviderVaultPath || suggestedProviderVaultPath}
                            onChange={e => setNewProviderVaultPath(e.target.value)}
                            placeholder={suggestedProviderVaultPath}
                            spellCheck={false}
                            style={{ marginTop: 4, fontSize: '0.85em' }}
                          />
                          <p className="form-hint" style={{ marginTop: 2 }}>
                            Token will be written to this Vault path on save.
                          </p>
                        </>
                      )}
                    </>
                  )}
                  {newProviderError && (
                    <p className="form-hint" style={{ marginTop: 4, color: 'var(--status-dead)' }}>
                      {newProviderError}
                    </p>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="form-btn form-btn--primary" onClick={handleAddProvider}
                    disabled={!newProviderCanSave}
                  >Save</button>
                  <button className="form-btn" onClick={() => {
                    setShowAddProvider(false);
                    setNewProviderName('');
                    setNewProviderUrl('');
                    setNewProviderOrg('');
                    setNewProviderToken('');
                    setNewProviderStoreInVault(false);
                    setNewProviderVaultPath('');
                    setNewProviderError(null);
                  }}>Cancel</button>
                </div>
              </div>
            )}
          </div>

          {/* SSH Known Hosts */}
          <div className="form-group" style={{ marginTop: 20 }}>
            <div className="form-label settings-subheading">
              SSH Known Hosts
            </div>
            <p className="form-hint" style={{ marginBottom: 12 }}>
              Trusted SSH host fingerprints. Revoke an entry to force a fresh trust prompt
              on the next connection (or to recover after a "host key changed" error).
            </p>

            {knownHosts.length === 0 ? (
              <p className="form-hint" style={{ fontStyle: 'italic' }}>
                No trusted hosts yet. They appear here after you confirm a fingerprint
                on first connect.
              </p>
            ) : (
              <div className="provider-list known-hosts-list">
                {knownHosts.map(h => (
                  <div key={h.id} className="provider-row known-host-row">
                    <div className="known-host-details">
                      <span className="known-host-name">{h.hostKey}</span>
                      <span className="known-host-meta">
                        <span title={formatKnownHostFingerprint(h.keyHash)} className="known-host-fingerprint">
                          {formatKnownHostFingerprint(h.keyHash).slice(0, 19)}...
                        </span>
                        <span>trusted {new Date(h.trustedAt).toLocaleDateString()}</span>
                      </span>
                    </div>
                    <button
                      className="env-editor-btn known-host-revoke"
                      title="Revoke this trusted host"
                      onClick={async () => {
                        await window.electronAPI.knownHosts.delete(h.id);
                        const fresh = await window.electronAPI.knownHosts.list().catch(() => [] as KnownHostInfo[]);
                        setKnownHosts(fresh);
                      }}
                    >
                      Revoke
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Vault */}
          <div className="form-group" style={{ marginTop: 20 }}>
            <div className="form-label settings-subheading">
              Vault Integration
            </div>
            <p className="form-hint" style={{ marginBottom: 12 }}>
              Source SSH passwords, API keys, and Git tokens from HashiCorp Vault.
              Secrets are resolved just-in-time and never written to disk.
            </p>

            <div className="form-group">
              <label className="form-radio-label">
                <input
                  type="checkbox"
                  checked={vaultConfig.enabled}
                  onChange={e => setVaultConfig(c => ({ ...c, enabled: e.target.checked }))}
                />
                Enable Vault integration
              </label>
            </div>

            {vaultConfig.enabled && (
              <>
                <div className="form-group">
                  <label className="form-label" htmlFor={`${settingsId}-vault-address`}>Vault Address</label>
                  <input
                    id={`${settingsId}-vault-address`}
                    className="form-input"
                    value={vaultConfig.addr}
                    onChange={e => setVaultConfig(c => ({ ...c, addr: e.target.value }))}
                    placeholder="https://vault.example.com"
                    spellCheck={false}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor={`${settingsId}-vault-role`}>OIDC Role</label>
                  <input
                    id={`${settingsId}-vault-role`}
                    className="form-input"
                    value={vaultConfig.role}
                    onChange={e => setVaultConfig(c => ({ ...c, role: e.target.value }))}
                    placeholder="default"
                    spellCheck={false}
                  />
                  <p className="form-hint">The Vault OIDC role to log in with.</p>
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor={`${settingsId}-vault-mount`}>KV Mount Path</label>
                  <input
                    id={`${settingsId}-vault-mount`}
                    className="form-input"
                    value={vaultConfig.mount}
                    onChange={e => setVaultConfig(c => ({ ...c, mount: e.target.value }))}
                    placeholder="secret"
                    spellCheck={false}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor={`${settingsId}-vault-namespace`}>Namespace (optional)</label>
                  <input
                    id={`${settingsId}-vault-namespace`}
                    className="form-input"
                    value={vaultConfig.namespace || ''}
                    onChange={e => setVaultConfig(c => ({ ...c, namespace: e.target.value }))}
                    placeholder=""
                    spellCheck={false}
                  />
                  <p className="form-hint">Leave blank if not using Vault Enterprise namespaces.</p>
                </div>

                <VaultLoginControls
                  status={vaultStatus}
                  canLogIn={Boolean(vaultConfig.addr && vaultConfig.role)}
                  loggingIn={vaultLoggingIn}
                  error={vaultLoginError}
                  onLogin={handleVaultLogin}
                  onLogout={handleVaultLogout}
                  onCancelLogin={() => window.electronAPI.vault.cancelLogin().catch(err => setVaultLoginError(String(err)))}
                  onMigrate={() => setShowMigrateDialog(true)}
                />
              </>
            )}
          </div>
            </>
          )}

          {activeSection === 'usage' && matchingSections.length > 0 && (
            <>
          <SectionHeader section="usage" />
          {/* Quota display */}
          <div className="form-group">
            <div className="form-label settings-section-label settings-subheading">
              <span>Usage Quota</span>
            </div>
            <label className="form-radio-label">
              <input
                type="checkbox"
                checked={quotaEnabled}
                onChange={e => setQuotaEnabled(e.target.checked)}
              />
              Show usage quota in sidebar
            </label>
            <p className="form-hint">
              Display Claude and Codex subscription usage in the sidebar footer, with the quota windows each provider reports. Polls every 5 minutes.
            </p>
            <label className="form-radio-label" style={{ marginTop: 8 }}>
              <input
                type="checkbox"
                checked={usageStripEnabled}
                onChange={e => setUsageStripEnabled(e.target.checked)}
              />
              Show per-session cost strip below terminal
            </label>
            <p className="form-hint">
              Display the session's model, message count, and cost below each terminal pane when supported usage data is available. Costs are API estimates or CLI-reported amounts.
            </p>
            <label className="form-radio-label" style={{ marginTop: 8 }}>
              <input
                type="checkbox"
                checked={globalUsageEnabled}
                onChange={e => setGlobalUsageEnabled(e.target.checked)}
              />
              Show global usage in sidebar
            </label>
            <p className="form-hint">
              Display today's total cost and a 7-day sparkline above the quota footer. Hover for a full breakdown including monthly and all-time totals.
            </p>
            <label className="form-radio-label" style={{ marginTop: 8 }}>
              <input
                type="checkbox"
                checked={cliToolBreakdownEnabled}
                onChange={e => setCliToolBreakdownEnabled(e.target.checked)}
                disabled={!globalUsageEnabled}
              />
              Show per-CLI tool breakdown in usage footer
            </label>
            <p className="form-hint">
              Splits today's spend by CLI tool (Claude, Codex, etc.) and adds a per-tool section to the footer tooltip.
            </p>
            <div className="settings-inline-fields settings-inline-fields--usage-budget">
              <label className="form-label">
                Daily budget warning (USD)
                <input
                  className="form-input"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  placeholder="Disabled"
                  value={dailyBudgetUsd}
                  onChange={e => setDailyBudgetUsd(e.target.value)}
                />
              </label>
              <label className="form-label">
                Weekly budget warning (USD)
                <input
                  className="form-input"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  placeholder="Disabled"
                  value={weeklyBudgetUsd}
                  onChange={e => setWeeklyBudgetUsd(e.target.value)}
                />
              </label>
            </div>
            <p className="form-hint">
              Blank or 0 disables a guardrail. Warnings use UTC calendar days and Monday-Sunday UTC weeks.
            </p>
          </div>

          <div className="form-group">
            <div className="form-label settings-section-label settings-subheading">
              <span>Export usage history</span>
            </div>
            <p className="form-hint" style={{ marginTop: 0 }}>
              Save collected session tokens and costs to a file. Costs are API estimates or CLI-reported amounts. CSV is one row per session for spreadsheets; JSON includes the full per-model breakdown and daily rollups.
            </p>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button
                type="button"
                className="form-btn"
                disabled={exportBusy !== null}
                onClick={() => handleExportUsage('csv')}
              >
                {exportBusy === 'csv' ? 'Exporting…' : 'Export as CSV…'}
              </button>
              <button
                type="button"
                className="form-btn"
                disabled={exportBusy !== null}
                onClick={() => handleExportUsage('json')}
              >
                {exportBusy === 'json' ? 'Exporting…' : 'Export as JSON…'}
              </button>
            </div>
            {exportStatus && (
              <p
                className="form-hint"
                style={{
                  marginTop: 8,
                  color: exportStatus.kind === 'error' ? 'var(--status-dead)' : 'var(--status-running)',
                }}
              >
                {exportStatus.message}
              </p>
            )}
          </div>
            </>
          )}

          </div>
        </div>
        </div>
        {saveError && <p className="settings-save-error" role="alert">{saveError}</p>}
        <div className="dialog-footer">
          <button className="form-btn" onClick={handleCancel} disabled={saving}>Cancel</button>
          <button className="form-btn form-btn--primary" onClick={handleSave} disabled={saving || !loaded}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
      <MigrateToVaultDialog isOpen={showMigrateDialog} onClose={() => setShowMigrateDialog(false)} />
      <VaultPickerDialog
        isOpen={showProviderVaultPicker}
        onClose={() => setShowProviderVaultPicker(false)}
        onSelect={ref => {
          setNewProviderToken(ref);
          setNewProviderStoreInVault(false);
          setShowProviderVaultPicker(false);
        }}
      />
    </div>
  );
}

function trimmedSetting(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** A saved size outside the supported 8-32 range keeps the current one. */
function parseTerminalFontSize(value: string | null | undefined): number | null {
  const parsed = value ? Number.parseInt(value, 10) : Number.NaN;
  return Number.isFinite(parsed) && parsed >= 8 && parsed <= 32 ? parsed : null;
}

function parseTerminalScrollback(value: string | null | undefined): number | null {
  const parsed = value ? Number.parseInt(value, 10) : Number.NaN;
  return Number.isFinite(parsed) ? Math.max(100, Math.min(100000, parsed)) : null;
}

function isTerminalCursorStyle(value: unknown): value is TerminalCursorStyle {
  return value === 'block' || value === 'underline' || value === 'bar';
}

function parsePercentSetting(value: string | null | undefined): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.min(100, Math.round(parsed)));
}
