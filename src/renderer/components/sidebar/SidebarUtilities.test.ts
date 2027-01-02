// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionInfo } from '../../../shared/types';
import { attentionQueue } from '../../utils/attention-queue';
import { SidebarUtilities } from './SidebarUtilities';

let container: HTMLDivElement;
let root: Root;
const props = { onOpenSettings: vi.fn(), onActivateSession: vi.fn(), onMarkFinishedSeen: vi.fn() };
const lastReply = vi.fn();

const session = (id: string, over: Partial<SessionInfo>): SessionInfo => ({
  id, label: `Session ${id}`, environmentId: null, workingDir: '/', createdAt: '', state: 'waiting', statusSource: 'reported', statusSince: Date.now() - 240_000, ...over,
});
const ask = session('ask', { waitingReason: 'permission', statusDetail: 'approve Bash: ls' });
const done = session('done', { waitingReason: 'done' });
const quiet = session('quiet', { statusSource: 'estimated' });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  lastReply.mockResolvedValue('Moved 6 records.');
  vi.stubGlobal('electronAPI', { session: { lastReply } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render(sessions: SessionInfo[], nextWaitingShortcut = 'Ctrl+Shift+A') {
  await act(async () => root.render(createElement(SidebarUtilities, { ...props, queue: attentionQueue(sessions, new Set()), nextWaitingShortcut })));
}
const pill = () => container.querySelector<HTMLButtonElement>('.attention-queue-pill')!;
const list = () => container.querySelector<HTMLElement>('.away-list');
const rows = () => [...container.querySelectorAll<HTMLButtonElement>('.away-item')];
const open = () => act(async () => pill().click());

describe('sidebar utilities', () => {
  it('keeps Settings in place and focused while the pill comes and goes', async () => {
    await render([]);
    expect(pill()).toBeNull();
    const settings = container.querySelector<HTMLButtonElement>('.sidebar-settings')!;
    settings.focus();
    await render([ask]);
    expect(pill().textContent).toBe('1 needs you');
    await render([ask, quiet, done]);
    expect(pill().textContent).toBe('2 need you1 finished');
    await render([done]);
    expect(pill().textContent).toBe('1 finished');
    expect(pill().className).toContain('--finished');
    expect(document.activeElement).toBe(settings);
    act(() => settings.click());
    expect(props.onOpenSettings).toHaveBeenCalledOnce();
  });

  it('names the shortcut that jumps through them', async () => {
    await render([ask], 'Alt+A');
    expect(pill().title).toContain('Alt+A');
    await render([ask], '');
    expect(pill().title).toBe('Show them');
  });

  it('lists what happened, with the request or the last reply', async () => {
    await render([done, ask, quiet]);
    await open();
    expect(rows().map(row => row.querySelector('.away-item-detail')?.textContent)).toEqual([
      'Needs permission: approve Bash: ls', 'Possibly waiting', 'Finished: Moved 6 records.',
    ]);
    expect(rows()[0].textContent).toContain('4m');
    expect(lastReply.mock.calls).toEqual([['done']]);
    act(() => rows()[2].click());
    expect(props.onActivateSession).toHaveBeenCalledWith('done');
    expect(list()).toBeNull();
  });

  it('still says finished when the history cannot be read', async () => {
    lastReply.mockRejectedValue(new Error('offline'));
    await render([done]);
    await open();
    expect(rows()[0].querySelector('.away-item-detail')?.textContent).toBe('Finished');
  });

  it('offers to mark finished ones as seen, and closes when nothing is left', async () => {
    await render([ask]);
    await open();
    expect(container.querySelector('.away-list-seen')).toBeNull();
    await render([done]);
    act(() => container.querySelector<HTMLButtonElement>('.away-list-seen')!.click());
    expect(props.onMarkFinishedSeen).toHaveBeenCalledOnce();
    await render([]);
    await render([ask]);
    expect(list()).toBeNull();
  });

  it('moves with the arrow keys and closes on Escape or a click elsewhere', async () => {
    await render([ask, done]);
    await open();
    const press = (key: string) => act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
    expect(document.activeElement).toBe(rows()[0]);
    press('ArrowDown');
    expect(document.activeElement).toBe(rows()[1]);
    press('ArrowDown');
    expect(document.activeElement).toBe(rows()[0]);
    press('Escape');
    expect(list()).toBeNull();
    expect(document.activeElement).toBe(pill());
    await open();
    act(() => { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    expect(list()).toBeNull();
  });
});
