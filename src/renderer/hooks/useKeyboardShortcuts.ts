import { useEffect, useMemo } from 'react';
import {
  parseKeyEvent,
  ALL_ACTIONS,
  type Chord,
  type KeybindingAction,
} from '../../shared/keybindings';

export type PaneDirection = 'left' | 'right' | 'up' | 'down';

export interface ShortcutActions {
  onNewSession: () => void;
  onOpenSearch: () => void;
  onFindInTerminal: () => void;
  onSwitchSession: (index: number) => void;
  /** Pane moves return false when there is no pane to move to, which leaves the key to the CLI. */
  onNextSession: () => boolean;
  onPrevSession: () => boolean;
  onNextWaiting: () => void;
  onToggleSidebar: () => void;
  onStopSession: () => void;
  onOpenSettings: () => void;
  onShowShortcuts: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
  onFocusPaneDirection: (direction: PaneDirection) => boolean;
  onSwapPaneDirection: (direction: PaneDirection) => boolean;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.classList.contains('xterm-helper-textarea')) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function hasOpenModal(): boolean {
  return document.querySelector('[aria-modal="true"]') !== null;
}

/** Runs the action. Returns false when it had nothing to do and the key should pass through. */
function dispatch(action: KeybindingAction, actions: ShortcutActions): boolean | void {
  switch (action) {
    case 'session.new': actions.onNewSession(); return;
    case 'session.stop': actions.onStopSession(); return;
    case 'search.open': actions.onOpenSearch(); return;
    case 'terminal.find': actions.onFindInTerminal(); return;
    case 'sidebar.toggle': actions.onToggleSidebar(); return;
    case 'settings.open': actions.onOpenSettings(); return;
    case 'shortcuts.show': actions.onShowShortcuts(); return;
    case 'session.next': return actions.onNextSession();
    case 'session.prev': return actions.onPrevSession();
    case 'session.nextWaiting': actions.onNextWaiting(); return;
    case 'session.switch.1': actions.onSwitchSession(0); return;
    case 'session.switch.2': actions.onSwitchSession(1); return;
    case 'session.switch.3': actions.onSwitchSession(2); return;
    case 'session.switch.4': actions.onSwitchSession(3); return;
    case 'session.switch.5': actions.onSwitchSession(4); return;
    case 'session.switch.6': actions.onSwitchSession(5); return;
    case 'session.switch.7': actions.onSwitchSession(6); return;
    case 'session.switch.8': actions.onSwitchSession(7); return;
    case 'session.switch.9': actions.onSwitchSession(8); return;
    case 'zoom.in': actions.onZoomIn(); return;
    case 'zoom.out': actions.onZoomOut(); return;
    case 'zoom.reset': actions.onZoomReset(); return;
    case 'pane.focus.left': return actions.onFocusPaneDirection('left');
    case 'pane.focus.right': return actions.onFocusPaneDirection('right');
    case 'pane.focus.up': return actions.onFocusPaneDirection('up');
    case 'pane.focus.down': return actions.onFocusPaneDirection('down');
    case 'pane.swap.left': return actions.onSwapPaneDirection('left');
    case 'pane.swap.right': return actions.onSwapPaneDirection('right');
    case 'pane.swap.up': return actions.onSwapPaneDirection('up');
    case 'pane.swap.down': return actions.onSwapPaneDirection('down');
  }
}

export function useKeyboardShortcuts(
  actions: ShortcutActions,
  bindings: Record<KeybindingAction, Chord | null>,
  enabled = true,
) {
  const chordLookup = useMemo(() => {
    const map = new Map<Chord, KeybindingAction>();
    for (const action of ALL_ACTIONS) {
      const chord = bindings[action];
      if (!chord) continue;
      map.set(chord.toLowerCase(), action);
    }
    return map;
  }, [bindings]);

  useEffect(() => {
    if (!enabled) return;
    const handler = (e: KeyboardEvent) => {
      const chord = parseKeyEvent(e);
      if (!chord) return;
      const action = chordLookup.get(chord);
      if (!action) return;
      if (action === 'terminal.find' && (isEditableTarget(e.target) || hasOpenModal())) return;
      // Arrow-key chords must not hijack native arrow behavior in
      // non-xterm editable fields (inline rename, dialog inputs).
      if (chord.includes('arrow') && isEditableTarget(e.target)) return;
      // The terminal skips keys that are already handled (useTerminalManager).
      if (dispatch(action, actions) !== false) e.preventDefault();
    };

    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [actions, chordLookup, enabled]);
}
