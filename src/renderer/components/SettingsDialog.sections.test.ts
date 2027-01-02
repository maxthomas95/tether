// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_KEYBINDINGS } from '../../shared/keybindings';
import { DEFAULT_NOTIFICATION_PREFS, type GitProviderInfo, type KnownHostInfo, type LaunchProfileInfo, type VaultStatus } from '../../shared/types';
import type { TetherTheme } from '../../shared/theme-types';
import { button, change, click, createView, deferred } from './visibility.test-helper';

const pipProps: Array<Record<string, unknown>> = [];

vi.mock('./HelpAnchor', () => ({ HelpAnchor: () => null }));
vi.mock('./EnvVarEditor', () => ({ EnvVarEditor: () => null }));
vi.mock('./TerminalAppearancePreview', () => ({ TerminalAppearancePreview: () => null }));
vi.mock('./KeybindingsEditor', () => ({ KeybindingsEditor: () => React.createElement('div', { className: 'mock-keybindings' }) }));
vi.mock('./LocalThemeControls', () => ({ LocalThemeControls: () => React.createElement('div', { className: 'mock-local-themes' }) }));
vi.mock('./PipSettingsSection', () => ({
  PipSettingsSection: (props: Record<string, unknown>) => { pipProps.push(props); return null; },
}));
vi.mock('./CliLaunchControls', () => ({
  CliLaunchControls: ({ title, onFlagsChange }: { title: string; onFlagsChange: (flags: string[]) => void }) =>
    React.createElement('button', { onClick: () => onFlagsChange(['--guided']) }, `guided: ${title}`),
}));
vi.mock('./CodexSettingsSection', () => ({
  CodexSettingsSection: () => React.createElement('div', { className: 'mock-codex-settings' }),
  CodexLaunchControls: ({ onFlagsChange }: { onFlagsChange: (flags: string[]) => void }) =>
    React.createElement('button', { onClick: () => onFlagsChange(['--codex-guided']) }, 'codex guided'),
}));
vi.mock('./VaultLoginControls', () => ({
  VaultLoginControls: (props: Record<string, () => void> & { canLogIn: boolean; error: string | null }) => React.createElement('div', { className: 'mock-vault-login', 'data-can-login': String(props.canLogIn) },
    props.error,
    ...['onLogin', 'onLogout', 'onCancelLogin', 'onMigrate'].map(name => React.createElement('button', { key: name, onClick: props[name] }, name))),
}));
vi.mock('./MigrateToVaultDialog', () => ({
  MigrateToVaultDialog: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) =>
    isOpen ? React.createElement('button', { onClick: onClose }, 'close migrate') : null,
}));
vi.mock('./VaultPickerDialog', () => ({
  VaultPickerDialog: ({ isOpen, onClose, onSelect }: { isOpen: boolean; onClose: () => void; onSelect: (ref: string) => void }) => isOpen
    ? React.createElement('div', null,
      React.createElement('button', { onClick: () => onSelect('vault://kv/max/git#token') }, 'pick vault ref'),
      React.createElement('button', { onClick: onClose }, 'close picker'))
    : null,
}));

const { SettingsDialog } = await import('./SettingsDialog');
type Props = React.ComponentProps<typeof SettingsDialog>;

let view: ReturnType<typeof createView>;
let config: Record<string, string | null>;
let api: ReturnType<typeof makeApi>;

function makeApi() {
  return {
    platform: 'win32',
    config: {
      get: vi.fn(async (key: string) => config[key] ?? null),
      set: vi.fn().mockResolvedValue(undefined),
      setMany: vi.fn().mockResolvedValue(undefined),
      getDefaultEnvVars: vi.fn().mockResolvedValue({ A: '1' }),
      setDefaultEnvVars: vi.fn().mockResolvedValue(undefined),
      getDefaultCliFlagsPerTool: vi.fn().mockResolvedValue({}),
      setDefaultCliFlagsForTool: vi.fn().mockResolvedValue(undefined),
    },
    session: { list: vi.fn().mockResolvedValue([]) },
    profile: {
      list: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue(undefined),
      update: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
    },
    gitProvider: {
      list: vi.fn().mockResolvedValue([]),
      create: vi.fn(async (opts: Partial<GitProviderInfo>) => ({ id: 'new', hasToken: true, ...opts })),
      delete: vi.fn().mockResolvedValue(undefined),
      test: vi.fn().mockResolvedValue({ ok: true }),
    },
    knownHosts: { list: vi.fn().mockResolvedValue([]), delete: vi.fn().mockResolvedValue(undefined) },
    vault: {
      getConfig: vi.fn().mockResolvedValue({ enabled: false, addr: '', role: '', mount: 'secret', namespace: '' }),
      status: vi.fn().mockResolvedValue({ enabled: false, loggedIn: false } as VaultStatus),
      setConfig: vi.fn().mockResolvedValue(undefined),
      onStatusChange: vi.fn(() => () => {}),
      login: vi.fn().mockResolvedValue({ enabled: true, loggedIn: true }),
      logout: vi.fn().mockResolvedValue(undefined),
      cancelLogin: vi.fn().mockResolvedValue(undefined),
      writeSecret: vi.fn().mockResolvedValue(undefined),
    },
    notifications: { getPrefs: vi.fn().mockResolvedValue(DEFAULT_NOTIFICATION_PREFS), setPrefs: vi.fn().mockResolvedValue(undefined) },
    quota: { setEnabled: vi.fn().mockResolvedValue(undefined) },
    usage: { export: vi.fn() },
    diagnostics: { openUserDataFolder: vi.fn().mockResolvedValue(undefined), openLogsFolder: vi.fn().mockResolvedValue(undefined) },
    codex: { account: vi.fn(), configuration: vi.fn() },
  };
}

beforeEach(() => {
  view = createView();
  config = {};
  pipProps.length = 0;
  api = makeApi();
  window.electronAPI = api as unknown as typeof window.electronAPI;
});
afterEach(async () => { await view.dispose(); });

function props(overrides: Partial<Props> = {}): Props {
  return {
    isOpen: true,
    onClose: vi.fn(),
    currentTheme: 'default-dark',
    onThemeChange: vi.fn(),
    onResetSessionFontSizes: vi.fn(),
    keybindings: DEFAULT_KEYBINDINGS,
    onKeybindingChange: vi.fn(),
    onKeybindingsResetAll: vi.fn(),
    ...overrides,
  };
}

async function render(overrides: Partial<Props> = {}) {
  const p = props(overrides);
  await view.render(React.createElement(SettingsDialog, p));
  return p;
}

const text = () => view.container.textContent ?? '';
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => view.container.querySelector<T>(selector)!;
const byId = <T extends HTMLElement = HTMLInputElement>(suffix: string) => view.container.querySelector<T>(`[id$="${suffix}"]`)!;
const checkbox = (label: string) => [...view.container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
  .find(box => box.parentElement?.textContent?.includes(label))!;
const footer = (label: string) => [...view.container.querySelectorAll<HTMLButtonElement>('.dialog-footer button')]
  .find(b => b.textContent === label)!;
async function section(label: string) {
  await click([...view.container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(tab => tab.textContent === label)!);
}
async function key(target: EventTarget, keyName: string) {
  await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true })); });
}
function savedConfig(): Record<string, unknown> {
  return {
    ...Object.fromEntries(api.config.set.mock.calls.map(([k, v]) => [k, v])),
    ...Object.assign({}, ...api.config.setMany.mock.calls.map(([values]) => values)),
  };
}

describe('loading and saving', () => {
  it('renders nothing while closed', async () => {
    await render({ isOpen: false });
    expect(view.container.innerHTML).toBe('');
  });

  it('loads every stored preference and writes them back on save', async () => {
    Object.assign(config, {
      restoreOnLaunch: 'false', defaultCliTool: 'custom', defaultCustomCliBinary: '  bin  ', resumePreviousChats: 'false',
      showResumeBadge: 'true', enableResumePicker: 'false', updateCheckEnabled: 'false', confirmQuitWithActiveSessions: 'false',
      quotaEnabled: 'false', codexQuotaWarningPercent: '150', usageStripEnabled: 'false', globalUsageEnabled: 'false',
      cliToolBreakdownEnabled: 'true', 'usageBudget.dailyUsd': ' 5 ', 'usageBudget.weeklyUsd': '20', hideTerminalCursor: 'false',
      terminalFontSize: '20', terminalFontFamily: ' Mono ', uiFontFamily: 'Sans', terminalCursorStyle: 'bar', terminalCursorBlink: 'false',
      terminalScrollback: '500000', cliHooksEnabled: 'true', codexLifecycleHooksEnabled: 'true', updateChannel: 'beta',
      uiDensity: 'compact', showSubagentsInSidebar: 'false',
    });
    const p = await render({ currentTheme: 'nord' });
    const settingsChanged = vi.fn();
    window.addEventListener('tether:settings-changed', settingsChanged);
    await click(footer('Save'));
    window.removeEventListener('tether:settings-changed', settingsChanged);

    expect(savedConfig()).toMatchObject({
      restoreOnLaunch: 'false', resumePreviousChats: 'false', showResumeBadge: 'true', showSubagentsInSidebar: 'false',
      enableResumePicker: 'false', updateCheckEnabled: 'false', confirmQuitWithActiveSessions: 'false', updateChannel: 'beta',
      quotaEnabled: 'false', codexQuotaWarningPercent: '100', usageStripEnabled: 'false', globalUsageEnabled: 'false',
      cliToolBreakdownEnabled: 'true', 'usageBudget.dailyUsd': '5', 'usageBudget.weeklyUsd': '20', hideTerminalCursor: 'false',
      terminalCursorStyle: 'bar', terminalCursorBlink: 'false', cliHooksEnabled: 'true', codexLifecycleHooksEnabled: 'true',
      terminalFontSize: '20', terminalScrollback: '100000', terminalFontFamily: 'Mono', uiFontFamily: 'Sans',
      defaultCliTool: 'custom', defaultCustomCliBinary: 'bin', uiDensity: 'compact', theme: 'nord',
    });
    expect(api.quota.setEnabled).toHaveBeenCalledWith(false);
    expect(api.config.setDefaultEnvVars).toHaveBeenCalledWith({ A: '1' });
    expect(api.config.setDefaultCliFlagsForTool).toHaveBeenCalledTimes(6);
    expect(api.vault.setConfig).toHaveBeenCalled();
    expect(api.notifications.setPrefs).toHaveBeenCalledWith(DEFAULT_NOTIFICATION_PREFS);
    expect(settingsChanged).toHaveBeenCalledTimes(1);
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });

  it('uses defaults when stored values are missing, invalid or unreadable', async () => {
    Object.assign(config, { terminalFontSize: '99', terminalCursorStyle: 'triangle', terminalScrollback: 'lots', codexQuotaWarningPercent: 'abc', defaultCliTool: 'codex' });
    api.config.getDefaultEnvVars.mockRejectedValue(new Error('x'));
    api.config.getDefaultCliFlagsPerTool.mockResolvedValue(null);
    api.config.get.mockImplementation(async (key: string) => {
      if (key === 'uiDensity') throw new Error('x');
      return config[key] ?? null;
    });
    api.notifications.getPrefs.mockRejectedValue(new Error('x'));
    for (const list of [api.session.list, api.profile.list, api.gitProvider.list, api.knownHosts.list, api.vault.getConfig, api.vault.status]) {
      list.mockRejectedValue(new Error('x'));
    }
    await render();
    await click(footer('Save'));
    expect(savedConfig()).toMatchObject({
      terminalFontSize: '14', terminalCursorStyle: 'block', terminalScrollback: '10000', codexQuotaWarningPercent: '0',
      defaultCliTool: 'codex', defaultCustomCliBinary: '', uiDensity: 'comfortable', updateChannel: 'stable',
    });
    expect(api.config.setDefaultEnvVars).toHaveBeenCalledWith({});
  });

  it('falls back to defaults when every stored setting fails to load', async () => {
    api.config.get.mockRejectedValue(new Error('store locked'));
    api.config.getDefaultCliFlagsPerTool.mockRejectedValue(new Error('store locked'));
    await render();
    await click(footer('Save'));
    expect(savedConfig()).toMatchObject({ restoreOnLaunch: 'true', hideTerminalCursor: 'true', uiDensity: 'comfortable', defaultCliTool: 'claude' });
  });

  it('keeps defaults when notification prefs are empty', async () => {
    api.notifications.getPrefs.mockResolvedValue(null);
    await render();
    await click(footer('Save'));
    expect(api.notifications.setPrefs).toHaveBeenCalledWith(DEFAULT_NOTIFICATION_PREFS);
  });

  it.each([
    [new Error('disk full'), 'disk full'],
    ['nope', 'Some settings could not be saved. Please try again.'],
  ])('shows a save failure (%s) and stays open', async (error, message) => {
    api.notifications.setPrefs.mockRejectedValue(error);
    const p = await render();
    await click(footer('Save'));
    expect($('[role="alert"]').textContent).toBe(message);
    expect(p.onClose).not.toHaveBeenCalled();
  });

  it('blocks cancel and repeated saves while saving', async () => {
    const pending = deferred<void>();
    api.vault.setConfig.mockReturnValue(pending.promise);
    const p = await render();
    await click(footer('Save'));
    expect(footer('Saving…').disabled).toBe(true);
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(p.onClose).not.toHaveBeenCalled();
    await act(async () => pending.resolve());
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });

  it('ignores settings that arrive after the dialog closed', async () => {
    const pending = deferred<string | null>();
    api.config.get.mockImplementation(async (key: string) => (key === 'restoreOnLaunch' ? pending.promise : null));
    await render();
    await render({ isOpen: false });
    await act(async () => pending.resolve('false'));
    expect(view.container.innerHTML).toBe('');
  });

  it('restores the opening theme on cancel and previews themes', async () => {
    const themes = [
      { name: 'default-dark', label: 'Tether', css: {} },
      { name: 'local:mine', label: 'Mine', css: {} },
    ] as unknown as TetherTheme[];
    const p = props({ initialSection: 'appearance', availableThemes: themes, localThemeCatalog: {} as never, onReloadThemes: vi.fn() });
    await view.render(React.createElement(SettingsDialog, p));
    expect(text()).toContain('Mine (Local)');
    expect($('.mock-local-themes')).not.toBeNull();
    await click(view.container.querySelector<HTMLButtonElement>('[aria-label="Mine"]')!);
    expect(p.onThemeChange).toHaveBeenCalledWith('local:mine');
    await view.render(React.createElement(SettingsDialog, { ...p, currentTheme: 'local:mine' }));
    await click($('.dialog-close'));
    expect(p.onThemeChange).toHaveBeenLastCalledWith('default-dark');
    expect(p.onClose).toHaveBeenCalled();
  });
});

describe('section navigation', () => {
  const activeTab = () => $('[role="tab"][aria-selected="true"]').textContent;

  it('searches sections, focuses a matching CLI tool and reports no match', async () => {
    await render();
    const search = $<HTMLInputElement>('input[type="search"]');
    await change(search, 'codex');
    expect(activeTab()).toBe('CLI tools');
    expect(button(view.container, 'Codex CLI').getAttribute('aria-pressed')).toBe('true');
    expect($('.mock-codex-settings')).not.toBeNull();

    await change(search, 'zzz-nothing');
    expect(text()).toContain('No settings sections match “zzz-nothing”');
    expect($('[role="tabpanel"]').getAttribute('aria-label')).toBe('Settings search results');
    await key($('[role="tablist"]'), 'ArrowDown');

    await change(search, '');
    await section('Usage');
    expect(activeTab()).toBe('Usage');
  });

  it('moves between tabs with the arrow keys and wraps', async () => {
    await render();
    const tablist = $('[role="tablist"]');
    await key(tablist, 'ArrowUp');
    expect(activeTab()).toBe('Pip');
    expect(document.activeElement?.id).toBe('settings-tab-pip');
    await key(tablist, 'ArrowDown');
    expect(activeTab()).toBe('General');
    await key(tablist, 'ArrowDown');
    expect(activeTab()).toBe('Appearance');
    await key(tablist, 'Home');
    expect(activeTab()).toBe('Appearance');
  });

  it('opens on the requested section', async () => {
    await render({ initialSection: 'shortcuts' });
    expect(activeTab()).toBe('Shortcuts');
  });
});

describe('appearance, general and terminal', () => {
  it('saves appearance choices', async () => {
    await render({ initialSection: 'appearance' });
    await change(byId<HTMLSelectElement>('ui-font-family-select'), byId<HTMLSelectElement>('ui-font-family-select').options[1].value);
    await change(byId<HTMLSelectElement>('ui-density'), 'compact');
    await click(checkbox('Show subagents in sidebar'));
    await click(footer('Save'));
    expect(savedConfig()).toMatchObject({ uiDensity: 'compact', showSubagentsInSidebar: 'false' });
    expect(String(savedConfig().uiFontFamily)).toContain('Inter');
  });

  it('saves general choices and opens folders', async () => {
    await render();
    await click(checkbox('Show a badge on resumed sessions'));
    await click(checkbox('Resume previous conversations'));
    expect(checkbox('Show a badge on resumed sessions').disabled).toBe(true);
    await click(checkbox('Restore sessions on launch'));
    expect(checkbox('Resume previous conversations').disabled).toBe(true);
    await click(checkbox('Enable conversation resume'));
    await click(checkbox('Confirm before quitting'));
    await change(byId<HTMLSelectElement>('update-channel-select'), 'beta');
    await click(checkbox('Check for updates on launch'));
    expect(byId<HTMLSelectElement>('update-channel-select').disabled).toBe(true);
    await click(button(view.container, 'Open user data folder'));
    await click(button(view.container, 'Open logs folder'));
    expect(api.diagnostics.openUserDataFolder).toHaveBeenCalled();
    expect(api.diagnostics.openLogsFolder).toHaveBeenCalled();
    await click(footer('Save'));
    expect(savedConfig()).toMatchObject({
      showResumeBadge: 'true', resumePreviousChats: 'false', restoreOnLaunch: 'false', enableResumePicker: 'false',
      confirmQuitWithActiveSessions: 'false', updateChannel: 'beta', updateCheckEnabled: 'false',
    });
  });

  it('clamps terminal sizes and saves cursor choices', async () => {
    const p = await render({ initialSection: 'terminal' });
    expect(byId<HTMLSelectElement>('terminal-cursor-style-select').disabled).toBe(true);
    await click(checkbox('Hide terminal cursor'));
    await change(byId<HTMLSelectElement>('terminal-cursor-style-select'), 'underline');
    await click(checkbox('Blink terminal cursor'));
    await change(byId('terminal-font-size-input'), '50');
    await change(byId('terminal-font-size-input'), '');
    await change(byId('terminal-scrollback-input'), '5');
    await change(byId('terminal-scrollback-input'), '');
    await change(byId<HTMLSelectElement>('terminal-font-family-select'), byId<HTMLSelectElement>('terminal-font-family-select').options[6].value);
    await click(button(view.container, 'Reset all session font sizes'));
    expect(p.onResetSessionFontSizes).toHaveBeenCalled();
    await click(footer('Save'));
    expect(savedConfig()).toMatchObject({
      hideTerminalCursor: 'false', terminalCursorStyle: 'underline', terminalCursorBlink: 'false',
      terminalFontSize: '32', terminalScrollback: '100', terminalFontFamily: "Consolas, 'Courier New', monospace",
    });
  });
});

describe('sessions section', () => {
  const profiles: LaunchProfileInfo[] = [
    { id: 'p1', name: 'Main', envVars: {}, cliFlags: [], isDefault: true },
    { id: 'p2', name: 'Legacy', envVars: { K: 'v' }, cliFlags: ['--old'], isDefault: false },
    { id: 'p3', name: 'Bare', envVars: {}, cliFlags: [], isDefault: false },
  ];
  const profileRow = (name: string) => [...view.container.querySelectorAll<HTMLElement>('div')]
    .find(row => row.firstElementChild?.textContent?.startsWith(name) && row.querySelector('button'))!;
  const rowButton = (name: string, label: string) => [...profileRow(name).querySelectorAll('button')].find(b => b.textContent === label)!;
  const flagChips = () => [...view.container.querySelectorAll('.cli-flag-custom code')].map(c => c.textContent);

  it('sets the default profile, deletes profiles and toggles hooks', async () => {
    api.profile.list.mockResolvedValue(profiles);
    await render({ initialSection: 'sessions' });
    expect(text()).toContain('(default)');
    await click(rowButton('Legacy', 'Set Default'));
    expect(api.profile.update).toHaveBeenCalledWith('p2', { isDefault: true });
    api.profile.list.mockRejectedValueOnce(new Error('x'));
    await click(rowButton('Bare', '×'));
    expect(api.profile.delete).toHaveBeenCalledWith('p3');
    expect(text()).not.toContain('Legacy');

    await click(checkbox('Use CLI hooks'));
    await click(footer('Save'));
    expect(savedConfig().cliHooksEnabled).toBe('true');
  });

  it('removes a profile and refreshes the list', async () => {
    api.profile.list.mockResolvedValue(profiles);
    await render({ initialSection: 'sessions' });
    api.profile.list.mockResolvedValue(profiles.slice(0, 2));
    await click(rowButton('Bare', '×'));
    expect(text()).not.toContain('Bare');
    api.profile.list.mockRejectedValueOnce(new Error('x'));
    await click(rowButton('Legacy', 'Set Default'));
    expect(text()).not.toContain('Legacy');
  });

  it('edits an existing profile with per-tool flags', async () => {
    api.profile.list.mockResolvedValue(profiles);
    await render({ initialSection: 'sessions' });
    await click(rowButton('Legacy', 'Edit'));
    expect(byId('-profile-name').value).toBe('Legacy');
    expect(flagChips()).toEqual(['--old']);

    const custom = $<HTMLInputElement>('input[aria-label="Custom profile Claude Code flag"]');
    custom.value = ' --new ';
    await key(custom, 'Enter');
    expect(custom.value).toBe('');
    custom.value = '--new';
    await key(custom, 'Enter');
    expect(custom.value).toBe('--new');
    await key(custom, 'a');
    custom.value = '--extra';
    await click(button(view.container, 'Add'));
    custom.value = '--extra';
    await click(button(view.container, 'Add'));
    expect(flagChips()).toEqual(['--old', '--new', '--extra']);
    await click([...view.container.querySelectorAll<HTMLElement>('.cli-flag-custom')].find(r => r.textContent?.includes('--old'))!.querySelector('button')!);

    await click(button(view.container, 'Codex CLI'));
    await click(button(view.container, 'codex guided'));
    await click(button(view.container, 'guided: Guided Codex CLI launch'));
    expect(flagChips()).toEqual(['--guided']);

    await change(byId('-profile-name'), ' Renamed ');
    await click(button(view.container, 'Update'));
    expect(api.profile.update).toHaveBeenCalledWith('p2', {
      name: 'Renamed', envVars: { K: 'v' }, cliFlagsPerTool: { claude: ['--new', '--extra'], codex: ['--guided'] }, cliFlags: ['--new', '--extra'],
    });
    expect(byId('-profile-name')).toBeNull();
  });

  it('edits a profile that already stores per-tool flags and cancels', async () => {
    api.profile.list.mockResolvedValue([{ ...profiles[0], cliFlagsPerTool: { codex: ['--x'] } }, profiles[2]]);
    await render({ initialSection: 'sessions' });
    await click(rowButton('Main', 'Edit'));
    expect(flagChips()).toEqual([]);
    await click(button(view.container, 'Codex CLI'));
    expect(flagChips()).toEqual(['--x']);
    await click([...view.container.querySelectorAll<HTMLButtonElement>('button')].filter(b => b.textContent === 'Cancel')[0]);
    expect(byId('-profile-name')).toBeNull();
    await click(rowButton('Bare', 'Edit'));
    expect(flagChips()).toEqual([]);
  });

  it('creates a new profile once it has a name', async () => {
    await render({ initialSection: 'sessions' });
    await click(button(view.container, 'Add Profile'));
    const save = () => [...view.container.querySelectorAll<HTMLButtonElement>('.form-btn--primary')].find(b => b.textContent === 'Save' && !b.closest('.dialog-footer'))!;
    await click(save());
    expect(api.profile.create).not.toHaveBeenCalled();
    await change(byId('-profile-name'), 'API');
    api.profile.list.mockRejectedValueOnce(new Error('x'));
    await click(save());
    expect(api.profile.create).toHaveBeenCalledWith({ name: 'API', envVars: {}, cliFlagsPerTool: {}, cliFlags: [] });
    expect(button(view.container, 'Add Profile')).toBeDefined();
  });
});

describe('CLI tools section', () => {
  it('picks a custom default tool, toggles common flags and adds custom flags', async () => {
    const onOpenCliMaintenance = vi.fn();
    await render({ initialSection: 'cli-tools', onOpenCliMaintenance });
    await change(byId<HTMLSelectElement>('-default-cli-tool'), 'custom');
    await change($<HTMLInputElement>('input[aria-label="Custom CLI binary"]'), ' agent ');

    const firstCommon = $<HTMLInputElement>('.cli-flag-option input');
    const flag = firstCommon.parentElement!.querySelector('code')!.textContent!;
    await click(firstCommon);
    expect(firstCommon.checked).toBe(true);
    await click(firstCommon);
    await click(firstCommon);

    const custom = $<HTMLInputElement>('input[aria-label="Custom Claude Code flag"]');
    await change(custom, '--one');
    await key(custom, 'Enter');
    await change(custom, '--one');
    await key(custom, 'Enter');
    await key(custom, 'x');
    await click(button(view.container, 'guided: Default Claude Code launch'));

    await click(button(view.container, 'Manage CLI tools…'));
    expect(onOpenCliMaintenance).toHaveBeenCalled();

    await click(button(view.container, 'GitHub Copilot CLI'));
    await click(footer('Save'));
    expect(savedConfig()).toMatchObject({ defaultCliTool: 'custom', defaultCustomCliBinary: 'agent' });
    expect(api.config.setDefaultCliFlagsForTool).toHaveBeenCalledWith('claude', ['--guided']);
    expect(flag).toMatch(/^--/);
  });

  it('passes Pip a busy placeholder when Pip settings are unavailable', async () => {
    await render({ initialSection: 'pip' });
    expect(pipProps.at(-1)).toMatchObject({ settings: null, busy: true });
    await (pipProps.at(-1)!.update as () => Promise<void>)();
  });

  it('passes Pip its live settings', async () => {
    const pip = { settings: { enabled: true } as never, busy: false, update: vi.fn() };
    await render({ initialSection: 'pip', pip });
    expect(pipProps.at(-1)).toMatchObject({ settings: pip.settings, busy: false, update: pip.update });
  });
});

describe('notifications and shortcuts', () => {
  it('saves desktop and webhook notification choices', async () => {
    await render({ initialSection: 'notifications' });
    for (const label of [
      'Notify when a session needs you',
      'Notify when a session finishes',
      'goes idle',
      'exits unexpectedly',
      'Notify on terminal bell',
      'Suppress notifications',
      'Show attention badge',
      'soft chime when a session needs you',
      'soft chime when a session finishes',
    ]) {
      await click(checkbox(label));
    }
    await change(byId('-webhook-url'), 'https://hooks.invalid/x');
    await change(byId('-webhook-token'), 'secret');
    for (const label of ['Post when a session is waiting', 'Post when a session goes idle', 'Post when a session dies', 'Post on terminal bell']) {
      await click(checkbox(label));
    }
    await click(footer('Save'));
    expect(api.notifications.setPrefs).toHaveBeenCalledWith({
      onWaiting: false,
      onFinished: false,
      onIdle: true,
      onError: true,
      onBell: true,
      suppressWhenFocused: false,
      taskbarBadge: false,
      soundOnWaiting: true,
      soundOnFinished: true,
      webhook: { url: 'https://hooks.invalid/x', token: 'secret', onWaiting: false, onIdle: true, onDead: true, onBell: true },
    });
  });

  it('shows a blank webhook token when none is stored', async () => {
    api.notifications.getPrefs.mockResolvedValue({ ...DEFAULT_NOTIFICATION_PREFS, webhook: { ...DEFAULT_NOTIFICATION_PREFS.webhook, token: undefined } });
    await render({ initialSection: 'notifications' });
    expect(byId('-webhook-token').value).toBe('');
  });

  it('resets keybindings', async () => {
    const p = await render({ initialSection: 'shortcuts' });
    expect($('.mock-keybindings')).not.toBeNull();
    await click(button(view.container, 'Reset all to defaults'));
    expect(p.onKeybindingsResetAll).toHaveBeenCalled();
  });
});

describe('integrations section', () => {
  const providers: GitProviderInfo[] = [
    { id: 'g1', name: 'Home', type: 'gitea', baseUrl: 'https://gitea.invalid', hasToken: true, tokenIsVaultRef: true, tokenVaultRef: 'vault://kv/g#t' },
    { id: 'h1', name: 'Hub', type: 'github', baseUrl: 'https://api.github.com', hasToken: true },
  ];
  const providerRow = (name: string) => [...view.container.querySelectorAll<HTMLElement>('.provider-row')]
    .find(row => row.textContent?.includes(name))!;
  const addSave = () => [...view.container.querySelectorAll<HTMLButtonElement>('.form-btn--primary')].find(b => b.textContent === 'Save' && !b.closest('.dialog-footer'))!;

  it('tests and removes providers', async () => {
    api.gitProvider.list.mockResolvedValue(providers);
    const test = deferred<{ ok: boolean; error?: string }>();
    api.gitProvider.test.mockReturnValueOnce(test.promise).mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: false, error: '401' });
    await render({ initialSection: 'integrations' });
    expect(providerRow('Home').textContent).toContain('Vault');

    await click(button(providerRow('Home'), 'Test'));
    expect(providerRow('Home').textContent).toContain('Testing...');
    await act(async () => test.resolve({ ok: true }));
    expect(providerRow('Home').textContent).toContain('OK');
    await click(button(providerRow('Hub'), 'Test'));
    expect(providerRow('Hub').textContent).toContain('Failed');
    await click(button(providerRow('Hub'), 'Test'));
    expect(providerRow('Hub').textContent).toContain('401');

    await click(providerRow('Home').querySelector<HTMLButtonElement>('.env-editor-btn--remove')!);
    expect(api.gitProvider.delete).toHaveBeenCalledWith('g1');
    expect(providerRow('Home')).toBeUndefined();
  });

  it('adds Gitea, GitHub and ADO providers', async () => {
    await render({ initialSection: 'integrations' });
    await click(button(view.container, 'Add Provider'));
    expect(text()).toContain('read:repository');
    expect(addSave().disabled).toBe(true);
    await change(byId('-provider-name'), ' Gitea ');
    await change(byId('-provider-base-url'), 'https://gitea.invalid');
    await change(byId('-provider-token'), ' tok ');
    await click(addSave());
    expect(api.gitProvider.create).toHaveBeenLastCalledWith({
      name: 'Gitea', type: 'gitea', baseUrl: 'https://gitea.invalid', organization: undefined, defaultProject: undefined, token: 'tok',
    });

    await click(button(view.container, 'Add Provider'));
    await change(byId<HTMLSelectElement>('-provider-type'), 'github');
    expect(byId('-provider-base-url').placeholder).toBe('Default: https://api.github.com');
    expect(text()).toContain('Fine-grained PAT');
    await change(byId('-provider-name'), 'Hub');
    await change(byId('-provider-token'), 'ghp');
    await click(addSave());
    expect(api.gitProvider.create).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'github', baseUrl: 'https://api.github.com' }));

    await click(button(view.container, 'Add Provider'));
    await change(byId<HTMLSelectElement>('-provider-type'), 'ado');
    expect(text()).toContain('Project and Team (Read)');
    await change(byId('-provider-name'), 'Work');
    await change(byId('-provider-token'), 'pat');
    expect(addSave().disabled).toBe(true);
    await change(byId('-provider-organization'), ' org ');
    await change(byId('provider-default-project'), ' Proj ');
    await click(addSave());
    expect(api.gitProvider.create).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'ado', baseUrl: 'https://dev.azure.com', organization: 'org', defaultProject: 'Proj',
    }));

    await click(button(view.container, 'Add Provider'));
    await change(byId<HTMLSelectElement>('-provider-type'), 'ado');
    await change(byId('-provider-name'), 'Work2');
    await change(byId('-provider-organization'), 'org');
    await change(byId('-provider-token'), 'pat');
    api.gitProvider.create.mockRejectedValueOnce(new Error('dup'));
    await click(addSave());
    expect(byId('-provider-name').value).toBe('Work2');
    await click(addSave());
    expect(api.gitProvider.create).toHaveBeenLastCalledWith(expect.objectContaining({ defaultProject: undefined }));
    await click(button(view.container, 'Add Provider'));
    await change(byId('-provider-name'), 'Temp');
    await click([...view.container.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Cancel' && !b.closest('.dialog-footer'))!);
    expect(byId('-provider-name')).toBeNull();
  });

  it('stores provider tokens in Vault or uses picked references', async () => {
    api.vault.status.mockResolvedValue({ enabled: true, loggedIn: true, identity: 'oidc-max' });
    api.vault.getConfig.mockResolvedValue({ enabled: true, addr: '', role: '', mount: 'kv', namespace: '' });
    await render({ initialSection: 'integrations' });
    await click(button(view.container, 'Add Provider'));
    await change(byId('-provider-name'), 'Home Gitea');
    await change(byId('-provider-base-url'), 'https://gitea.invalid');

    await click(button(view.container, 'Browse Vault'));
    await click(button(view.container, 'close picker'));
    await click(button(view.container, 'Browse Vault'));
    await click(button(view.container, 'pick vault ref'));
    expect(byId('-provider-token').value).toBe('vault://kv/max/git#token');
    expect(byId('-provider-token').type).toBe('text');
    expect(text()).toContain('Resolved from Vault on each request.');
    await click(button(view.container, 'Clear'));
    expect(byId('-provider-token').value).toBe('');

    await change(byId('-provider-token'), 'vault://kv/manual#t');
    await click(addSave());
    expect(api.vault.writeSecret).not.toHaveBeenCalled();
    expect(api.gitProvider.create).toHaveBeenLastCalledWith(expect.objectContaining({ token: 'vault://kv/manual#t' }));

    await click(button(view.container, 'Add Provider'));
    await change(byId('-provider-name'), 'Second');
    await change(byId('-provider-base-url'), 'https://gitea.invalid');
    await change(byId('-provider-token'), 'plain');
    await click(checkbox('Store in Vault'));
    const vaultPath = $<HTMLInputElement>('input[aria-label="Vault path for provider token"]');
    expect(vaultPath.value).toBe('vault://kv/max/tether/git/second#token');
    api.vault.writeSecret.mockRejectedValueOnce(new Error('denied')).mockRejectedValueOnce('flat');
    await click(addSave());
    expect(text()).toContain('Failed to write to Vault: denied');
    await click(addSave());
    expect(text()).toContain('Failed to write to Vault: flat');
    await change(vaultPath, 'vault://kv/custom#token');
    await click(addSave());
    expect(api.vault.writeSecret).toHaveBeenLastCalledWith('vault://kv/custom#token', 'plain');
    expect(api.gitProvider.create).toHaveBeenLastCalledWith(expect.objectContaining({ token: 'vault://kv/custom#token' }));
  });

  it('lists and revokes trusted SSH hosts', async () => {
    const hosts: KnownHostInfo[] = [
      { id: 'k1', hostKey: 'vm:22', keyHash: 'A'.repeat(64), keyType: 'ed25519', trustedAt: '2026-01-01T00:00:00Z', firstSeen: '' },
      { id: 'k2', hostKey: 'box:22', keyHash: 'SHA256:abcdefghijklmnopqrstuvwxyz', keyType: 'rsa', trustedAt: '2026-01-01T00:00:00Z', firstSeen: '' },
      { id: 'k3', hostKey: 'pi:22', keyHash: 'zyxwvutsrqponmlkjihgf', keyType: 'rsa', trustedAt: '2026-01-01T00:00:00Z', firstSeen: '' },
    ];
    api.knownHosts.list.mockResolvedValueOnce(hosts).mockResolvedValueOnce(hosts.slice(1)).mockRejectedValueOnce(new Error('x'));
    await render({ initialSection: 'integrations' });
    const fingerprints = [...view.container.querySelectorAll<HTMLElement>('.known-host-fingerprint')].map(f => f.title);
    expect(fingerprints).toEqual([`legacy-sha256-hex:${'a'.repeat(64)}`, 'SHA256:abcdefghijklmnopqrstuvwxyz', 'SHA256:zyxwvutsrqponmlkjihgf']);
    await click(view.container.querySelector<HTMLButtonElement>('.known-host-revoke')!);
    expect(api.knownHosts.delete).toHaveBeenCalledWith('k1');
    expect(view.container.querySelectorAll('.known-host-row')).toHaveLength(2);
    await click(view.container.querySelector<HTMLButtonElement>('.known-host-revoke')!);
    expect(text()).toContain('No trusted hosts yet.');
  });

  it('configures Vault and handles login, logout, cancel and migration', async () => {
    api.vault.login.mockRejectedValueOnce(new Error('popup closed')).mockRejectedValueOnce('flat').mockResolvedValue({ enabled: true, loggedIn: true });
    api.vault.cancelLogin.mockRejectedValueOnce('cancel failed');
    api.vault.getConfig.mockResolvedValue({ enabled: false, addr: '', role: '', mount: 'secret' });
    await render({ initialSection: 'integrations' });
    expect($('.mock-vault-login')).toBeNull();
    await click(checkbox('Enable Vault integration'));
    expect($('.mock-vault-login').dataset.canLogin).toBe('false');
    expect(byId('-vault-namespace').value).toBe('');
    await change(byId('-vault-address'), 'https://vault.invalid');
    await change(byId('-vault-role'), 'tether');
    await change(byId('-vault-mount'), 'kv');
    await change(byId('-vault-namespace'), 'team');
    expect($('.mock-vault-login').dataset.canLogin).toBe('true');

    await click(button(view.container, 'onLogin'));
    expect(api.vault.setConfig).toHaveBeenLastCalledWith({ enabled: true, addr: 'https://vault.invalid', role: 'tether', mount: 'kv', namespace: 'team' });
    expect(text()).toContain('popup closed');
    await click(button(view.container, 'onLogin'));
    expect(text()).toContain('flat');
    await click(button(view.container, 'onLogin'));
    expect(api.vault.login).toHaveBeenCalledTimes(3);

    await click(button(view.container, 'onCancelLogin'));
    expect(text()).toContain('cancel failed');
    await click(button(view.container, 'onCancelLogin'));

    await click(button(view.container, 'onLogout'));
    expect(api.vault.logout).toHaveBeenCalled();
    expect(api.vault.status).toHaveBeenCalledTimes(2);

    await click(button(view.container, 'onMigrate'));
    await click(button(view.container, 'close migrate'));
    expect([...view.container.querySelectorAll('button')].some(b => b.textContent === 'close migrate')).toBe(false);
  });
});

describe('usage section', () => {
  it('saves usage toggles and budgets', async () => {
    await render({ initialSection: 'usage' });
    await click(checkbox('Show per-CLI tool breakdown'));
    await click(checkbox('Show usage quota in sidebar'));
    await click(checkbox('Show per-session cost strip'));
    await click(checkbox('Show global usage in sidebar'));
    expect(checkbox('Show per-CLI tool breakdown').disabled).toBe(true);
    const [daily, weekly] = [...view.container.querySelectorAll<HTMLInputElement>('.settings-inline-fields input')];
    await change(daily, '3.5');
    await change(weekly, '10');
    await click(footer('Save'));
    expect(savedConfig()).toMatchObject({
      cliToolBreakdownEnabled: 'true', quotaEnabled: 'false', usageStripEnabled: 'false', globalUsageEnabled: 'false',
      'usageBudget.dailyUsd': '3.5', 'usageBudget.weeklyUsd': '10',
    });
  });

  it('reports export results', async () => {
    const pending = deferred<{ ok: boolean; filePath?: string; sessionCount?: number; error?: string }>();
    api.usage.export
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ ok: true, filePath: 'usage.json', sessionCount: 3 })
      .mockResolvedValueOnce({ ok: true, filePath: 'usage.csv' })
      .mockResolvedValueOnce({ ok: false, error: 'locked' })
      .mockResolvedValueOnce({ ok: false })
      .mockRejectedValueOnce(new Error('ipc gone'))
      .mockRejectedValueOnce('flat');
    await render({ initialSection: 'usage' });

    await click(button(view.container, 'Export as CSV…'));
    expect(button(view.container, 'Exporting…').disabled).toBe(true);
    expect(button(view.container, 'Export as JSON…').disabled).toBe(true);
    await act(async () => pending.resolve({ ok: true, filePath: 'usage.csv', sessionCount: 1 }));
    expect(text()).toContain('Exported 1 session to usage.csv');

    await click(button(view.container, 'Export as JSON…'));
    expect(text()).toContain('Exported 3 sessions to usage.json');
    await click(button(view.container, 'Export as CSV…'));
    expect(text()).toContain('Exported 0 sessions to usage.csv');
    await click(button(view.container, 'Export as CSV…'));
    expect(text()).toContain('Export failed: locked');
    await click(button(view.container, 'Export as CSV…'));
    expect(text()).not.toContain('Export failed');
    await click(button(view.container, 'Export as CSV…'));
    expect(text()).toContain('Export failed: ipc gone');
    await click(button(view.container, 'Export as JSON…'));
    expect(text()).toContain('Export failed: flat');
  });
});
