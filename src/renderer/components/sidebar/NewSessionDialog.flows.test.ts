// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { CoderWorkspace, CreateSessionOptions, EnvironmentInfo, GitProviderInfo, GitRepoInfo, LaunchProfileInfo } from '../../../shared/types';
import type { ProjectLaunch } from '../../../shared/project-launches';
import type { RecentProject } from '../../utils/recent-projects';
import { button, change, click, createView, deferred } from '../visibility.test-helper';
import { NewSessionDialog } from './NewSessionDialog';

vi.mock('../EnvVarEditor', () => ({ EnvVarEditor: () => null }));
vi.mock('../HelpAnchor', () => ({ HelpAnchor: () => null }));
vi.mock('./ResumeChatDialog', () => ({
  ResumeChatDialog: ({ onPick, onClose }: { onPick: (id: string) => void; onClose: () => void }) => React.createElement('div', { className: 'mock-resume' },
    React.createElement('button', { onClick: () => onPick('tool-1') }, 'pick'),
    React.createElement('button', { onClick: onClose }, 'close resume')),
}));

const REPOS_ROOT = String.raw`C:\repos`;

function env(id: string, type: EnvironmentInfo['type'], config: Record<string, unknown> = {}): EnvironmentInfo {
  return { id, name: id.toUpperCase(), type, config, envVars: {}, sessionCount: 0 };
}
const LOCAL = env('local', 'local');
const SSH = env('ssh', 'ssh', { host: 'vm', defaultDir: '~/repos' });
const CODER = env('coder', 'coder');

function provider(id: string, type: GitProviderInfo['type'], extra: Partial<GitProviderInfo> = {}): GitProviderInfo {
  return { id, name: id, type, baseUrl: `https://${id}.invalid`, hasToken: true, ...extra };
}
const REPO: GitRepoInfo = { fullName: 'team/app', cloneUrl: 'https://g1.invalid/team/app.git', description: 'An app', defaultBranch: 'main', isPrivate: true };

let view: ReturnType<typeof createView>;
let api: ReturnType<typeof makeApi>;
let config: Record<string, string | null>;
let cloneProgress: ((info: unknown) => void) | null;
let createProgress: ((line: string) => void) | null;

function makeApi() {
  return {
    config: {
      get: vi.fn(async (key: string) => config[key] ?? null),
      set: vi.fn().mockResolvedValue(undefined),
      getDefaultEnvVars: vi.fn().mockResolvedValue({ APP: '1' }),
      getDefaultCliFlagsPerTool: vi.fn().mockResolvedValue({}),
    },
    scanReposDir: vi.fn().mockResolvedValue([]),
    gitProvider: {
      list: vi.fn().mockResolvedValue([]),
      listRepos: vi.fn().mockResolvedValue([]),
      listProjects: vi.fn().mockResolvedValue([]),
      createRepo: vi.fn().mockResolvedValue({ cloneUrl: 'https://g1.invalid/me/fresh.git' }),
    },
    vault: { status: vi.fn().mockResolvedValue({ loggedIn: true }) },
    git: {
      isRepo: vi.fn().mockResolvedValue(false),
      onCloneProgress: vi.fn((cb: (info: unknown) => void) => { cloneProgress = cb; return () => {}; }),
      worktreeAdd: vi.fn(async ({ worktreePath }: { worktreePath: string }) => worktreePath),
      worktreeRemove: vi.fn().mockResolvedValue(undefined),
      createFolder: vi.fn(async (path: string) => path),
      clone: vi.fn(async (_url: string, dest: string) => dest),
      remoteAdd: vi.fn().mockResolvedValue(undefined),
    },
    coder: {
      listWorkspaces: vi.fn().mockResolvedValue([{ name: 'ws1', owner: 'max', status: 'running' }] as CoderWorkspace[]),
      listTemplates: vi.fn().mockResolvedValue([]),
      getTemplateParams: vi.fn().mockResolvedValue([]),
      onCreateProgress: vi.fn((cb: (line: string) => void) => { createProgress = cb; return () => {}; }),
      createWorkspace: vi.fn(),
    },
    dialog: { openDirectory: vi.fn().mockResolvedValue(null) },
  };
}

beforeEach(() => {
  view = createView();
  config = { reposRoot: REPOS_ROOT };
  cloneProgress = null;
  createProgress = null;
  api = makeApi();
  vi.stubGlobal('electronAPI', api);
});
afterEach(async () => {
  await view.dispose();
  vi.unstubAllGlobals();
});

interface RenderOptions {
  environments?: EnvironmentInfo[];
  profiles?: LaunchProfileInfo[];
  initialEnvId?: string;
  initialDirectory?: string;
  onCreate?: Mock<(request: CreateSessionOptions) => Promise<boolean>>;
  isOpen?: boolean;
  launches?: ProjectLaunch[];
  recentFolders?: RecentProject[];
  onStartAgain?: (launch: ProjectLaunch, label: string) => void;
}

async function render(options: RenderOptions = {}) {
  const onCreate = options.onCreate ?? vi.fn<(request: CreateSessionOptions) => Promise<boolean>>().mockResolvedValue(true);
  const onClose = vi.fn();
  const onCreateAlwaysOn = vi.fn().mockResolvedValue(true);
  await view.render(React.createElement(NewSessionDialog, {
    isOpen: options.isOpen ?? true,
    environments: options.environments ?? [LOCAL],
    profiles: options.profiles ?? [],
    onClose,
    onCreate,
    onCreateAlwaysOn,
    initialEnvId: options.initialEnvId,
    initialDirectory: options.initialDirectory,
    launches: options.launches,
    recentFolders: options.recentFolders,
    onStartAgain: options.onStartAgain,
  }));
  return { onCreate, onCreateAlwaysOn, onClose };
}

const $ = <T extends Element = HTMLElement>(selector: string) => view.container.querySelector<T & HTMLElement>(selector);
const byId = <T extends HTMLElement = HTMLInputElement>(suffix: string) => view.container.querySelector<T>(`[id$="${suffix}"]`)!;
const primary = () => $<HTMLButtonElement>('.dialog-footer .form-btn--primary')! as HTMLButtonElement;
const text = () => view.container.textContent ?? '';
const tabs = () => [...view.container.querySelectorAll('.source-tab')].map(t => t.textContent);
const checkbox = (label: string) => [...view.container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
  .find(box => box.parentElement?.textContent?.includes(label))!;
async function openTab(name: string) {
  await click([...view.container.querySelectorAll<HTMLButtonElement>('.source-tab')].find(b => b.textContent === name)!);
}
async function key(target: EventTarget, keyName: string) {
  await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true })); });
}
async function waitForDebounce() {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 320)); });
}

describe('always on', () => {
  const nameBox = () => byId('-always-on-name');
  const directory = () => $<HTMLInputElement>('#new-session-directory')!;

  it('starts from the repos folder with a name filled in and no repo picker', async () => {
    api.scanReposDir.mockResolvedValue([`${REPOS_ROOT}\\app`]);
    const { onCreate, onCreateAlwaysOn, onClose } = await render();
    expect(text()).toContain('Quick Pick');
    await click(checkbox('Always on'));
    expect(text()).not.toContain('Quick Pick');
    expect($('#new-session-label')).toBeNull();
    expect(directory().value).toBe(REPOS_ROOT);
    expect(nameBox().value).toBe('pc-worker');
    expect(text()).toContain('It does nothing until you open it and type.');
    await click(checkbox('message this one'));
    expect(text()).toContain('They reach it as pc-worker.');
    expect(text()).toContain('or another session messages it.');
    expect(text()).toContain('Copy handoff instructions');
    await click(primary());
    expect(onCreate).not.toHaveBeenCalled();
    expect(onCreateAlwaysOn).toHaveBeenCalledWith({
      name: 'pc-worker', reachable: true, launch: expect.objectContaining({ workingDir: REPOS_ROOT, cliTool: 'claude' }),
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('says that only Claude Code can be messaged', async () => {
    config.defaultCliTool = 'codex';
    await render();
    await click(checkbox('Always on'));
    expect(checkbox('message this one')).toBeUndefined();
    expect(text()).toContain('Other sessions can only message Claude Code.');
  });

  it('keeps a folder that was already picked, and undoes only its own change', async () => {
    await render({ initialDirectory: 'C:\\other\\tether' });
    await click(checkbox('Always on'));
    expect(directory().value).toBe('C:\\other\\tether');
    expect(nameBox().value).toBe('tether-worker');
    await click(checkbox('Always on'));
    expect(directory().value).toBe('C:\\other\\tether');

    await view.dispose();
    view = createView();
    await render();
    await click(checkbox('Always on'));
    await click(checkbox('Always on'));
    expect(directory().value).toBe('');
  });
});

describe('lifecycle', () => {
  it('renders nothing while closed', async () => {
    await render({ isOpen: false });
    expect(view.container.innerHTML).toBe('');
    expect(api.config.get).not.toHaveBeenCalled();
  });

  it('closes from the close button, Cancel and Escape', async () => {
    const { onClose } = await render();
    await click($('.dialog-close')!);
    await click(button(view.container, 'Cancel'));
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('applies the saved default CLI tool and custom binary', async () => {
    config.defaultCliTool = 'custom';
    config.defaultCustomCliBinary = '  my-cli  ';
    const { onCreate } = await render({ initialDirectory: String.raw`C:\work` });
    expect(byId<HTMLSelectElement>('new-session-cli').value).toBe('custom');
    expect(byId('-binary').value).toBe('my-cli');
    await change(byId('-binary'), 'other-cli');
    await click(primary());
    expect(onCreate.mock.calls[0][0]).toMatchObject({ cliTool: 'custom', customCliBinary: 'other-cli', workingDir: String.raw`C:\work` });
  });

  it('ignores an unknown saved CLI tool and tolerates config failures', async () => {
    config.defaultCliTool = 'nope';
    api.config.getDefaultEnvVars.mockRejectedValue(new Error('x'));
    api.config.getDefaultCliFlagsPerTool.mockResolvedValue(null);
    api.vault.status.mockRejectedValue(new Error('x'));
    api.gitProvider.list.mockRejectedValue(new Error('x'));
    await render();
    expect(byId<HTMLSelectElement>('new-session-cli').value).toBe('claude');
  });
});

describe('local tab', () => {
  it('picks repos, browses, and saves a new repos directory', async () => {
    api.scanReposDir.mockResolvedValue([String.raw`C:\repos\alpha`, String.raw`C:\repos\beta`]);
    api.dialog.openDirectory.mockResolvedValueOnce(String.raw`C:\picked`).mockResolvedValueOnce(null);
    await render();
    const directory = byId('new-session-directory');

    await click(button(view.container, 'beta'));
    expect(directory.value).toBe(String.raw`C:\repos\beta`);
    expect(button(view.container, 'beta').getAttribute('aria-pressed')).toBe('true');

    await click(button(view.container, 'Browse'));
    expect(directory.value).toBe(String.raw`C:\picked`);
    await click(button(view.container, 'Browse'));
    expect(directory.value).toBe(String.raw`C:\picked`);

    await click(button(view.container, String.raw`Change repos directory (C:\repos)`));
    const rootInput = $<HTMLInputElement>('input[aria-label="Repos directory"]')! as HTMLInputElement;
    expect(rootInput.value).toBe(REPOS_ROOT);
    await change(rootInput, 'D:/code');
    api.scanReposDir.mockResolvedValue(['D:/code/gamma']);
    await key(rootInput, 'Enter');
    expect(api.config.set).toHaveBeenCalledWith('reposRoot', 'D:/code');
    expect(button(view.container, 'gamma')).toBeDefined();
  });

  it('offers to set a repos directory when none is saved', async () => {
    config.reposRoot = null;
    await render();
    await click(button(view.container, 'Set repos directory for quick pick...'));
    const rootInput = $<HTMLInputElement>('input[aria-label="Repos directory"]')! as HTMLInputElement;
    await click(button(view.container, 'Save'));
    expect(api.config.set).not.toHaveBeenCalled();
    expect($('input[aria-label="Repos directory"]')).toBeNull();
    await click(button(view.container, 'Set repos directory for quick pick...'));
    await change($<HTMLInputElement>('input[aria-label="Repos directory"]')! as HTMLInputElement, '  /srv/repos  ');
    await click(button(view.container, 'Save'));
    expect(api.config.set).toHaveBeenCalledWith('reposRoot', '/srv/repos');
    expect(api.scanReposDir).toHaveBeenCalledWith('/srv/repos');
    expect(rootInput.isConnected).toBe(false);
  });

  it('manages default, profile and custom CLI flags', async () => {
    api.config.getDefaultCliFlagsPerTool.mockResolvedValue({ claude: ['--verbose'] });
    const profiles: LaunchProfileInfo[] = [
      { id: 'fast', name: 'Fast', envVars: { A: '1' }, cliFlagsPerTool: { claude: ['--fast'] }, cliFlags: [], isDefault: true },
      { id: 'legacy', name: 'Legacy', envVars: {}, cliFlags: ['--legacy'], isDefault: false },
    ];
    const { onCreate } = await render({ profiles, initialDirectory: String.raw`C:\work` });
    expect(button(view.container, 'Fast').getAttribute('aria-pressed')).toBe('true');
    expect(text()).toContain('(1 from defaults)');
    expect(text()).toContain('(2 inherited)');
    expect(text()).toContain('--fast');

    await click(checkbox('--verbose'));
    await click(checkbox('--fast'));
    await click(checkbox('--fast'));

    const flagInput = $<HTMLInputElement>('input[aria-label="Additional CLI flag"]')! as HTMLInputElement;
    await change(flagInput, ' --model opus ');
    await key(flagInput, 'Enter');
    await change(flagInput, '--model opus');
    await key(flagInput, 'Enter');
    expect(flagInput.value).toBe('--model opus');
    await change(flagInput, '--debug');
    await click(button(view.container, 'Add'));
    await change(flagInput, '--debug');
    await click(button(view.container, 'Add'));
    await change(flagInput, '--gone');
    await click(button(view.container, 'Add'));
    const removeGone = [...view.container.querySelectorAll('.cli-flag-custom')]
      .find(row => row.textContent?.includes('--gone'))!.querySelector('button')!;
    await click(removeGone);

    await click(primary());
    expect(onCreate.mock.calls[0][0]).toMatchObject({
      profileId: 'fast',
      cliArgs: ['--model opus', '--debug'],
      disabledInheritedFlags: ['--verbose'],
    });

    await click(button(view.container, 'Legacy'));
    expect(text()).toContain('--legacy');
    await click(button(view.container, 'None'));
    expect(button(view.container, 'None').getAttribute('aria-pressed')).toBe('true');
    expect(text()).not.toContain('From profile');

    await change(byId<HTMLSelectElement>('new-session-cli'), 'codex');
    expect(text()).not.toContain('from defaults');
  });

  it('creates with Enter from a text field but not from buttons or repeats', async () => {
    const { onCreate } = await render();
    const label = byId('new-session-label');
    await key(label, 'Enter');
    expect(onCreate).not.toHaveBeenCalled();
    await change(byId('new-session-directory'), String.raw`C:\work`);
    await change(label, ' Work ');
    await key(button(view.container, 'Browse'), 'Enter');
    await act(async () => { label.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true })); });
    await key(label, 'a');
    expect(onCreate).not.toHaveBeenCalled();
    await key(label, 'Enter');
    expect(onCreate.mock.calls[0][0]).toMatchObject({ workingDir: String.raw`C:\work`, label: 'Work' });
  });

  it('resumes a previous conversation through the picker', async () => {
    const { onCreate } = await render({ initialDirectory: String.raw`C:\work` });
    await click(button(view.container, 'Resume conversation'));
    expect($('.dialog-overlay')!.getAttribute('aria-hidden')).toBe('true');
    await click(button(view.container, 'close resume'));
    expect($('.mock-resume')).toBeNull();
    await click(button(view.container, 'Resume conversation'));
    await click(button(view.container, 'pick'));
    expect(onCreate.mock.calls[0][0]).toMatchObject({ resumeToolSessionId: 'tool-1', workingDir: String.raw`C:\work` });
  });

  it('hides the resume picker when it is turned off', async () => {
    config.enableResumePicker = 'false';
    await render({ initialDirectory: String.raw`C:\work` });
    expect(view.container.querySelector('.dialog-footer-secondary')).toBeNull();
  });

  it('derives POSIX worktree paths, honours manual edits and reports failures', async () => {
    api.git.isRepo.mockResolvedValue(true);
    await render({ initialDirectory: '/home/me/app/' });
    await click(checkbox('Create as new git worktree'));
    expect(button(view.container, 'Resume conversation').disabled).toBe(true);

    await click(primary());
    expect(text()).toContain('Branch name and path are required.');

    await change(byId('-branch'), 'feat/a/b');
    expect(byId('-worktree-path').value).toBe('/home/me/app-feat-a-b');
    await change(byId('-worktree-path'), '/tmp-free/custom');
    await change(byId('-branch'), 'feat/c');
    expect(byId('-worktree-path').value).toBe('/tmp-free/custom');

    api.git.worktreeAdd.mockRejectedValueOnce('branch exists');
    await click(primary());
    expect(text()).toContain('branch exists');
    expect(primary().textContent).toBe('Create session');
  });

  it('treats a failed repo check as a plain directory', async () => {
    api.git.isRepo.mockRejectedValue(new Error('git missing'));
    await render({ initialDirectory: String.raw`C:\work` });
    expect(text()).not.toContain('Create as new git worktree');
  });
});

describe('environments', () => {
  it('switches to SSH, fills its default directory and drops local-only options', async () => {
    const { onCreate } = await render({ environments: [LOCAL, SSH] });
    expect(tabs()).toContain('New folder');
    await openTab('New folder');
    await change(byId<HTMLSelectElement>('new-session-environment'), 'ssh');
    expect(tabs()).toEqual(['Existing directory', 'Clone URL']);
    expect(byId('new-session-directory').value).toBe('~/repos');
    expect(text()).toContain('on root@vm');
    expect(view.container.querySelector('.dialog-footer-secondary')).toBeNull();
    expect([...view.container.querySelectorAll('button')].some(b => b.textContent === 'Browse')).toBe(false);
    await click(primary());
    expect(onCreate.mock.calls[0][0]).toMatchObject({ environmentId: 'ssh', workingDir: '~/repos' });
  });

  it('browses a used SSH machine at once and offers to start the folder like last time', async () => {
    const list = vi.fn(async (_environment: string, _workspace: string, folder: string) => folder === '~/repos'
      ? { home: '/home/me', path: '/home/me/repos', folders: [{ name: 'app', isRepo: true }] } : null);
    vi.stubGlobal('electronAPI', { ...api, homeDir: '/', remoteFolders: { list } });
    const launch = { environmentId: 'ssh', workingDir: '~/repos/app', cliTool: 'codex' as const, launchSnapshotId: 'snap', lastUsedAt: '' };
    const onStartAgain = vi.fn();
    const { onClose, onCreate } = await render({
      environments: [LOCAL, SSH], initialEnvId: 'ssh', launches: [launch], recentFolders: [{ environmentId: 'local', workingDir: '/elsewhere' }], onStartAgain,
    });
    await vi.waitFor(() => expect(view.container.querySelectorAll('.folder-picker-row')).toHaveLength(2));
    expect(view.container.querySelector('.folder-picker-recent')?.textContent).toBe('Recent hereapp');
    expect(view.container.querySelector('.start-again')).toBeNull();

    await click(view.container.querySelectorAll<HTMLButtonElement>('.folder-picker-row')[1]);
    expect(view.container.querySelector<HTMLInputElement>('#new-session-directory')!.value).toBe('~/repos/app');
    expect(view.container.querySelector('.start-again')?.textContent).toBe('Codex CLI, same settings as last timeStart');
    await click(button(view.container, 'Start'));
    expect(onStartAgain).toHaveBeenCalledWith(launch, '');
    expect(onClose).toHaveBeenCalled();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('starts in a folder of a Coder workspace without waking it up to look', async () => {
    const list = vi.fn();
    vi.stubGlobal('electronAPI', { ...api, homeDir: '/', remoteFolders: { list } });
    const { onCreate } = await render({ environments: [CODER], recentFolders: [{ environmentId: 'coder', workingDir: 'ws1::~/app' }, { environmentId: 'coder', workingDir: 'ws2::~/x' }] });
    await change(view.container.querySelector<HTMLSelectElement>('select[id$="-workspace"]')!, 'ws1');
    expect(view.container.querySelector('.folder-picker-recent')?.textContent).toBe('Recent hereapp');
    await click(button(view.container, 'app'));
    expect(list).not.toHaveBeenCalled();
    expect(view.container.querySelector<HTMLSelectElement>('select[id$="-workspace"]')!.value).toBe('ws1');
    await click(button(view.container, 'Create session'));
    expect(onCreate.mock.calls[0][0]).toMatchObject({ workingDir: 'ws1::~/app', environmentId: 'coder' });
  });

  it('honours the requested initial environment', async () => {
    await render({ environments: [LOCAL, env('ssh2', 'ssh', { host: 'box', username: 'max' })], initialEnvId: 'ssh2' });
    expect(byId<HTMLSelectElement>('new-session-environment').value).toBe('ssh2');
    expect(text()).toContain('on max@box');
  });
});

describe('Coder workspaces', () => {
  it('lists workspaces, refreshes and starts a session in one', async () => {
    const { onCreate } = await render({ environments: [CODER] });
    expect(tabs()).toEqual(['Workspace', 'Clone URL']);
    expect(api.coder.listWorkspaces).toHaveBeenCalledWith('coder');
    expect(text()).toContain('Workspace must be running');
    const select = byId<HTMLSelectElement>('-workspace');
    expect(select.options[1].textContent).toBe('max/ws1 (running)');
    await change(select, 'ws1');

    api.coder.listWorkspaces.mockRejectedValueOnce(new Error('coder down'));
    await click(button(view.container, 'Refresh'));
    expect(text()).toContain('coder down');
    expect(byId<HTMLSelectElement>('-workspace').options[0].textContent).toBe('No workspaces found');

    api.coder.listWorkspaces.mockRejectedValueOnce('plain');
    await click(button(view.container, 'Refresh'));
    expect(text()).toContain('plain');

    await click(button(view.container, 'Refresh'));
    await change(byId<HTMLSelectElement>('-workspace'), 'ws1');
    await click(primary());
    expect(onCreate.mock.calls[0][0]).toMatchObject({ environmentId: 'coder', workingDir: 'ws1' });
  });

  it('shows workspaces loading', async () => {
    const list = deferred<CoderWorkspace[]>();
    api.coder.listWorkspaces.mockReturnValue(list.promise);
    await render({ environments: [CODER] });
    expect(byId<HTMLSelectElement>('-workspace').options[0].textContent).toBe('Loading workspaces...');
    await act(async () => list.resolve([]));
  });

  it('creates a workspace from a template with parameters', async () => {
    api.coder.listTemplates.mockResolvedValue([
      { name: 'tpl', displayName: 'Dev', description: 'Default box', activeVersionId: 'v1' },
      { name: 'bare', displayName: 'Bare', description: '', activeVersionId: '' },
    ]);
    api.coder.getTemplateParams.mockResolvedValue([
      { name: 'region', displayName: 'Region', description: 'Where it runs', type: 'string', defaultValue: 'us', required: false, options: [{ name: 'US', value: 'us' }, { name: 'EU', value: 'eu' }] },
      { name: 'size', displayName: 'Size', description: '', type: 'string', defaultValue: '', required: true, options: [] },
    ]);
    const creation = deferred<CoderWorkspace>();
    api.coder.createWorkspace.mockReturnValue(creation.promise);
    await render({ environments: [CODER] });

    await click(button(view.container, '+ New'));
    expect(api.coder.listTemplates).toHaveBeenCalledWith('coder');
    const template = byId<HTMLSelectElement>('-template');
    expect(template.options[1].textContent).toBe('Dev \u2014 Default box');
    expect(template.options[2].textContent).toBe('Bare');

    await change(template, 'bare');
    expect(api.coder.getTemplateParams).not.toHaveBeenCalled();
    await change(template, 'tpl');
    expect(api.coder.getTemplateParams).toHaveBeenCalledWith('coder', 'v1');
    expect(text()).toContain('Region (optional)');
    expect(text()).toContain('Where it runs');
    const region = byId<HTMLSelectElement>('-param-region');
    expect(region.options[0].textContent).toBe('None');
    await change(region, 'eu');

    await change(byId('-name'), 'Bad Name');
    expect(text()).toContain('Lowercase letters, numbers, and hyphens only');
    expect(button(view.container, 'Create Workspace').disabled).toBe(true);
    await change(byId('-name'), 'good-ws');
    await change(byId('-param-size'), 'large');

    await click(button(view.container, 'Create Workspace'));
    expect(button(view.container, 'Creating...').disabled).toBe(true);
    expect(text()).toContain('Starting...');
    await act(async () => createProgress!('building image'));
    expect(text()).toContain('building image');
    await act(async () => creation.resolve({ name: 'good-ws', owner: 'max', status: 'starting' }));

    expect(api.coder.createWorkspace).toHaveBeenCalledWith({
      environmentId: 'coder', templateName: 'tpl', workspaceName: 'good-ws', parameters: { region: 'eu', size: 'large' },
    });
    expect(byId<HTMLSelectElement>('-template')).toBeNull();
    expect(byId<HTMLSelectElement>('-workspace').value).toBe('good-ws');
  });

  it('reports template and creation failures and can be cancelled', async () => {
    api.coder.listTemplates.mockRejectedValueOnce(new Error('no templates'));
    await render({ environments: [CODER] });
    await click(button(view.container, '+ New'));
    expect(byId<HTMLSelectElement>('-template').options).toHaveLength(1);
    await click(button(view.container, 'Cancel'));
    expect(byId<HTMLSelectElement>('-template')).toBeNull();

    api.coder.listTemplates.mockResolvedValue([{ name: 'tpl', displayName: 'Dev', description: '', activeVersionId: 'v1' }]);
    api.coder.getTemplateParams.mockRejectedValueOnce(new Error('params failed'));
    await click(button(view.container, '+ New'));
    await change(byId<HTMLSelectElement>('-template'), 'tpl');
    await change(byId('-name'), 'ws-two');
    api.coder.createWorkspace.mockRejectedValueOnce(new Error('quota exceeded'));
    await click(button(view.container, 'Create Workspace'));
    expect(text()).toContain('quota exceeded');
    api.coder.createWorkspace.mockRejectedValueOnce('raw');
    await click(button(view.container, 'Create Workspace'));
    expect(text()).toContain('raw');
    await change(byId<HTMLSelectElement>('-template'), '');
    expect(button(view.container, 'Create Workspace').disabled).toBe(true);
  });

  it('clones into a workspace path', async () => {
    const { onCreate } = await render({ environments: [CODER] });
    await openTab('Clone URL');
    await change(byId('-git-url'), 'https://g1.invalid/team/repo.git');
    expect(primary().disabled).toBe(true);
    await change(byId<HTMLSelectElement>('-workspace'), 'ws1');
    await change(byId('-clone-path'), '~/src/');
    expect(text()).toContain('Will clone to ~/src/repo inside the workspace.');
    await change(byId('-clone-path'), '   ');
    expect(primary().disabled).toBe(true);
    expect(text()).toContain('Will clone to ~/repo');
    await change(byId('-clone-path'), '~/src');

    await click(button(view.container, 'Refresh'));
    expect(api.coder.listWorkspaces).toHaveBeenCalledTimes(2);
    await click(button(view.container, '+ New'));
    expect(byId<HTMLSelectElement>('-template')).not.toBeNull();

    await click(primary());
    expect(onCreate.mock.calls[0][0]).toMatchObject({ workingDir: 'ws1::~/src/repo', cloneUrl: 'https://g1.invalid/team/repo.git', label: 'repo' });
    expect(api.git.clone).not.toHaveBeenCalled();
  });

  it('clones a provider repo into a workspace', async () => {
    api.gitProvider.list.mockResolvedValue([provider('g1', 'github')]);
    api.gitProvider.listRepos.mockResolvedValue([REPO]);
    const { onCreate } = await render({ environments: [CODER] });
    await openTab('GitHub');
    await waitForDebounce();
    await click($('.repo-list-item')!);
    await change(byId<HTMLSelectElement>('-workspace'), 'ws1');
    expect(text()).toContain('Will clone to ~/app');
    await click(button(view.container, 'Refresh'));
    await click(primary());
    expect(onCreate.mock.calls[0][0]).toMatchObject({ workingDir: 'ws1::~/app', cloneUrl: REPO.cloneUrl });
  });
});

describe('clone URL tab', () => {
  it('browses for a destination and shows progress and errors', async () => {
    api.dialog.openDirectory.mockResolvedValueOnce('D:/clones').mockResolvedValueOnce(null);
    const clone = deferred<string>();
    api.git.clone.mockRejectedValueOnce(new Error('auth failed')).mockRejectedValueOnce('raw failure').mockReturnValueOnce(clone.promise);
    const { onCreate } = await render();
    await openTab('Clone URL');
    await change(byId('-git-url'), 'https://g1.invalid/team/repo.git');
    expect(byId('-label').placeholder).toBe('repo');
    expect(text()).toContain(String.raw`C:\repos\repo`);

    await click(button(view.container, 'Browse'));
    await click(button(view.container, 'Browse'));
    expect(byId('-destination').value).toBe('D:/clones');
    expect(text()).toContain('D:/clones/repo');

    await click(primary());
    expect($('.clone-error')!.textContent).toBe('auth failed');
    await click(primary());
    expect($('.clone-error')!.textContent).toBe('raw failure');

    await change(byId('-destination'), '  ');
    expect(primary().disabled).toBe(true);
    await change(byId('-destination'), 'D:/clones');

    await click(primary());
    expect(primary().textContent).toBe('Cloning...');
    await act(async () => cloneProgress!({ phase: 'receiving', percent: 40, message: 'Receiving objects' }));
    expect(text()).toContain('Receiving objects');
    expect($<HTMLElement>('.clone-progress-fill')!.style.width).toBe('40%');
    await act(async () => clone.resolve('D:/clones/repo'));
    expect(onCreate.mock.calls[0][0]).toMatchObject({ workingDir: 'D:/clones/repo', label: 'repo' });
  });

  it('needs a URL with a repo name', async () => {
    await render();
    await openTab('Clone URL');
    expect(primary().disabled).toBe(true);
    await change(byId('-git-url'), 'https://g1.invalid/');
    await click(primary());
    expect(api.git.clone).not.toHaveBeenCalled();
  });
});

describe('provider tabs', () => {
  const providers = [
    provider('g1', 'gitea'),
    provider('g2', 'gitea'),
    provider('a1', 'ado'),
    provider('h1', 'github'),
  ];

  it('searches, selects and clones a provider repo', async () => {
    api.gitProvider.list.mockResolvedValue(providers);
    api.gitProvider.listRepos.mockResolvedValue([REPO, { ...REPO, fullName: 'team/lib', cloneUrl: 'https://g1.invalid/team/lib.git', description: '', isPrivate: false }]);
    api.dialog.openDirectory.mockResolvedValueOnce('D:/x').mockResolvedValueOnce(null);
    const { onCreate } = await render();
    expect(tabs()).toEqual(['Existing directory', 'New folder', 'Clone URL', 'Gitea', 'ADO', 'GitHub']);

    await openTab('Gitea');
    expect($('.dialog')!.className).toContain('dialog--wide');
    expect(byId<HTMLSelectElement>('-provider').value).toBe('g1');
    expect(primary().disabled).toBe(true);
    await waitForDebounce();
    expect(api.gitProvider.listRepos).toHaveBeenCalledWith('g1', undefined);
    expect(text()).toContain('private');
    expect(text()).toContain('An app');

    const items = view.container.querySelectorAll<HTMLElement>('.repo-list-item');
    await key(items[1], 'Enter');
    expect(items[1].className).toContain('repo-list-item--selected');
    await click(items[0]);
    expect(byId('-label').placeholder).toBe('app');
    expect(text()).toContain(String.raw`C:\repos\app`);

    await click(button(view.container, 'Browse'));
    await click(button(view.container, 'Browse'));
    expect(text()).toContain('D:/x/app');

    await change(byId('-search'), 'app');
    await waitForDebounce();
    expect(api.gitProvider.listRepos).toHaveBeenLastCalledWith('g1', 'app');

    await change(byId<HTMLSelectElement>('-provider'), 'g2');
    await waitForDebounce();
    expect(api.gitProvider.listRepos).toHaveBeenLastCalledWith('g2', undefined);
    await click(view.container.querySelector<HTMLElement>('.repo-list-item')!);

    await click(primary());
    expect(api.git.clone).toHaveBeenCalledWith(REPO.cloneUrl, 'D:/x/app');
    expect(onCreate.mock.calls[0][0]).toMatchObject({ workingDir: 'D:/x/app', label: 'app' });
  });

  it('reports search failures and empty results', async () => {
    api.gitProvider.list.mockResolvedValue(providers);
    const first = deferred<GitRepoInfo[]>();
    api.gitProvider.listRepos.mockReturnValueOnce(first.promise).mockRejectedValueOnce('down').mockResolvedValue([]);
    await render();
    await openTab('ADO');
    await waitForDebounce();
    expect(text()).toContain('Loading...');
    await act(async () => first.reject(new Error('401')));
    expect($('.clone-error')!.textContent).toBe('401');
    expect(byId<HTMLSelectElement>('-provider')).toBeNull();

    await openTab('GitHub');
    await waitForDebounce();
    expect(api.gitProvider.listRepos).toHaveBeenLastCalledWith('h1', undefined);
    expect($('.clone-error')!.textContent).toBe('down');

    await openTab('Gitea');
    await waitForDebounce();
    expect(text()).toContain('No repos found');
  });

  it('shows clone progress and errors for a provider repo', async () => {
    api.gitProvider.list.mockResolvedValue([provider('h1', 'github')]);
    api.gitProvider.listRepos.mockResolvedValue([REPO]);
    const clone = deferred<string>();
    api.git.clone.mockReturnValueOnce(clone.promise);
    await render();
    await openTab('GitHub');
    await waitForDebounce();
    await click($('.repo-list-item')!);
    await click(primary());
    await act(async () => cloneProgress!({ phase: 'resolving', percent: 90, message: 'Resolving deltas' }));
    expect(text()).toContain('Resolving deltas');
    await act(async () => clone.reject(new Error('disk full')));
    expect($('.clone-error')!.textContent).toBe('disk full');
  });
});

describe('new folder tab', () => {
  async function openNewFolder(providers: GitProviderInfo[] = []) {
    api.gitProvider.list.mockResolvedValue(providers);
    const result = await render();
    await openTab('New folder');
    return result;
  }

  it('requires a repos directory first', async () => {
    config.reposRoot = null;
    await openNewFolder();
    expect(text()).toContain('Set it to continue');
    const rootInput = $<HTMLInputElement>('input[aria-label="Repos directory"]')! as HTMLInputElement;
    await change(rootInput, '/srv/repos');
    await key(rootInput, 'Enter');
    expect(api.config.set).toHaveBeenCalledWith('reposRoot', '/srv/repos');
    expect(byId('-folder')).not.toBeNull();
    expect(text()).toContain('Change repos directory (/srv/repos)');
  });

  it('saves the repos directory from the new folder form', async () => {
    await openNewFolder();
    await click(button(view.container, String.raw`Change repos directory (C:\repos)`));
    const rootInput = $<HTMLInputElement>('input[aria-label="Repos directory"]')! as HTMLInputElement;
    await change(rootInput, '/srv/code');
    await key(rootInput, 'Enter');
    expect(api.config.set).toHaveBeenCalledWith('reposRoot', '/srv/code');
  });

  it('validates the name and creates a plain folder with Enter', async () => {
    api.git.createFolder.mockRejectedValueOnce(new Error('exists')).mockRejectedValueOnce('denied');
    const { onCreate } = await openNewFolder();
    await change(byId('-folder'), 'a/b');
    await click(primary());
    expect($('.clone-error')!.textContent).toBe('Folder name cannot contain path separators.');

    await change(byId('-folder'), 'fresh');
    expect(text()).toContain(String.raw`Will be created at: C:\repos\fresh`);
    await click(checkbox('Initialize as a git repository'));
    await click(primary());
    expect($('.clone-error')!.textContent).toBe('exists');
    await click(primary());
    expect($('.clone-error')!.textContent).toBe('denied');

    await change(byId('-label'), 'Fresh one');
    await key(byId('-folder'), 'Enter');
    expect(api.git.createFolder).toHaveBeenLastCalledWith(String.raw`C:\repos\fresh`, false);
    expect(onCreate.mock.calls[0][0]).toMatchObject({ workingDir: String.raw`C:\repos\fresh`, label: 'Fresh one' });
  });

  it('creates the remote repo first and wires origin', async () => {
    const { onCreate } = await openNewFolder([provider('g1', 'gitea'), provider('a1', 'ado', { defaultProject: 'Proj' })]);
    await change(byId('-folder'), 'fresh');
    await click(checkbox('Create on remote provider'));
    expect(byId<HTMLSelectElement>('newfolder-remote-provider').value).toBe('g1');
    expect(text()).toContain('(required for remote)');
    expect(checkbox('Initialize as a git repository').disabled).toBe(true);
    await change(byId('newfolder-remote-desc'), ' My repo ');
    await click(checkbox('Private'));

    await click(primary());
    expect(api.gitProvider.createRepo).toHaveBeenCalledWith('g1', { name: 'fresh', description: 'My repo', isPrivate: false, adoProject: undefined });
    expect(api.git.createFolder).toHaveBeenCalledWith(String.raw`C:\repos\fresh`, true);
    expect(api.git.remoteAdd).toHaveBeenCalledWith(String.raw`C:\repos\fresh`, 'origin', 'https://g1.invalid/me/fresh.git');
    expect(onCreate.mock.calls[0][0]).toMatchObject({ workingDir: String.raw`C:\repos\fresh`, label: 'fresh' });
  });

  it('picks the default ADO project and passes it to the remote', async () => {
    api.gitProvider.listProjects.mockResolvedValue([{ id: 'p1', name: 'Proj' }, { id: 'p2', name: 'Other' }]);
    const { onCreate } = await openNewFolder([provider('g1', 'gitea'), provider('a1', 'ado', { defaultProject: 'Proj' })]);
    await change(byId('-folder'), 'fresh');
    await click(checkbox('Create on remote provider'));
    await change(byId<HTMLSelectElement>('newfolder-remote-provider'), 'a1');
    expect(api.gitProvider.listProjects).toHaveBeenCalledWith('a1');
    expect(byId<HTMLSelectElement>('newfolder-ado-project').value).toBe('p1');
    await change(byId<HTMLSelectElement>('newfolder-ado-project'), 'p2');
    await click(primary());
    expect(api.gitProvider.createRepo).toHaveBeenCalledWith('a1', expect.objectContaining({ adoProject: { id: 'p2', name: 'Other' } }));
    expect(onCreate).toHaveBeenCalled();
  });

  it('requires an ADO project when none matches the default', async () => {
    api.gitProvider.listProjects.mockResolvedValue([{ id: 'p2', name: 'Other' }]);
    await openNewFolder([provider('a1', 'ado', { defaultProject: 'Missing' }), provider('a2', 'ado')]);
    await change(byId('-folder'), 'fresh');
    await click(checkbox('Create on remote provider'));
    expect(byId<HTMLSelectElement>('newfolder-ado-project').value).toBe('');
    expect(primary().disabled).toBe(true);
    await change(byId<HTMLSelectElement>('newfolder-remote-provider'), 'a2');
    expect(byId<HTMLSelectElement>('newfolder-ado-project').value).toBe('');
  });

  it('reports ADO project loading failures', async () => {
    const projects = deferred<Array<{ id: string; name: string }>>();
    api.gitProvider.listProjects.mockReturnValueOnce(projects.promise).mockRejectedValueOnce('flat');
    await openNewFolder([provider('a1', 'ado'), provider('a2', 'ado')]);
    await click(checkbox('Create on remote provider'));
    expect(byId<HTMLSelectElement>('newfolder-ado-project').options[0].textContent).toBe('Loading projects...');
    await act(async () => projects.reject(new Error('ado offline')));
    expect(text()).toContain('ado offline');
    await change(byId<HTMLSelectElement>('newfolder-remote-provider'), 'a2');
    expect(text()).toContain('flat');
    await click(checkbox('Create on remote provider'));
    expect(text()).not.toContain('flat');
  });

  it.each([
    ['local folder', () => api.git.createFolder.mockRejectedValueOnce(new Error('disk full')),
      'Remote was created but local folder failed: disk full. Clone manually with: git clone https://g1.invalid/me/fresh.git', false],
    ['local folder (non-Error)', () => api.git.createFolder.mockRejectedValueOnce('nope'),
      'Remote was created but local folder failed: nope.', false],
    ['remote add', () => api.git.remoteAdd.mockRejectedValueOnce(new Error('bad url')),
      "Folder + remote created but 'git remote add' failed: bad url.", true],
    ['remote add (non-Error)', () => api.git.remoteAdd.mockRejectedValueOnce('flat'),
      "Folder + remote created but 'git remote add' failed: flat.", true],
    ['remote create', () => api.gitProvider.createRepo.mockRejectedValueOnce(new Error('name taken')), 'name taken', false],
    ['remote create (non-Error)', () => api.gitProvider.createRepo.mockRejectedValueOnce('taken'), 'taken', false],
  ] as const)('reports a %s failure', async (_name, arrange, message, sessionStarts) => {
    arrange();
    const onCreate = vi.fn<(request: CreateSessionOptions) => Promise<boolean>>().mockResolvedValue(false);
    await openNewFolderWith(onCreate);
    await change(byId('-folder'), 'fresh');
    await click(checkbox('Create on remote provider'));
    await click(primary());
    expect($('.clone-error')!.textContent).toContain(message);
    expect(onCreate).toHaveBeenCalledTimes(sessionStarts ? 1 : 0);
  });

  async function openNewFolderWith(onCreate: Mock<(request: CreateSessionOptions) => Promise<boolean>>) {
    api.gitProvider.list.mockResolvedValue([provider('g1', 'gitea')]);
    await render({ onCreate });
    await openTab('New folder');
  }
});
