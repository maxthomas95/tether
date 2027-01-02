// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectLaunch } from '../../shared/project-launches';
import type { EnvironmentInfo, SessionInfo } from '../../shared/types';
import { nextNumberedLabel } from './duplicate-label';
import { commandItems, folderName, projectItems, searchLauncher, sessionItems, type LauncherItem } from './launcher';

const homeDir = String.raw`C:\Users\me`;
const environments = [{ id: 'pc', name: 'This PC', type: 'local' }, { id: 'vm', name: 'Linux VM', type: 'ssh' }] as EnvironmentInfo[];
const session = (id: string, over: Partial<SessionInfo> = {}) => ({ id, label: id, environmentId: 'vm', workingDir: '/srv/app', state: 'running', ...over }) as SessionInfo;
const launch = (workingDir: string, over: Partial<ProjectLaunch> = {}): ProjectLaunch => ({ environmentId: 'vm', workingDir, cliTool: 'claude', lastUsedAt: '', ...over });

beforeEach(() => { vi.stubGlobal('electronAPI', { homeDir }); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('sessionItems', () => {
  it('says where a session is and what it is doing, and activates it', () => {
    const activate = vi.fn();
    const [remote, home] = sessionItems([
      session('deploy', { state: 'waiting', waitingReason: 'permission' }), session('notes', { environmentId: null, workingDir: homeDir }),
    ], environments, homeDir, activate);
    expect(remote).toMatchObject({ name: 'deploy', detail: 'Linux VM · .../srv/app', hint: 'Needs permission', dotClass: 'blocked' });
    expect(home.detail).toBe('This PC');
    remote.run();
    expect(activate).toHaveBeenCalledWith('deploy');
  });
});

describe('projectItems', () => {
  const start = vi.fn();
  const openDialog = vi.fn();
  beforeEach(() => { vi.clearAllMocks(); });
  const items = (launches: ProjectLaunch[], recent = [] as { environmentId: string; workingDir: string }[]) =>
    projectItems(launches, recent, environments, homeDir, { start, openDialog });

  it('starts a known folder right away, or opens its settings on request', () => {
    const known = launch('~/repos/tether', { cliTool: 'codex' });
    const [item] = items([known]);
    expect(item).toMatchObject({ name: 'tether', detail: 'Linux VM · Codex CLI, same settings as last time', hint: 'Starts now' });
    item.run();
    expect(start).toHaveBeenCalledWith(known);
    item.runWithOptions!();
    expect(openDialog).toHaveBeenCalledWith('vm', '~/repos/tether');
  });

  it('asks for settings in folders from before they were kept, and lists each folder once', () => {
    const rows = items([launch('~/a')], [{ environmentId: 'vm', workingDir: '~/a/' }, { environmentId: 'vm', workingDir: '~/b' }]);
    expect(rows.map(row => [row.name, row.hint])).toEqual([['a', 'Starts now'], ['b', 'Choose settings']]);
    rows[1].run();
    expect(openDialog).toHaveBeenCalledWith('vm', '~/b');
    expect(start).not.toHaveBeenCalled();
  });

  it('finds the local environment for launches without one and skips deleted environments', () => {
    expect(items([launch(homeDir, { environmentId: undefined }), launch('/x', { environmentId: 'gone' })]).map(row => row.detail))
      .toEqual(['This PC · Claude, same settings as last time']);
  });
});

it('names folders without a bare ~', () => {
  expect(folderName('~', 'ssh', homeDir)).toBe('Home folder');
  expect(folderName('~/repos/app/', 'ssh', homeDir)).toBe('app');
  expect(folderName(String.raw`C:\repo\app`, 'local', homeDir)).toBe('app');
  expect(folderName('/', 'ssh', homeDir)).toBe('/');
  expect(folderName('dev::~/repos/app', 'coder', homeDir)).toBe('app');
  expect(folderName('dev::~', 'coder', homeDir)).toBe('dev');
  expect(folderName('dev', 'coder', homeDir)).toBe('dev');
});

it('numbers a second session in the same folder', () => {
  expect(nextNumberedLabel('app', [])).toBe('app');
  expect(nextNumberedLabel('app', ['app', 'app 2'])).toBe('app 3');
});

it('turns usable menu entries into commands and leaves risky ones out', () => {
  const run = vi.fn();
  const items = commandItems([{ label: 'Any', items: [
    { label: 'Settings...', shortcut: 'Ctrl+,', onClick: run }, { separator: true },
    { label: 'Nord', checked: true, onClick: run }, { label: 'Exit', onClick: run },
    { label: 'Remove Session', danger: true, onClick: run }, { label: 'Stop Session', disabled: true, onClick: run },
    { label: 'Go to Session, Project or Command...', onClick: run },
  ] }], [{ name: 'Change theme', featured: true, narrowTo: 'Theme: ' }], new Set(['Nord']));
  expect(items.map(item => [item.name, item.hint, item.featured])).toEqual([
    ['Change theme', '', true], ['Settings', 'Ctrl+,', true], ['Theme: Nord (on)', '', false],
  ]);
});

describe('searchLauncher', () => {
  const item = (section: LauncherItem['section'], name: string, over: Partial<LauncherItem> = {}): LauncherItem => ({
    id: `${section}:${name}`, section, name, detail: '', hint: '', featured: true, run: vi.fn(), fields: [{ key: 'name', text: name, weight: 1 }], ...over,
  });
  const names = (query: string, items: LauncherItem[]) => searchLauncher(query, items).map(group => [group.section, ...group.items.map(row => row.name)]);

  it('lists sessions, projects and the main commands before anything is typed', () => {
    expect(names('  ', [item('commands', 'Settings'), item('commands', 'Theme: Nord', { featured: false }), item('projects', 'app'), item('sessions', 'deploy')]))
      .toEqual([['sessions', 'deploy'], ['projects', 'app'], ['commands', 'Settings']]);
  });

  it('puts the best match first, whatever kind it is', () => {
    expect(names('theme', [item('sessions', 't-h-e-m-e leftovers'), item('commands', 'Theme: Nord', { featured: false })])[0]).toEqual(['commands', 'Theme: Nord']);
    expect(names('dep', [item('commands', 'Dependencies'), item('sessions', 'dep')])[0]).toEqual(['sessions', 'dep']);
  });

  it('hides scattered matches among projects and commands, but never a matching session', () => {
    const scattered = 'Resume a previous conversation';
    expect(names('set', [item('commands', 'Settings'), item('projects', scattered), item('sessions', scattered)]))
      .toEqual([['commands', 'Settings'], ['sessions', scattered]]);
    expect(names('zzz', [item('commands', scattered)])).toEqual([]);
  });

  it('narrows to parked sessions', () => {
    const items = [item('sessions', 'alpha', { parked: true }), item('sessions', 'beta', { parked: true }), item('sessions', 'alps'), item('commands', 'Parked')];
    expect(names('is:parked', items)).toEqual([['sessions', 'alpha', 'beta']]);
    expect(names('is:parked al', items)).toEqual([['sessions', 'alpha']]);
  });
});
