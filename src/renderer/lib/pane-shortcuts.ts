import type { LayoutNode, PaneId } from '../../shared/layout-types';
import type { LayoutAction } from '../hooks/useLayoutState';
import type { PaneDirection, ShortcutActions } from '../hooks/useKeyboardShortcuts';
import { adjacentCanvasPanel, type CanvasState } from './canvas-layout';
import { getAdjacentPane, getLeaves } from './layout-tree';

interface PaneShortcutContext {
  root: LayoutNode | null;
  focusedPaneId: PaneId | null;
  maximizedPaneId: PaneId | null;
  /** Set in Canvas mode, where panels have positions instead of a split tree. */
  canvas: CanvasState | null;
  dispatch: (action: LayoutAction) => void;
  focusPane: (paneId: PaneId) => void;
}

type PaneShortcuts = Pick<ShortcutActions, 'onNextSession' | 'onPrevSession' | 'onFocusPaneDirection' | 'onSwapPaneDirection'>;

/** Keyboard moves between panes. Each returns false when there is no pane to move to. */
export function createPaneShortcuts(context: PaneShortcutContext): PaneShortcuts {
  const { root, focusedPaneId, maximizedPaneId, canvas, dispatch, focusPane } = context;

  const focus = (paneId: PaneId): true => {
    dispatch({ type: 'SET_FOCUS', paneId });
    focusPane(paneId);
    return true;
  };

  const cycle = (step: 1 | -1): boolean => {
    const leaves = getLeaves(root);
    if (leaves.length < 2) return false;
    const current = leaves.findIndex(leaf => leaf.id === focusedPaneId);
    return focus(leaves[(current + step + leaves.length) % leaves.length].id);
  };

  const neighbor = (direction: PaneDirection): PaneId | null => {
    if (!root || !focusedPaneId) return null;
    return canvas ? adjacentCanvasPanel(canvas, direction) : getAdjacentPane(root, focusedPaneId, direction);
  };

  return {
    onNextSession: () => cycle(1),
    onPrevSession: () => cycle(-1),
    onFocusPaneDirection: direction => {
      const target = neighbor(direction);
      if (!target) return false;
      // Un-maximize so the focus move is visible (mirrors the sidebar pane-location badge click).
      if (maximizedPaneId) dispatch({ type: 'TOGGLE_MAXIMIZE', paneId: maximizedPaneId });
      return focus(target);
    },
    onSwapPaneDirection: direction => {
      const target = neighbor(direction);
      if (!target || !focusedPaneId) return false;
      dispatch({ type: 'SWAP_PANES', sourcePaneId: focusedPaneId, targetPaneId: target });
      return true;
    },
  };
}
