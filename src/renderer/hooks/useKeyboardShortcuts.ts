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
  onPrevPrompt?: () => boolean;
  onNextPrompt?: () => boolean;
  onSwitchSession: (index: number) => void;
  /** Pane moves return false when there is no pane to move to, which leaves the key to the CLI. */
  onNextSession: () => boolean;
  onPrevSession: () => boolean;
  onNextWaiting: () => void;
  onPreviousSession: () => void;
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

const ACTION_DISPATCH: Record<KeybindingAction, (actions: ShortcutActions) => boolean | void> = {
  'session.new': actions => actions.onNewSession(),
  'session.stop': actions => actions.onStopSession(),
  'search.open': actions => actions.onOpenSearch(),
  'terminal.find': actions => actions.onFindInTerminal(),
  'terminal.prevPrompt': actions => (actions.onPrevPrompt ? actions.onPrevPrompt() : false),
  'terminal.nextPrompt': actions => (actions.onNextPrompt ? actions.onNextPrompt() : false),
  'sidebar.toggle': actions => actions.onToggleSidebar(),
  'settings.open': actions => actions.onOpenSettings(),
  'shortcuts.show': actions => actions.onShowShortcuts(),
  'session.next': actions => actions.onNextSession(),
  'session.prev': actions => actions.onPrevSession(),
  'session.nextWaiting': actions => actions.onNextWaiting(),
  'session.lastFocused': actions => actions.onPreviousSession(),
  'session.switch.1': actions => actions.onSwitchSession(0),
  'session.switch.2': actions => actions.onSwitchSession(1),
  'session.switch.3': actions => actions.onSwitchSession(2),
  'session.switch.4': actions => actions.onSwitchSession(3),
  'session.switch.5': actions => actions.onSwitchSession(4),
  'session.switch.6': actions => actions.onSwitchSession(5),
  'session.switch.7': actions => actions.onSwitchSession(6),
  'session.switch.8': actions => actions.onSwitchSession(7),
  'session.switch.9': actions => actions.onSwitchSession(8),
  'zoom.in': actions => actions.onZoomIn(),
  'zoom.out': actions => actions.onZoomOut(),
  'zoom.reset': actions => actions.onZoomReset(),
  'pane.focus.left': actions => actions.onFocusPaneDirection('left'),
  'pane.focus.right': actions => actions.onFocusPaneDirection('right'),
  'pane.focus.up': actions => actions.onFocusPaneDirection('up'),
  'pane.focus.down': actions => actions.onFocusPaneDirection('down'),
  'pane.swap.left': actions => actions.onSwapPaneDirection('left'),
  'pane.swap.right': actions => actions.onSwapPaneDirection('right'),
  'pane.swap.up': actions => actions.onSwapPaneDirection('up'),
  'pane.swap.down': actions => actions.onSwapPaneDirection('down'),
};

/** Runs the action. Returns false when it had nothing to do and the key should pass through. */
function dispatch(action: KeybindingAction, actions: ShortcutActions): boolean | void {
  return ACTION_DISPATCH[action](actions);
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
      if ((action === 'terminal.find' || action === 'terminal.prevPrompt' || action === 'terminal.nextPrompt')
        && (isEditableTarget(e.target) || hasOpenModal())) return;
      if (action === 'session.lastFocused' && hasOpenModal()) return;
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
