import { describe, expect, it, vi } from 'vitest';
import { initialCanvasState, type CanvasState } from './canvas-layout';
import { buildConstrainedLayout, getLeaves } from './layout-tree';
import { createPaneShortcuts } from './pane-shortcuts';

function setup(sessions: string[], focused = 0, extra: { maximized?: boolean; canvas?: CanvasState } = {}) {
  const root = buildConstrainedLayout(sessions, 'horizontal');
  const ids = getLeaves(root).map(leaf => leaf.id);
  const dispatch = vi.fn();
  const focusPane = vi.fn();
  const shortcuts = createPaneShortcuts({
    root, focusedPaneId: ids[focused] ?? null, maximizedPaneId: extra.maximized ? ids[focused] : null,
    canvas: extra.canvas ?? null, dispatch, focusPane,
  });
  return { ids, dispatch, focusPane, shortcuts };
}

describe('pane shortcuts', () => {
  it.each([[[]], [['a']]])('do nothing and report it with the panes %j', sessions => {
    const { dispatch, focusPane, shortcuts } = setup(sessions);
    expect(shortcuts.onNextSession()).toBe(false);
    expect(shortcuts.onPrevSession()).toBe(false);
    expect(shortcuts.onFocusPaneDirection('left')).toBe(false);
    expect(shortcuts.onSwapPaneDirection('right')).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
    expect(focusPane).not.toHaveBeenCalled();
  });

  it.each(['onNextSession', 'onPrevSession'] as const)('%s wraps around', name => {
    const { ids, dispatch, focusPane, shortcuts } = setup(['a', 'b'], 1);
    expect(shortcuts[name]()).toBe(true);
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'SET_FOCUS', paneId: ids[0] });
    expect(focusPane).toHaveBeenCalledExactlyOnceWith(ids[0]);
  });

  it('moves focus toward a pane, and leaves a maximized pane first', () => {
    const { ids, dispatch, focusPane, shortcuts } = setup(['a', 'b'], 0, { maximized: true });
    expect(shortcuts.onFocusPaneDirection('left')).toBe(false);
    expect(shortcuts.onFocusPaneDirection('up')).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();

    expect(shortcuts.onFocusPaneDirection('right')).toBe(true);
    expect(dispatch.mock.calls).toEqual([
      [{ type: 'TOGGLE_MAXIMIZE', paneId: ids[0] }], [{ type: 'SET_FOCUS', paneId: ids[1] }],
    ]);
    expect(focusPane).toHaveBeenCalledExactlyOnceWith(ids[1]);
  });

  it('swaps with a neighbor without moving keyboard focus', () => {
    const { ids, dispatch, focusPane, shortcuts } = setup(['a', 'b'], 1);
    expect(shortcuts.onSwapPaneDirection('right')).toBe(false);
    expect(shortcuts.onSwapPaneDirection('left')).toBe(true);
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'SWAP_PANES', sourcePaneId: ids[1], targetPaneId: ids[0] });
    expect(focusPane).not.toHaveBeenCalled();
  });

  it('follows panel positions in Canvas mode', () => {
    const panel = (id: string, y: number) => ({ id, sessionId: id, x: 0, y, width: 400, height: 300, z: 0 });
    const canvas: CanvasState = { ...initialCanvasState, panels: [panel('top', 0), panel('bottom', 400)], focusedPaneId: 'top' };
    const { focusPane, shortcuts } = setup(['a', 'b'], 0, { canvas });
    expect(shortcuts.onFocusPaneDirection('right')).toBe(false);
    expect(shortcuts.onFocusPaneDirection('down')).toBe(true);
    expect(focusPane).toHaveBeenCalledExactlyOnceWith('bottom');
  });
});
