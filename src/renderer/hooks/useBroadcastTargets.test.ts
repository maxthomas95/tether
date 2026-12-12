// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildConstrainedLayout, getLeaves } from '../lib/layout-tree';
import { useBroadcastTargets } from './useBroadcastTargets';

type Options = Parameters<typeof useBroadcastTargets>[0];
let root: Root;
let state: ReturnType<typeof useBroadcastTargets>;
let options: Options;
const targets = vi.fn();
const confirm = vi.fn<Options['confirmDialog']>();

function Fixture(props: Options) {
  state = useBroadcastTargets(props);
  return null;
}

function render(changes: Partial<Options> = {}) {
  options = { ...options, ...changes };
  act(() => root.render(createElement(Fixture, options)));
}

function paneFor(sessionId: string | null) {
  return getLeaves(options.root).find(leaf => leaf.sessionId === sessionId)!.id;
}

function toggle(sessionId: string | null) {
  return act(async () => {
    await state.handleToggleBroadcastTarget(paneFor(sessionId));
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement('div'));
  targets.mockReset();
  confirm.mockReset().mockResolvedValue({ confirmed: true });
  options = {
    root: buildConstrainedLayout(['a', 'b', 'remote', null]),
    enabled: true,
    sessions: [
      { id: 'a', state: 'running', environmentId: null },
      { id: 'b', state: 'waiting', environmentId: 'local' },
      { id: 'remote', state: 'running', environmentId: 'ssh' },
    ],
    environments: [{ id: 'local', type: 'local', name: 'Desktop' }, { id: 'ssh', type: 'ssh', name: 'Server' }],
    termManager: { setBroadcastTargets: targets },
    confirmDialog: confirm,
  };
  render();
});

afterEach(() => {
  act(() => root.unmount());
});

it('follows the chosen sessions on a swap and disarms when a replacement leaves only one target', async () => {
  await toggle('a');
  expect(targets).toHaveBeenLastCalledWith([]);
  await toggle('b');
  expect(targets).toHaveBeenLastCalledWith(['a', 'b']);
  expect(confirm).not.toHaveBeenCalled();
  render({ root: buildConstrainedLayout(['b', 'a']) });
  expect(targets).toHaveBeenLastCalledWith(['b', 'a']);
  render({ root: buildConstrainedLayout(['remote', 'a']) });
  expect(state.broadcastActive).toBe(false);
  expect(targets).toHaveBeenLastCalledWith([]);
  render({ root: buildConstrainedLayout(['b', 'a']) });
  expect(state.broadcastSessionIds).toEqual(['a']);
  await toggle('a');
  expect(state.broadcastPaneIds.size).toBe(0);
});

it('requires confirmation for a second environment and clears consent on leaving split mode', async () => {
  await toggle('a');
  confirm.mockResolvedValueOnce({ confirmed: false });
  await toggle('remote');
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('Desktop, Server') }));
  expect(state.broadcastSessionIds).toEqual(['a']);
  await toggle('remote');
  expect(targets).toHaveBeenLastCalledWith(['a', 'remote']);
  render({ enabled: false });
  expect(targets).toHaveBeenLastCalledWith([]);
  await toggle('b');
  render({ enabled: true });
  expect(state.broadcastPaneIds.size).toBe(0);
});

it('ignores a stale confirmation after a clear and a new selection', async () => {
  await toggle('a');
  let resolve!: (result: { confirmed: boolean }) => void;
  confirm.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const pending = state.handleToggleBroadcastTarget(paneFor('remote'));
  act(() => state.handleClearBroadcastTargets());
  await toggle('b');
  await act(async () => {
    resolve({ confirmed: true });
    await pending;
  });
  expect(state.broadcastSessionIds).toEqual(['b']);
  expect(targets).toHaveBeenLastCalledWith([]);
});

it('ignores empty panes and removes exited sessions from an active broadcast', async () => {
  await toggle(null);
  await toggle('a');
  await toggle('b');
  render({ sessions: options.sessions.map(s => s.id === 'b' ? { ...s, state: 'stopped' } : s) });
  await toggle('b');
  expect(state.broadcastSessionIds).toEqual(['a']);
  expect(targets).toHaveBeenLastCalledWith([]);
  act(() => state.handleClearBroadcastTargets());
  act(() => state.handleClearBroadcastTargets());
  expect(state.broadcastSessionIds).toEqual([]);
});

it('drops a parked target and needs a new selection after unpark', async () => {
  await toggle('a');
  await toggle('b');
  const live = options.sessions;
  render({ sessions: live.map(s => s.id === 'b' ? { ...s, parked: true } : s) });
  expect(targets).toHaveBeenLastCalledWith([]);
  expect(state.broadcastSessionIds).toEqual(['a']);
  await toggle('b');
  render({ sessions: live });
  expect(state.broadcastSessionIds).toEqual(['a']);
  await toggle('b');
  expect(targets).toHaveBeenLastCalledWith(['a', 'b']);
});
