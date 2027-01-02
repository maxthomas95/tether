// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_ACTIONS, parseKeyEvent, type Chord, type KeybindingAction } from '../../shared/keybindings';
import { createView } from '../components/visibility.test-helper';
import { useKeyboardShortcuts, type ShortcutActions } from './useKeyboardShortcuts';

const EXPECTED: Record<KeybindingAction, [keyof ShortcutActions, ...unknown[]]> = {
  'session.new': ['onNewSession'],
  'session.stop': ['onStopSession'],
  'search.open': ['onOpenSearch'],
  'terminal.find': ['onFindInTerminal'],
  'terminal.prevPrompt': ['onPrevPrompt'],
  'terminal.nextPrompt': ['onNextPrompt'],
  'sidebar.toggle': ['onToggleSidebar'],
  'settings.open': ['onOpenSettings'],
  'shortcuts.show': ['onShowShortcuts'],
  'session.next': ['onNextSession'],
  'session.prev': ['onPrevSession'],
  'session.nextWaiting': ['onNextWaiting'],
  'session.lastFocused': ['onPreviousSession'],
  'session.switch.1': ['onSwitchSession', 0],
  'session.switch.2': ['onSwitchSession', 1],
  'session.switch.3': ['onSwitchSession', 2],
  'session.switch.4': ['onSwitchSession', 3],
  'session.switch.5': ['onSwitchSession', 4],
  'session.switch.6': ['onSwitchSession', 5],
  'session.switch.7': ['onSwitchSession', 6],
  'session.switch.8': ['onSwitchSession', 7],
  'session.switch.9': ['onSwitchSession', 8],
  'zoom.in': ['onZoomIn'],
  'zoom.out': ['onZoomOut'],
  'zoom.reset': ['onZoomReset'],
  'pane.focus.left': ['onFocusPaneDirection', 'left'],
  'pane.focus.right': ['onFocusPaneDirection', 'right'],
  'pane.focus.up': ['onFocusPaneDirection', 'up'],
  'pane.focus.down': ['onFocusPaneDirection', 'down'],
  'pane.swap.left': ['onSwapPaneDirection', 'left'],
  'pane.swap.right': ['onSwapPaneDirection', 'right'],
  'pane.swap.up': ['onSwapPaneDirection', 'up'],
  'pane.swap.down': ['onSwapPaneDirection', 'down'],
};

const KEYS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const init = (index: number): KeyboardEventInit => ({ key: KEYS[index], ctrlKey: true, altKey: true });
const chordFor = (index: number) => parseKeyEvent(new KeyboardEvent('keydown', init(index)))!;

let view: ReturnType<typeof createView>;
let actions: ShortcutActions;

function makeActions(): ShortcutActions {
  return Object.fromEntries(Object.keys({ ...Object.fromEntries(Object.values(EXPECTED).map(([name]) => [name, 0])) })
    .map(name => [name, vi.fn()])) as unknown as ShortcutActions;
}

function Harness({ bindings }: Readonly<{ bindings: Record<KeybindingAction, Chord | null> }>) {
  useKeyboardShortcuts(actions, bindings, true);
  return null;
}

async function press(target: EventTarget, eventInit: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...eventInit });
  await act(async () => { target.dispatchEvent(event); });
  return event;
}

function calls() {
  return Object.entries(actions).flatMap(([name, fn]) => (fn as ReturnType<typeof vi.fn>).mock.calls.map(args => [name, ...args]));
}

beforeEach(() => {
  view = createView();
  actions = makeActions();
});
afterEach(async () => {
  await view.dispose();
  document.body.querySelectorAll('[aria-modal]').forEach(el => el.remove());
});

describe('shortcut dispatch', () => {
  it('has an expectation for every action', () => {
    expect(Object.keys(EXPECTED).sort((a, b) => a.localeCompare(b))).toEqual([...ALL_ACTIONS].sort((a, b) => a.localeCompare(b)));
  });

  it('runs the matching action for every binding', async () => {
    const bindings = Object.fromEntries(ALL_ACTIONS.map((action, i) => [action, chordFor(i).toUpperCase()])) as Record<KeybindingAction, Chord>;
    await view.render(React.createElement(Harness, { bindings }));
    for (const [i, action] of ALL_ACTIONS.entries()) {
      for (const fn of Object.values(actions)) (fn as ReturnType<typeof vi.fn>).mockClear();
      const event = await press(window, init(i));
      expect(calls(), action).toEqual([EXPECTED[action]]);
      expect(event.defaultPrevented).toBe(true);
    }
  });

  it('leaves a pane shortcut to the CLI when there is no pane to move to', async () => {
    const bindings = Object.fromEntries(ALL_ACTIONS.map(action => [action, null])) as Record<KeybindingAction, Chord | null>;
    bindings['pane.focus.up'] = 'alt+arrowup';
    actions.onFocusPaneDirection = vi.fn(() => false);
    await view.render(React.createElement(Harness, { bindings }));
    expect((await press(window, { key: 'ArrowUp', altKey: true })).defaultPrevented).toBe(false);
    expect(actions.onFocusPaneDirection).toHaveBeenCalledExactlyOnceWith('up');
  });

  it('ignores unbound actions, unknown chords and bare modifiers', async () => {
    const bindings = Object.fromEntries(ALL_ACTIONS.map(action => [action, null])) as Record<KeybindingAction, Chord | null>;
    bindings['session.new'] = 'ctrl+n';
    await view.render(React.createElement(Harness, { bindings }));
    const unknown = await press(window, { key: 'q', ctrlKey: true });
    await press(window, { key: 'Control', ctrlKey: true });
    expect(calls()).toEqual([]);
    expect(unknown.defaultPrevented).toBe(false);
    await press(window, { key: 'n', ctrlKey: true });
    expect(calls()).toEqual([['onNewSession']]);
  });
});

describe('editable targets', () => {
  const bindings = () => {
    const all = Object.fromEntries(ALL_ACTIONS.map(action => [action, null])) as Record<KeybindingAction, Chord | null>;
    all['terminal.find'] = 'ctrl+f';
    all['pane.focus.left'] = 'ctrl+alt+arrowleft';
    all['session.new'] = 'ctrl+n';
    return all;
  };

  function element(tag: string, props: Record<string, unknown> = {}) {
    const el = Object.assign(document.createElement(tag), props);
    view.container.append(el);
    return el;
  }

  it('leaves find and arrow chords to text fields but still runs other shortcuts there', async () => {
    await view.render(React.createElement(Harness, { bindings: bindings() }));
    for (const tag of ['input', 'textarea', 'select']) {
      const field = element(tag);
      await press(field, { key: 'f', ctrlKey: true });
      await press(field, { key: 'ArrowLeft', ctrlKey: true, altKey: true });
    }
    const editable = element('div');
    editable.contentEditable = 'true';
    Object.defineProperty(editable, 'isContentEditable', { value: true });
    await press(editable, { key: 'f', ctrlKey: true });
    expect(calls()).toEqual([]);

    await press(element('input'), { key: 'n', ctrlKey: true });
    expect(calls()).toEqual([['onNewSession']]);
  });

  it('treats the terminal input and plain elements as non-editable', async () => {
    await view.render(React.createElement(Harness, { bindings: bindings() }));
    const terminal = element('textarea', { className: 'xterm-helper-textarea' });
    await press(terminal, { key: 'f', ctrlKey: true });
    await press(terminal, { key: 'ArrowLeft', ctrlKey: true, altKey: true });
    await press(element('div'), { key: 'f', ctrlKey: true });
    expect(calls()).toEqual([['onFindInTerminal'], ['onFindInTerminal'], ['onFocusPaneDirection', 'left']]);
  });

  it('does not open terminal find over a modal dialog', async () => {
    await view.render(React.createElement(Harness, { bindings: bindings() }));
    const modal = document.createElement('div');
    modal.setAttribute('aria-modal', 'true');
    document.body.append(modal);
    await press(window, { key: 'f', ctrlKey: true });
    expect(calls()).toEqual([]);
  });
});
