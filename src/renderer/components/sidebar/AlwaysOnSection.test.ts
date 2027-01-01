// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AlwaysOnInfo } from '../../../shared/always-on';
import type { EnvironmentInfo, SessionInfo } from '../../../shared/types';
import { handoffInstructions, suggestAlwaysOnName } from '../../utils/always-on';
import { AlwaysOnSection } from './AlwaysOnSection';

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('electronAPI', { homeDir: '/home/max' });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const row: AlwaysOnInfo = {
  id: 'r1', name: 'pc worker', workingDir: '/repo/app', cliTool: 'claude', reachable: true,
  createdAt: '2027-01-01T00:00:00.000Z', status: 'running', sessionId: 's1', environmentId: 'vm',
};
const session = { id: 's1', alwaysOnId: 'r1', label: 'pc worker', workingDir: '/repo/app', state: 'waiting', environmentId: 'vm', createdAt: row.createdAt } as SessionInfo;

function render(rows: AlwaysOnInfo[], sessions: SessionInfo[] = []) {
  const props: ComponentProps<typeof AlwaysOnSection> = {
    rows, sessions, activeSessionId: null, visibleSessionIds: new Set(), paneLocations: new Map(), hiddenPaneIds: new Set(),
    environment: { id: 'vm', name: 'homelab', type: 'ssh' } as EnvironmentInfo,
    onSelectSession: vi.fn(), onStart: vi.fn(), onStop: vi.fn(), onRename: vi.fn(), onRemove: vi.fn(), onCopyHandoff: vi.fn(),
    onToggleNotificationsMuted: vi.fn(), onDragStart: vi.fn(), onDragEnd: vi.fn(), onFocusPane: vi.fn(), getPreviewLines: () => [],
  };
  act(() => root.render(createElement(AlwaysOnSection, props)));
  return props;
}
const item = () => container.querySelector<HTMLElement>('.session-item')!;
const openMenu = () => {
  act(() => container.querySelector<HTMLButtonElement>('.session-menu-button')!.click());
  return [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')];
};

it('is hidden until there is an always-on session', () => {
  render([]);
  expect(container.innerHTML).toBe('');
});

it('opens a running session and does not alarm while it rests at its prompt', () => {
  const props = render([row], [session]);
  expect(container.querySelector('section')!.getAttribute('aria-label')).toBe('Always on in homelab');
  expect(item().textContent).toContain('Always onReady');
  expect(item().title).toContain('/repo/app');
  expect(container.querySelector('.status-dot--waiting')).not.toBeNull();
  act(() => item().click());
  expect(props.onSelectSession).toHaveBeenCalledWith('s1');

  const menu = openMenu();
  expect(menu.map(entry => entry.textContent)).toEqual(['Copy handoff instructions', 'Rename', 'Mute notifications', 'Stop', 'Remove']);
  act(() => menu[0].click());
  expect(props.onCopyHandoff).toHaveBeenCalledWith(row, 'homelab');
});

it('still calls out a permission prompt', () => {
  render([row], [{ ...session, waitingReason: 'permission' }]);
  expect(container.querySelector('.status-dot--waiting-permission')).not.toBeNull();
  expect(item().textContent).toContain('Needs you');
});

it('says why one is not running and starts it on click', () => {
  const props = render([{ ...row, status: 'failed', sessionId: undefined, error: 'claude was not found' }]);
  expect(item().textContent).toContain('claude was not found');
  act(() => item().click());
  expect(props.onStart).toHaveBeenCalledWith('r1');
});

it('offers to cut a restart wait short or end it', () => {
  const props = render([{ ...row, status: 'retrying', reachable: false }], [{ ...session, state: 'dead' }]);
  const menu = openMenu();
  expect(menu.slice(0, 2).map(entry => entry.textContent)).toEqual(['Start now', 'Stop restarting']);
  act(() => menu[1].click());
  expect(props.onStop).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }));
});

it('writes handoff instructions that use the address, not the display name', () => {
  expect(handoffInstructions(row, 'homelab')).toContain('named "pc-worker" is always running on homelab, in /repo/app.');
});

it('suggests a free name from the folder, or from the machine for the folder that holds every repo', () => {
  const local = { name: 'Local', type: 'local', config: {} } as EnvironmentInfo;
  const vm = { name: 'Claude VM', type: 'ssh', config: { defaultDir: '~/repo' } } as unknown as EnvironmentInfo;
  const reposRoot = 'C:\\repo';
  expect(suggestAlwaysOnName({ environment: local, directory: 'c:/repo/', reposRoot })).toBe('pc-worker');
  expect(suggestAlwaysOnName({ environment: local, directory: '', reposRoot: null })).toBe('pc-worker');
  expect(suggestAlwaysOnName({ environment: local, directory: 'C:\\repo\\tether', reposRoot })).toBe('tether-worker');
  expect(suggestAlwaysOnName({ environment: vm, directory: '~/repo', reposRoot })).toBe('claude-vm-worker');
  expect(suggestAlwaysOnName({ environment: vm, directory: '~/repo/app', reposRoot })).toBe('app-worker');
  expect(suggestAlwaysOnName({ environment: local, directory: reposRoot, reposRoot, taken: ['PC-worker', 'pc worker 2'] })).toBe('pc-worker-3');
  expect(suggestAlwaysOnName({ environment: local, directory: `C:\\${'x'.repeat(90)}`, reposRoot }).length).toBeLessThanOrEqual(60);
});
