// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionInfo, RepoBranchStatus } from '../../../shared/types';
import type { ChildAgentInfo, ChildAgentList } from '../../../shared/child-agents';
import { change, click, createView } from '../visibility.test-helper';
import { SESSION_REORDER_TYPE, setDraggedSession } from '../../lib/session-drag';

const sessionItemProps: Array<Record<string, unknown>> = [];
const childRowProps: Array<Record<string, unknown>> = [];
let branchStatus: RepoBranchStatus | null = null;
const branchStatusCalls: Array<[string, boolean]> = [];

vi.mock('./SessionItem', () => ({
  SessionItem: (props: Record<string, unknown>) => {
    sessionItemProps.push(props);
    const session = props.session as SessionInfo;
    return React.createElement('div', { className: 'mock-session', 'data-id': session.id }, session.label);
  },
}));
vi.mock('./ChildAgentRows', () => ({
  ChildAgentRows: (props: Record<string, unknown>) => {
    childRowProps.push(props);
    return React.createElement('div', { className: 'mock-children' });
  },
}));
vi.mock('../../hooks/useBranchStatus', () => ({
  useBranchStatus: (repoPath: string, enabled: boolean) => {
    branchStatusCalls.push([repoPath, enabled]);
    return branchStatus;
  },
}));

const { RepoGroup } = await import('./RepoGroup');
type Props = React.ComponentProps<typeof RepoGroup>;

let view: ReturnType<typeof createView>;
beforeEach(() => {
  view = createView();
  sessionItemProps.length = 0;
  childRowProps.length = 0;
  branchStatusCalls.length = 0;
  branchStatus = null;
});
afterEach(async () => { await view.dispose(); });

function session(id: string, overrides: Partial<SessionInfo> = {}): SessionInfo {
  return {
    id, label: `label-${id}`, workingDir: '/repo/tether', state: 'stopped', environmentId: 'env-1', createdAt: '', ...overrides,
  } as SessionInfo;
}

function baseProps(overrides: Partial<Props> = {}): Props {
  return {
    repoPath: '/repo/tether',
    environmentId: 'env-1',
    environmentType: 'local',
    sessions: [session('a', { state: 'running' }), session('b', { state: 'waiting' }), session('c')],
    collapsed: false,
    onToggleCollapsed: vi.fn(),
    activeSessionId: 'a',
    pinned: false,
    onTogglePin: vi.fn(),
    onDropRepoGroup: vi.fn(),
    onDropSession: vi.fn(),
    onSelectSession: vi.fn(),
    onStop: vi.fn(),
    onRename: vi.fn(),
    onRemove: vi.fn(),
    onDuplicate: vi.fn(),
    ...overrides,
  };
}

async function render(overrides: Partial<Props> = {}) {
  const props = baseProps(overrides);
  await view.render(React.createElement(RepoGroup, props));
  return props;
}

const header = () => view.container.querySelector<HTMLElement>('.repo-group-header')!;
const pinButton = () => view.container.querySelector<HTMLElement>('.repo-group-pin-btn')!;
const menu = () => view.container.querySelector<HTMLElement>('[role="menu"]');
const menuItem = (label: string) => [...view.container.querySelectorAll<HTMLElement>('[role="menuitem"]')]
  .find(item => item.textContent?.startsWith(label))!;

async function fire(target: EventTarget, event: Event) {
  await act(async () => { target.dispatchEvent(event); });
}
async function key(target: EventTarget, keyName: string) {
  await fire(target, new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true }));
}
async function openMenu() {
  await fire(header(), new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
}

function fakeDataTransfer(types: string[], payload = '') {
  const set = vi.fn();
  return { types, getData: vi.fn(() => payload), setData: set, dropEffect: 'none', effectAllowed: 'none' };
}
function dragEvent(type: string, dataTransfer: ReturnType<typeof fakeDataTransfer>, clientY: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  return event;
}

describe('header', () => {
  it('labels managed worktrees by project while keeping their own path and branch', async () => {
    const path = '/repo/tether-task';
    const props = await render({ repoPath: path, sessions: [session('one', { worktreeOf: '/repo/tether', workingDir: path })] });
    expect(header().querySelector('.repo-group-name')?.textContent).toBe('tether');
    expect(header().querySelector('.repo-group-worktree')).toBeTruthy();
    expect(header().title).toBe(path);
    expect(branchStatusCalls.at(-1)).toEqual([path, true]);
    await click(pinButton());
    expect(props.onTogglePin).toHaveBeenCalledWith('env-1', path);
  });

  it('edits only the group name using F2 or the menu, supports cancellation and reset', async () => {
    const onRenameGroup = vi.fn();
    const props = await render({ onRenameGroup, displayName: 'Backend' });
    const input = () => header().querySelector('input')!;
    await key(header(), 'F2');
    expect(input().value).toBe('Backend');
    await change(input(), 'Discard');
    await key(input(), 'Escape');
    expect(onRenameGroup).not.toHaveBeenCalled();
    await openMenu();
    await click(menuItem('Rename group'));
    await change(input(), '  Front end  ');
    await key(input(), 'Enter');
    expect(onRenameGroup).toHaveBeenCalledExactlyOnceWith('env-1', '/repo/tether', 'Front end');
    expect(props.onToggleCollapsed).not.toHaveBeenCalled();
    await openMenu();
    await click(menuItem('Reset group name'));
    expect(onRenameGroup).toHaveBeenLastCalledWith('env-1', '/repo/tether', '');
  });

  it('shows the folder name, session count and active count, and asks for local branch status', async () => {
    await render({ repoPath: String.raw`C:\repos\tether`, staggerIndex: 3 });
    expect(view.container.querySelector('.repo-group-name')!.textContent).toBe('tether');
    expect(view.container.querySelector('.repo-group-count')!.textContent).toBe('3 / 2 active');
    expect(view.container.querySelector<HTMLElement>('.repo-group')!.style.getPropertyValue('--stagger-index')).toBe('3');
    expect(branchStatusCalls.at(-1)).toEqual([String.raw`C:\repos\tether`, true]);
    expect(view.container.querySelector('.repo-group-branch')).toBeNull();
  });

  it('falls back to the raw path and omits the active count when nothing runs', async () => {
    await render({ repoPath: '/', environmentType: 'ssh', sessions: [session('c')] });
    expect(view.container.querySelector('.repo-group-name')!.textContent).toBe('/');
    expect(view.container.querySelector('.repo-group-count')!.textContent).toBe('1');
    expect(view.container.querySelector<HTMLElement>('.repo-group')!.getAttribute('style')).toBeNull();
    expect(branchStatusCalls.at(-1)).toEqual(['/', false]);
  });

  it('renders the branch badge with and without uncommitted changes', async () => {
    branchStatus = { branch: 'main', dirtyCount: 4 } as RepoBranchStatus;
    await render();
    const badge = view.container.querySelector<HTMLElement>('.repo-group-branch')!;
    expect(badge.title).toBe('Branch main — 4 uncommitted change(s)');
    expect(view.container.querySelector('.repo-group-dirty')!.textContent).toBe('●4');

    branchStatus = { branch: 'feature', dirtyCount: 0 } as RepoBranchStatus;
    await render();
    expect(view.container.querySelector<HTMLElement>('.repo-group-branch')!.title).toBe('Branch feature');
    expect(view.container.querySelector('.repo-group-dirty')).toBeNull();
  });

  it('asks to toggle collapse by click and keyboard', async () => {
    const props = await render();
    expect(view.container.querySelectorAll('.mock-session')).toHaveLength(3);
    await click(header());
    await key(header(), 'Enter');
    await key(header(), 'Escape');
    expect(props.onToggleCollapsed).toHaveBeenCalledTimes(2);
  });

  it('hides sessions while collapsed', async () => {
    await render({ collapsed: true });
    expect(view.container.querySelectorAll('.mock-session')).toHaveLength(0);
    expect(header().getAttribute('aria-expanded')).toBe('false');
  });

  it('toggles the pin from the pin button without collapsing', async () => {
    const props = await render({ pinned: true });
    expect(header().className).toContain('repo-group-header--pinned');
    expect(pinButton().title).toBe('Unpin');
    await click(pinButton());
    await key(pinButton(), ' ');
    await key(pinButton(), 'Enter');
    await key(pinButton(), 'a');
    expect(props.onTogglePin).toHaveBeenCalledTimes(3);
    expect(props.onTogglePin).toHaveBeenCalledWith('env-1', '/repo/tether');
    expect(view.container.querySelectorAll('.mock-session')).toHaveLength(3);
  });
});

describe('context menu', () => {
  it('keeps parked rows in order and scopes bulk actions and active totals to unparked rows', async () => {
    const parked = session('read', { parked: true, state: 'waiting', waitingReason: 'permission' });
    const onToggleParked = vi.fn();
    const actions = { onStopAllInGroup: vi.fn(), onRestartAllInGroup: vi.fn(), onClearAllInGroup: vi.fn() };
    await render({ ...actions, onToggleParked, sessions: [parked, session('work', { state: 'running' })] });
    expect(view.container.querySelector('.repo-group-count')!.textContent).toBe('2 / 1 active');
    expect([...view.container.querySelectorAll('.mock-session')].map(el => el.getAttribute('data-id'))).toEqual(['read', 'work']);
    (sessionItemProps[0].onToggleParked as (value: boolean) => void)(false);
    expect(onToggleParked).toHaveBeenCalledExactlyOnceWith('read', false);
    await openMenu();
    expect(menuItem('Stop unparked').textContent).toBe('Stop unparked (1)');
    await render({ ...actions, sessions: [parked] });
    for (const label of ['Stop unparked', 'Restart unparked', 'Clear unparked']) {
      expect(menuItem(label).getAttribute('aria-disabled')).toBe('true');
      await click(menuItem(label));
    }
    for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled();
  });

  it('offers only the pin action when no group handlers are given', async () => {
    const props = await render();
    await openMenu();
    expect(menu()).not.toBeNull();
    expect(view.container.querySelector('.context-menu-separator')).toBeNull();
    expect([...view.container.querySelectorAll('[role="menuitem"]')].map(i => i.textContent)).toEqual(['Pin to top']);
    await click(menuItem('Pin to top'));
    expect(props.onTogglePin).toHaveBeenCalledWith('env-1', '/repo/tether');
    expect(menu()).toBeNull();

    await openMenu();
    await key(menuItem('Pin to top'), 'Enter');
    expect(props.onTogglePin).toHaveBeenCalledTimes(2);
    expect(menu()).toBeNull();
  });

  it('runs group actions by click and keyboard', async () => {
    const onStopAllInGroup = vi.fn();
    const onRestartAllInGroup = vi.fn();
    const onClearAllInGroup = vi.fn();
    await render({ onStopAllInGroup, onRestartAllInGroup, onClearAllInGroup, pinned: true });
    await openMenu();
    expect(view.container.querySelector('.context-menu-separator')).not.toBeNull();
    expect(menuItem('Unpin')).toBeDefined();
    expect(menuItem('Stop all').textContent).toBe('Stop all (2)');

    await click(menuItem('Stop all'));
    expect(onStopAllInGroup).toHaveBeenCalledWith('env-1', '/repo/tether');
    expect(menu()).toBeNull();

    await openMenu();
    await key(menuItem('Stop all'), ' ');
    expect(onStopAllInGroup).toHaveBeenCalledTimes(2);

    await openMenu();
    await click(menuItem('Restart all'));
    await openMenu();
    await key(menuItem('Restart all'), 'Enter');
    expect(onRestartAllInGroup).toHaveBeenCalledTimes(2);

    await openMenu();
    await click(menuItem('Clear all'));
    await openMenu();
    await key(menuItem('Clear all'), 'Enter');
    expect(onClearAllInGroup).toHaveBeenCalledTimes(2);
    expect(onClearAllInGroup).toHaveBeenCalledWith('env-1', '/repo/tether');
  });

  it('disables actions with nothing to act on', async () => {
    const onStopAllInGroup = vi.fn();
    const onRestartAllInGroup = vi.fn();
    const onClearAllInGroup = vi.fn();
    await render({ sessions: [], onStopAllInGroup, onRestartAllInGroup, onClearAllInGroup });
    await openMenu();
    for (const label of ['Stop all', 'Restart all', 'Clear all']) {
      const item = menuItem(label);
      expect(item.getAttribute('aria-disabled')).toBe('true');
      expect(item.tabIndex).toBe(-1);
      expect(item.className).toContain('context-menu-item--disabled');
      await click(item);
      await key(item, 'Enter');
    }
    expect(menuItem('Stop all').textContent).toBe('Stop all');
    expect(onStopAllInGroup).not.toHaveBeenCalled();
    expect(onRestartAllInGroup).not.toHaveBeenCalled();
    expect(onClearAllInGroup).not.toHaveBeenCalled();
    expect(menu()).not.toBeNull();
  });

  it('closes on an outside mousedown but not on one inside', async () => {
    await render();
    await openMenu();
    await fire(menu()!, new MouseEvent('mousedown', { bubbles: true }));
    expect(menu()).not.toBeNull();
    // Clicks inside the menu do not bubble to the header and collapse the group.
    await click(menu()!);
    await key(menu()!, 'Enter');
    expect(view.container.querySelectorAll('.mock-session')).toHaveLength(3);
    await fire(document.body, new MouseEvent('mousedown', { bubbles: true }));
    expect(menu()).toBeNull();
  });
});

describe('drag and drop', () => {
  const groupType = 'application/tether-repogroup';

  it('publishes the group identity when dragging starts', async () => {
    await render();
    const dt = fakeDataTransfer([]);
    await fire(header(), dragEvent('dragstart', dt, 0));
    expect(dt.setData).toHaveBeenCalledWith(groupType, JSON.stringify({ environmentId: 'env-1', workingDir: '/repo/tether' }));
    expect(dt.effectAllowed).toBe('move');
  });

  it('ignores drags that are not repo groups', async () => {
    await render();
    const dt = fakeDataTransfer(['text/plain']);
    await fire(header(), dragEvent('dragover', dt, 10));
    expect(dt.dropEffect).toBe('none');
    expect(header().className).not.toContain('drop');
  });

  it('marks the drop edge and clears it when the drag leaves', async () => {
    await render();
    const dt = fakeDataTransfer([groupType]);
    await fire(header(), dragEvent('dragover', dt, -5));
    expect(dt.dropEffect).toBe('move');
    expect(header().className).toContain('repo-group-header--drop-above');
    await fire(header(), dragEvent('dragover', dt, 5));
    expect(header().className).toContain('repo-group-header--drop-below');
    await fire(header(), new Event('dragleave', { bubbles: true }));
    expect(header().className).not.toContain('drop');
  });

  it.each([
    ['above', -5],
    ['below', 5],
  ] as const)('drops another group from the same environment %s', async (position, clientY) => {
    const props = await render();
    const payload = JSON.stringify({ environmentId: 'env-1', workingDir: '/repo/other' });
    await fire(header(), dragEvent('drop', fakeDataTransfer([groupType], payload), clientY));
    expect(props.onDropRepoGroup).toHaveBeenCalledWith('env-1', '/repo/other', '/repo/tether', position);
  });

  it.each([
    ['empty data', ''],
    ['invalid JSON', '{not json'],
    ['another environment', JSON.stringify({ environmentId: 'env-2', workingDir: '/repo/other' })],
    ['the same group', JSON.stringify({ environmentId: 'env-1', workingDir: '/repo/tether' })],
  ])('ignores a drop with %s', async (_name, payload) => {
    const props = await render();
    await fire(header(), dragEvent('drop', fakeDataTransfer([groupType], payload), 5));
    expect(props.onDropRepoGroup).not.toHaveBeenCalled();
  });
});

describe('named groups', () => {
  const groupKey = 'tether-group:g1';
  const named = (overrides: Partial<Props> = {}) => render({
    repoPath: groupKey, displayName: 'ironkin', onRenameGroup: vi.fn(), onRemoveGroup: vi.fn(), onNewSessionInGroup: vi.fn(),
    sessions: [session('a', { groupId: 'g1', worktreeOf: '/repo/src' })], ...overrides,
  });

  it('shows its name only, with no branch or worktree marker', async () => {
    branchStatus = { branch: 'main', dirtyCount: 0 } as RepoBranchStatus;
    await named();
    expect(header().querySelector('.repo-group-name')?.textContent).toBe('ironkin');
    expect(header().title).toBe('');
    expect(header().querySelector('.repo-group-worktree')).toBeNull();
    expect(branchStatusCalls.at(-1)).toEqual([groupKey, false]);
  });

  it('offers a new session and ungrouping, and no folder name to reset to', async () => {
    const props = await named();
    await openMenu();
    expect(menuItem('Reset group name')).toBeUndefined();
    await click(menuItem('New session in group'));
    expect(props.onNewSessionInGroup).toHaveBeenCalledWith('env-1', groupKey);
    await openMenu();
    await click(menuItem('Ungroup sessions'));
    expect(props.onRemoveGroup).toHaveBeenCalledWith('env-1', groupKey);
  });

  it('renders empty and can then be deleted', async () => {
    await named({ sessions: [] });
    await openMenu();
    expect(menuItem('Delete group')).toBeTruthy();
  });

  it('keeps its name when a rename is left blank', async () => {
    const props = await named();
    await key(header(), 'F2');
    const input = view.container.querySelector<HTMLInputElement>('.repo-group-rename')!;
    await change(input, '  ');
    await key(input, 'Enter');
    expect(props.onRenameGroup).not.toHaveBeenCalled();
  });

  it.each([
    ['a named group', groupKey, {}, true],
    ['its own folder group', '/repo/tether', { groupId: 'g2' }, true],
    ['another folder', '/repo/other', {}, false],
    ['the group it is already in', groupKey, { groupId: 'g1' }, false],
    ['another environment', groupKey, { environmentId: 'env-2' }, false],
  ])('dropping a session on %s', async (_name, repoPath, dragged, accepted) => {
    const onDropSession = vi.fn();
    await render({ repoPath, onDropSession });
    setDraggedSession(session('moved', dragged));
    const dt = fakeDataTransfer([SESSION_REORDER_TYPE]);
    await fire(header(), dragEvent('dragover', dt, 5));
    expect(header().className.includes('repo-group-header--drop-into')).toBe(accepted);
    await fire(header(), dragEvent('drop', dt, 5));
    setDraggedSession(null);
    expect(onDropSession.mock.calls).toEqual(accepted ? [['moved', repoPath]] : []);
  });
});

describe('session rows', () => {
  it('wires per-session props and callbacks', async () => {
    const onResumePrevious = vi.fn();
    const onCliMaintenance = vi.fn();
    const onToggleNotificationsMuted = vi.fn();
    const onReorderSession = vi.fn();
    const onFocusPane = vi.fn();
    const props = await render({
      seenSessionIds: new Set(['a']),
      onResumePrevious,
      canResumePrevious: s => s.id === 'c',
      onCliMaintenance,
      onToggleNotificationsMuted,
      onReorderSession,
      paneLocations: new Map([['a', { paneId: 'p1' } as never], ['b', { paneId: 'p2' } as never]]),
      hiddenPaneIds: new Set(['p2']),
      onFocusPane,
      showResumeBadge: true,
    });
    const [a, b, c] = sessionItemProps.slice(-3);
    expect(a.isActive).toBe(true);
    expect(b.isActive).toBe(false);
    expect(a.seen).toBe(true);
    expect(b.seen).toBe(false);
    expect(a.paneHidden).toBe(false);
    expect(b.paneHidden).toBe(true);
    expect(c.paneHidden).toBe(false);
    expect(c.showResumeBadge).toBe(true);
    expect(c.nested).toBe(true);
    expect(c.onFocusPane).toBe(onFocusPane);
    expect(a.onResumePrevious).toBeUndefined();

    (a.onClick as () => void)();
    (a.onStop as () => void)();
    (a.onRename as (l: string) => void)('new');
    (a.onRemove as () => void)();
    (a.onDuplicate as () => void)();
    (c.onResumePrevious as () => void)();
    (a.onCliMaintenance as () => void)();
    (a.onToggleNotificationsMuted as (m: boolean) => void)(true);
    (a.onReorderDrop as (s: string, t: string, p: string) => void)('a', 'b', 'below');

    expect(props.onSelectSession).toHaveBeenCalledWith('a');
    expect(props.onStop).toHaveBeenCalledWith('a');
    expect(props.onRename).toHaveBeenCalledWith('a', 'new');
    expect(props.onRemove).toHaveBeenCalledWith('a');
    expect(props.onDuplicate).toHaveBeenCalledWith('a');
    expect(onResumePrevious).toHaveBeenCalledWith('c');
    expect(onCliMaintenance).toHaveBeenCalledWith('a');
    expect(onToggleNotificationsMuted).toHaveBeenCalledWith('a', true);
    expect(onReorderSession).toHaveBeenCalledWith('env-1', '/repo/tether', 'a', 'b', 'below');
  });

  it('lists the home folder without a heading, even if it was collapsed before', async () => {
    await render({ showHeading: false, collapsed: true });
    expect(view.container.querySelector('.repo-group-heading')).toBeNull();
    expect(sessionItemProps.slice(-3).map(p => (p.session as SessionInfo).id)).toEqual(['a', 'b', 'c']);
  });

  it('leaves optional row callbacks off when the group has none', async () => {
    await render();
    const [a] = sessionItemProps.slice(-3);
    expect(a.seen).toBe(true);
    expect(a.onResumePrevious).toBeUndefined();
    expect(a.onCliMaintenance).toBeUndefined();
    expect(a.onToggleNotificationsMuted).toBeUndefined();
    expect(a.onReorderDrop).toBeUndefined();
    expect(a.paneLocation).toBeUndefined();
  });

  it('renders child agent rows only when there are agents and handlers', async () => {
    const agent = { id: 'agent-1' } as ChildAgentInfo;
    const list: ChildAgentList = { agents: [agent], total: 1 };
    const childAgents = new Map<string, ChildAgentList>([['a', list], ['b', { agents: [], total: 0 }], ['c', list]]);

    await render({ childAgents });
    expect(childRowProps).toHaveLength(0);

    const onToggleChildAgents = vi.fn();
    const onOpenChildAgent = vi.fn();
    await render({
      childAgents,
      onToggleChildAgents,
      onOpenChildAgent,
      expandedChildAgents: new Set(['a']),
      viewedChildAgent: { sessionId: 'a', agentId: 'agent-1' },
    });
    expect(view.container.querySelectorAll('.mock-children')).toHaveLength(2);
    const [rowsA, rowsC] = childRowProps.slice(-2);
    expect(rowsA.sessionLabel).toBe('label-a');
    expect(rowsA.expanded).toBe(true);
    expect(rowsA.selectedId).toBe('agent-1');
    expect(rowsC.expanded).toBe(false);
    expect(rowsC.selectedId).toBeNull();
    (rowsA.onToggle as () => void)();
    (rowsC.onOpen as (a: ChildAgentInfo, k: boolean) => void)(agent, true);
    expect(onToggleChildAgents).toHaveBeenCalledWith('a');
    expect(onOpenChildAgent).toHaveBeenCalledWith('c', agent, true);

    await render({ childAgents, onToggleChildAgents, onOpenChildAgent });
    expect(childRowProps.at(-1)!.expanded).toBe(false);
    expect(childRowProps.at(-1)!.selectedId).toBeNull();
  });
});
