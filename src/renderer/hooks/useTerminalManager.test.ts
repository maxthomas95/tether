// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onPipActivity } from '../lib/pip-activity';

const mocks = vi.hoisted(() => {
  class FakeTerminal {
    element?: HTMLDivElement;
    cols = 100;
    rows = 30;
    input?: (data: string) => void;
    key?: (event: { domEvent: KeyboardEvent }) => void;
    options: Record<string, unknown>;
    modes = { mouseTrackingMode: 'none' as 'none' | 'x10' | 'vt200' | 'drag' | 'any' };
    parser = { registerOscHandler: vi.fn(), registerCsiHandler: vi.fn(), registerEscHandler: vi.fn() };
    loadAddon = vi.fn((addon: { activate?: (terminal: FakeTerminal) => void }) => addon.activate?.(this));
    attachCustomKeyEventHandler = vi.fn();
    selection = '';
    hasSelection = vi.fn(() => this.selection !== '');
    getSelection = vi.fn(() => this.selection);
    clearSelection = vi.fn(() => { this.selection = ''; });
    paste = vi.fn();
    write = vi.fn();
    focus = vi.fn();
    refresh = vi.fn();
    scrollToBottom = vi.fn();
    dispose = vi.fn(() => this.element?.remove());
    constructor(options: Record<string, unknown>) { this.options = { ...options }; }
    onData(callback: (data: string) => void) { this.input = callback; }
    onKey(callback: (event: { domEvent: KeyboardEvent }) => void) { this.key = callback; }
    open(container: HTMLDivElement) {
      this.element = document.createElement('div');
      container.appendChild(this.element);
    }
  }
  class FakeFitAddon {
    terminal?: FakeTerminal;
    activate(terminal: FakeTerminal) { this.terminal = terminal; }
    fit = vi.fn(() => {
      const container = this.terminal?.element?.parentElement;
      if (!container || !this.terminal) return;
      this.terminal.cols = Math.max(2, Math.floor(container.clientWidth / 10));
      this.terminal.rows = Math.max(1, Math.floor(container.clientHeight / 20));
    });
  }
  class FakeSearchAddon {
    listeners = new Set<(event: { resultIndex: number; resultCount: number }) => void>();
    findNext = vi.fn(() => true);
    findPrevious = vi.fn(() => true);
    clearDecorations = vi.fn();
    onDidChangeResults = vi.fn((listener: (event: { resultIndex: number; resultCount: number }) => void) => {
      this.listeners.add(listener);
      return { dispose: vi.fn(() => this.listeners.delete(listener)) };
    });
    emit(event: { resultIndex: number; resultCount: number }) {
      for (const listener of this.listeners) listener(event);
    }
  }
  class FakeWebLinksAddon {
    constructor(public handler: (event: MouseEvent, uri: string) => void) {}
    activate() {}
  }
  return {
    FakeTerminal,
    FakeFitAddon,
    FakeSearchAddon,
    FakeWebLinksAddon,
    resize: vi.fn(),
    sendInput: vi.fn(),
    setOutputMode: vi.fn().mockResolvedValue(undefined),
    clipboard: {
      writeText: vi.fn().mockResolvedValue(undefined),
      readText: vi.fn(() => 'from clipboard'),
    },
    shell: {
      openExternal: vi.fn().mockResolvedValue(undefined),
    },
  };
});

vi.mock('@xterm/xterm', () => ({ Terminal: mocks.FakeTerminal }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: mocks.FakeFitAddon }));
vi.mock('@xterm/addon-search', () => ({ SearchAddon: mocks.FakeSearchAddon }));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: mocks.FakeWebLinksAddon }));

import { useTerminalManager, type TerminalManagerAPI, type TerminalCursorStyle } from './useTerminalManager';
import type { SessionInfo } from '../../shared/types';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let api: TerminalManagerAPI;
let frames: FrameRequestCallback[];

function Harness({ color = '#000000', theme, cursor = 'block', scrollback = 10000, fontFamily = '', sessions = [] }: {
  color?: string; theme?: Record<string, string>; cursor?: TerminalCursorStyle; scrollback?: number; fontFamily?: string;
  sessions?: Pick<SessionInfo, 'id' | 'cliTool'>[];
}) {
  api = useTerminalManager(theme ?? { background: color }, fontFamily, cursor, true, scrollback, sessions);
  return null;
}

function render(props: Parameters<typeof Harness>[0] = {}) {
  act(() => root.render(createElement(Harness, props)));
}

function flushFrames() {
  act(() => { for (const callback of frames.splice(0)) callback(0); });
}

function pane() {
  const container = document.createElement('div');
  container.style.width = '1000px';
  container.style.height = '600px';
  Object.defineProperties(container, {
    clientWidth: { get: () => parseInt(container.style.width) },
    clientHeight: { get: () => parseInt(container.style.height) },
  });
  host.appendChild(container);
  return container;
}

function terminal(sessionId: string) {
  return api.peek(sessionId) as unknown as InstanceType<typeof mocks.FakeTerminal>;
}

function searchAddon(sessionId: string) {
  return terminal(sessionId).loadAddon.mock.calls
    .map(([addon]) => addon)
    .find(addon => addon instanceof mocks.FakeSearchAddon) as InstanceType<typeof mocks.FakeSearchAddon>;
}

beforeEach(() => {
  vi.clearAllMocks();
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  mocks.clipboard.writeText.mockResolvedValue(undefined);
  vi.stubGlobal('electronAPI', { session: mocks, clipboard: mocks.clipboard, shell: mocks.shell });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  render();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'fonts');
});

describe('terminal session lifecycle', () => {
  it('keeps input bytes unchanged and reports text-free Pip activity after the write', () => {
    const events: unknown[] = [];
    const sentBefore: number[] = [];
    const stop = onPipActivity(activity => {
      sentBefore.push(mocks.sendInput.mock.calls.length);
      events.push(activity);
    });
    try {
      api.getOrCreate('a');
      const t = terminal('a');
      mocks.sendInput.mockClear();
      const key = (init: KeyboardEventInit, data: string) => {
        t.key?.({ domEvent: new KeyboardEvent('keydown', init) });
        t.input?.(data);
      };
      t.input?.('private draft');
      expect(mocks.sendInput).toHaveBeenLastCalledWith('a', 'private draft');
      t.input?.('\x1b[200~pasted\x1b[201~');
      key({ key: 'ArrowUp' }, '\x1b[A');
      key({ key: 'Enter' }, '\r');
      key({ key: 'Enter', ctrlKey: true }, '\n');
      expect(events).toEqual([
        { sessionId: 'a', submitted: false }, { sessionId: 'a', submitted: false }, { sessionId: 'a', submitted: false },
        { sessionId: 'a', submitted: true }, { sessionId: 'a', submitted: false },
      ]);
      // Each report follows the PTY write for the same input.
      expect(sentBefore).toEqual([1, 2, 3, 4, 5]);
    } finally { stop(); }
  });

  it('does not treat focus reports, terminal replies, or mouse reports as typing', () => {
    const events: unknown[] = [];
    const stop = onPipActivity(activity => events.push(activity));
    api.getOrCreate('a');
    const t = terminal('a');
    mocks.sendInput.mockClear();
    try {
      const reports = ['\x1b[I', '\x1b[O', '\x1b[12;40R', '\x1b[?1;2c', '\x1b[<35;10;5M', '\x1b]11;rgb:0000/0000/0000\x1b\\'];
      for (const report of reports) t.input?.(report);
      expect(mocks.sendInput).toHaveBeenCalledTimes(reports.length);
      expect(events).toEqual([]);
    } finally { stop(); }
    t.input?.('typed with Pip hidden');
    expect(mocks.sendInput).toHaveBeenLastCalledWith('a', 'typed with Pip hidden');
    expect(events).toEqual([]);
  });
  it('waits for fonts, ignores stale font loads, and refits only visible panes', async () => {
    const finish = new Map<string, () => void>();
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        check: () => false,
        load: vi.fn((font: string) => new Promise<void>(resolve => finish.set(font, resolve))),
      },
    });
    render({ fontFamily: "'Iosevka Fixed', monospace" });
    api.attachToPane('left', 'a', pane());
    api.getOrCreate('b');
    const visible = terminal('a');
    const background = terminal('b');
    expect(visible.options.fontFamily).toBe('monospace');
    render({ fontFamily: "'IBM Plex Mono', monospace" });
    mocks.resize.mockClear();
    await act(async () => { finish.get("14px 'Iosevka Fixed', monospace")!(); });
    expect(visible.options.fontFamily).toBe('monospace');
    expect(mocks.resize).not.toHaveBeenCalled();
    await act(async () => { finish.get("14px 'IBM Plex Mono', monospace")!(); });
    for (const instance of [visible, background]) {
      expect(instance.options.fontFamily).toBe("'IBM Plex Mono', monospace");
      expect(instance.dispose).not.toHaveBeenCalled();
    }
    expect(mocks.resize.mock.calls).toEqual([['a', 100, 30]]);
  });

  it('uses the default preset when clearing a font before App updates its CSS', async () => {
    document.documentElement.style.setProperty('--font-mono-terminal', "'Iosevka Fixed', monospace");
    api.getOrCreate('a');
    render({ fontFamily: "'IBM Plex Mono', monospace" });
    await act(async () => {});
    expect(terminal('a').options.fontFamily).toBe("'IBM Plex Mono', monospace");
    render({ fontFamily: '' });
    await act(async () => {});
    expect(terminal('a').options.fontFamily).toContain("'Cascadia Code'");
    expect(terminal('a').options.fontFamily).not.toContain('Iosevka');
    document.documentElement.style.removeProperty('--font-mono-terminal');
  });

  it('restores the terminal and transport dimensions after shrinking and expanding a pane', () => {
    const container = pane();
    api.attachToPane('left', 'coder-session', container);
    flushFrames();
    container.style.width = '400px';
    container.style.height = '200px';
    api.fitPane('left');
    expect(mocks.resize).toHaveBeenLastCalledWith('coder-session', 40, 10);
    container.style.width = '1200px';
    container.style.height = '800px';
    api.fitPane('left');
    expect(terminal('coder-session')).toMatchObject({ cols: 120, rows: 40 });
    expect(mocks.resize).toHaveBeenLastCalledWith('coder-session', 120, 40);
  });

  it('keeps the last usable size while a container is hidden or detached', () => {
    const container = pane();
    api.attachToPane('left', 'a', container);
    flushFrames();
    flushFrames();
    mocks.resize.mockClear();
    container.style.width = '0px';
    container.style.height = '0px';
    api.fitPane('left');
    api.focusPane('left');
    api.setSessionFontSize('a', 20);
    expect(mocks.resize).not.toHaveBeenCalled();
    expect(terminal('a')).toMatchObject({ cols: 100, rows: 30 });
    container.style.width = '1200px';
    container.style.height = '800px';
    container.remove();
    api.fitPane('left');
    expect(mocks.resize).not.toHaveBeenCalled();
    host.appendChild(container);
    api.fitPane('left');
    expect(mocks.resize).toHaveBeenCalledExactlyOnceWith('a', 120, 40);
  });

  it('preserves raw output and scrollback when a session is backgrounded and reattached', () => {
    const raw = '\x1b[31mred\x1b[0m\r\n\x00日本語';
    api.getOrCreate('a');
    const original = terminal('a');
    api.writeData('a', raw);
    expect(original.write).toHaveBeenCalledExactlyOnceWith(raw);
    expect(original.element).toBeUndefined();

    const first = pane();
    api.attachToPane('left', 'a', first);
    flushFrames();
    api.detachPane('left');
    expect(original.element?.isConnected).toBe(false);
    expect(original.dispose).not.toHaveBeenCalled();
    api.writeData('a', 'background bytes');

    const second = pane();
    api.attachToPane('right', 'a', second, false);
    original.focus.mockClear();
    flushFrames();
    expect(terminal('a')).toBe(original);
    expect(second.contains(original.element!)).toBe(true);
    expect(original.write.mock.calls).toEqual([[raw], ['background bytes']]);
    expect(original.refresh).toHaveBeenLastCalledWith(0, 29);
    expect(original.scrollToBottom).toHaveBeenCalled();
    expect(original.focus).not.toHaveBeenCalled();
  });

  it('writes output that arrived before the terminal existed, ahead of later output', () => {
    api.writeData('a', '\x1b[c');
    api.writeData('a', '\x1b[?9001h');
    api.getOrCreate('a');
    api.writeData('a', 'hello');
    expect(terminal('a').write.mock.calls).toEqual([['\x1b[c\x1b[?9001h'], ['hello']]);
  });

  it('searches the focused pane without writing process input and keeps the addon through detach', () => {
    const first = pane();
    api.attachToPane('left', 'a', first);
    const addon = searchAddon('a');

    expect(api.findInPane('left', 'needle', { caseSensitive: true, incremental: true })).toBe(true);
    expect(addon.findNext).toHaveBeenCalledExactlyOnceWith('needle', {
      caseSensitive: true,
      wholeWord: false,
      incremental: true,
      decorations: {
        activeMatchBackground: '#cdd6f4',
        activeMatchBorder: '#cdd6f4',
        activeMatchColorOverviewRuler: '#cdd6f4',
        matchBackground: '#45475a',
        matchBorder: '#cdd6f4',
        matchOverviewRuler: '#cdd6f4',
      },
    });
    expect(addon.clearDecorations).not.toHaveBeenCalled();
    api.findInPane('left', 'needle', { caseSensitive: true });
    expect(addon.clearDecorations).not.toHaveBeenCalled();
    api.findInPane('left', 'needle');
    expect(addon.clearDecorations).toHaveBeenCalledOnce();
    expect(addon.findNext).toHaveBeenLastCalledWith('needle', {
      caseSensitive: false,
      wholeWord: false,
      incremental: false,
      decorations: {
        activeMatchBackground: '#cdd6f4',
        activeMatchBorder: '#cdd6f4',
        activeMatchColorOverviewRuler: '#cdd6f4',
        matchBackground: '#45475a',
        matchBorder: '#cdd6f4',
        matchOverviewRuler: '#cdd6f4',
      },
    });

    const listener = vi.fn();
    const secondListener = vi.fn();
    const unsubscribe = api.onFindResultsInPane('left', listener);
    const unsubscribeSecond = api.onFindResultsInPane('left', secondListener);
    addon.emit({ resultIndex: 0, resultCount: 2 });
    expect(listener).toHaveBeenCalledExactlyOnceWith({ resultIndex: 0, resultCount: 2 });
    expect(secondListener).toHaveBeenCalledExactlyOnceWith({ resultIndex: 0, resultCount: 2 });
    unsubscribeSecond();
    addon.emit({ resultIndex: 1, resultCount: 2 });
    expect(listener).toHaveBeenCalledTimes(2);
    expect(secondListener).toHaveBeenCalledOnce();
    expect(mocks.sendInput).not.toHaveBeenCalled();

    api.detachPane('left');
    addon.emit({ resultIndex: 1, resultCount: 2 });
    expect(listener).toHaveBeenCalledTimes(2);
    const second = pane();
    api.attachToPane('right', 'a', second, false);
    expect(searchAddon('a')).toBe(addon);
    expect(api.findInPane('right', 'needle', { previous: true, wholeWord: true })).toBe(true);
    expect(addon.findPrevious).toHaveBeenCalledExactlyOnceWith('needle', {
      caseSensitive: false,
      wholeWord: true,
      incremental: false,
      decorations: {
        activeMatchBackground: '#cdd6f4',
        activeMatchBorder: '#cdd6f4',
        activeMatchColorOverviewRuler: '#cdd6f4',
        matchBackground: '#45475a',
        matchBorder: '#cdd6f4',
        matchOverviewRuler: '#cdd6f4',
      },
    });

    expect(addon.clearDecorations).toHaveBeenCalledOnce();
    expect(api.findInPane('right', '')).toBe(false);
    expect(addon.clearDecorations).toHaveBeenCalledTimes(2);
    api.findInPane('right', 'needle', { previous: true, wholeWord: true });
    expect(addon.clearDecorations).toHaveBeenCalledTimes(2);
    api.clearFindInPane('right');
    expect(addon.clearDecorations).toHaveBeenCalledTimes(3);
    expect(terminal('a').clearSelection).toHaveBeenCalledTimes(2);
    unsubscribe();
    addon.emit({ resultIndex: 1, resultCount: 2 });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('normalizes themed search decoration colors for the xterm addon', () => {
    render({ theme: {
      background: '#000000',
      foreground: '#abc',
      selectionBackground: 'rgb(10 20 30 / 50%)',
      selectionForeground: '#11223344',
      cursor: 'rgb(1, 2, 3)',
    } });
    api.attachToPane('left', 'theme-a', pane());
    const addon = searchAddon('theme-a');

    api.findInPane('left', 'needle');
    expect(addon.findNext).toHaveBeenLastCalledWith('needle', expect.objectContaining({
      decorations: {
        activeMatchBackground: '#010203',
        activeMatchBorder: '#112233',
        activeMatchColorOverviewRuler: '#112233',
        matchBackground: '#0a141e',
        matchBorder: '#010203',
        matchOverviewRuler: '#010203',
      },
    }));

    render({ theme: { background: '#000000', foreground: '#123456', cursor: 'rgb(999, 0, 0)' } });
    api.findInPane('left', 'needle');
    expect(addon.findNext).toHaveBeenLastCalledWith('needle', expect.objectContaining({
      decorations: expect.objectContaining({
        activeMatchBackground: '#123456',
        matchBorder: '#123456',
      }),
    }));
  });

  it('discards delayed layout work after another session reuses the same pane container', () => {
    const container = pane();
    api.attachToPane('left', 'old', container);
    const old = terminal('old');
    api.detachPane('left');
    api.attachToPane('left', 'new', container);
    flushFrames();
    flushFrames();
    expect(old.focus).not.toHaveBeenCalled();
    expect(mocks.resize.mock.calls.map(([sessionId]) => sessionId)).toEqual(['new', 'new']);
  });

  it('writes to both visible copies and retains the surviving copy when a split closes', () => {
    api.attachToPane('left', 'a', pane());
    const first = terminal('a');
    api.attachToPane('right', 'a', pane());
    api.writeData('a', '\x1b[2J');
    expect(first.write).toHaveBeenCalledExactlyOnceWith('\x1b[2J');
    api.detachPane('left');
    expect(first.dispose).toHaveBeenCalledOnce();
    const survivor = terminal('a');
    expect(survivor).not.toBe(first);
    expect(survivor.write).toHaveBeenCalledExactlyOnceWith('\x1b[2J');
    api.detachPane('right');
    expect(terminal('a')).toBe(survivor);
    expect(survivor.dispose).not.toHaveBeenCalled();
  });

  it('guards missing search panes and disposes search listeners on removal', () => {
    expect(api.findInPane('missing', 'needle')).toBe(false);
    api.clearFindInPane('missing');
    const first = pane();
    api.attachToPane('left', 'remove-me', first);
    const addon = searchAddon('remove-me');
    const listener = vi.fn();
    api.onFindResultsInPane('left', listener);
    expect(addon.listeners.size).toBe(1);

    api.remove('remove-me');
    expect(addon.listeners.size).toBe(0);
    addon.emit({ resultIndex: 0, resultCount: 1 });
    expect(listener).not.toHaveBeenCalled();
    expect(api.peek('remove-me')).toBeUndefined();
  });

  it('disposes removed sessions and prevents their queued resize callbacks', () => {
    api.attachToPane('left', 'a', pane());
    const visible = terminal('a');
    api.getOrCreate('b');
    const background = terminal('b');
    api.remove('a');
    api.remove('b');
    flushFrames();
    expect(visible.dispose).toHaveBeenCalledOnce();
    expect(background.dispose).toHaveBeenCalledOnce();
    expect(api.peek('a')).toBeUndefined();
    expect(api.peek('b')).toBeUndefined();
    expect(mocks.resize).not.toHaveBeenCalled();
  });

  it('applies settings to visible and background terminals without recreating them', () => {
    api.attachToPane('left', 'a', pane());
    api.getOrCreate('b');
    const visible = terminal('a');
    const background = terminal('b');
    render({ color: '#ffffff', cursor: 'bar', scrollback: 2000 });
    for (const instance of [visible, background]) {
      expect(instance.options).toMatchObject({ theme: { background: '#ffffff' }, cursorStyle: 'bar', scrollback: 2000 });
      expect(instance.dispose).not.toHaveBeenCalled();
    }
    api.setSessionFontSize('a', 20);
    expect(visible.options.fontSize).toBe(20);
    expect(background.options.fontSize).toBe(14);
    expect(mocks.resize).toHaveBeenCalledWith('a', 100, 30);
  });

  it('broadcasts input only from a selected session and honors changes to targets', () => {
    for (const id of ['a', 'b', 'c']) api.getOrCreate(id);
    api.setBroadcastTargets(['a', 'b']);
    terminal('a').input?.('\x1b[13;2u');
    terminal('c').input?.('own input');
    expect(mocks.sendInput.mock.calls).toEqual([['a', '\x1b[13;2u'], ['b', '\x1b[13;2u'], ['c', 'own input']]);
    mocks.sendInput.mockClear();
    api.setBroadcastTargets([]);
    terminal('a').input?.('one');
    expect(mocks.sendInput).toHaveBeenCalledExactlyOnceWith('a', 'one');
  });
});

describe('terminal clipboard', () => {
  type KeyHandler = (e: KeyboardEvent) => boolean;

  function keyHandler(sessionId: string): KeyHandler {
    const [[handler]] = terminal(sessionId).attachCustomKeyEventHandler.mock.calls as [[KeyHandler]];
    return handler;
  }

  function press(handler: KeyHandler, type: 'keydown' | 'keyup', init: KeyboardEventInit) {
    const event = new KeyboardEvent(type, { cancelable: true, ctrlKey: true, ...init });
    return { result: handler(event), prevented: event.defaultPrevented };
  }

  it('keeps a key that an app shortcut already used away from the CLI', () => {
    api.getOrCreate('a');
    const handler = keyHandler('a');
    const event = new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, cancelable: true });
    expect(handler(event)).toBe(true);
    event.preventDefault();
    expect(handler(event)).toBe(false);
  });

  it('sends one modified Enter without consuming other modified Enter keys', () => {
    api.getOrCreate('a');
    api.setBroadcastTargets(['a', 'b']);
    const handler = keyHandler('a');
    expect(press(handler, 'keydown', { key: 'Enter', shiftKey: true, ctrlKey: false })).toEqual({ result: false, prevented: true });
    expect(press(handler, 'keyup', { key: 'Enter', shiftKey: true, ctrlKey: false }).result).toBe(false);
    const data = '\x1b[13;2u';
    expect(mocks.sendInput.mock.calls).toEqual([['a', data], ['b', data]]);
    for (const modifiers of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      expect(press(handler, 'keydown', { key: 'Enter', shiftKey: true, ctrlKey: false, ...modifiers }).result).toBe(true);
    }
    expect(mocks.sendInput).toHaveBeenCalledTimes(2);
  });

  it('honors Win32 input negotiation per broadcast target, disable and terminal reset', () => {
    for (const id of ['a', 'b']) api.getOrCreate(id);
    type CsiHandler = [{ prefix: string; final: string }, (params: (number | number[])[]) => boolean];
    const calls = terminal('a').parser.registerCsiHandler.mock.calls as CsiHandler[];
    const enable = calls.find(([id]) => id.final === 'h')![1];
    const disable = calls.find(([id]) => id.final === 'l')![1];
    expect(enable([2004])).toBe(false);
    expect(enable([9001, 2004])).toBe(false);
    api.setBroadcastTargets(['a', 'b']);
    const handler = keyHandler('a');
    const pressEnter = () => press(handler, 'keydown', { key: 'Enter', shiftKey: true, ctrlKey: false });
    pressEnter();
    expect(mocks.sendInput.mock.calls).toEqual([
      ['a', '\x1b[13;28;13;1;16;1_\x1b[13;28;13;0;16;1_'], ['b', '\x1b[13;2u'],
    ]);
    expect(press(handler, 'keyup', { key: 'Enter', shiftKey: true, ctrlKey: false }).result).toBe(false);
    expect(mocks.sendInput).toHaveBeenCalledTimes(2);
    expect(disable([9001])).toBe(false);
    mocks.sendInput.mockClear();
    pressEnter();
    expect(mocks.sendInput).toHaveBeenCalledWith('a', '\x1b[13;2u');
    enable([9001]);
    const reset = terminal('a').parser.registerEscHandler.mock.calls[0][1];
    expect(reset()).toBe(false);
    mocks.sendInput.mockClear();
    pressEnter();
    expect(mocks.sendInput).toHaveBeenCalledWith('a', '\x1b[13;2u');
    enable([9001]);
    api.remove('a');
    api.getOrCreate('a');
    mocks.sendInput.mockClear();
    press(keyHandler('a'), 'keydown', { key: 'Enter', shiftKey: true, ctrlKey: false });
    expect(mocks.sendInput).toHaveBeenCalledWith('a', '\x1b[13;2u');
  });

  it('uses Claude Ctrl+J and each broadcast target\'s requested input protocol', () => {
    render({ sessions: [
      { id: 'claude', cliTool: 'claude' }, { id: 'codex', cliTool: 'codex' }, { id: 'remote', cliTool: 'claude' },
    ] });
    for (const id of ['claude', 'codex', 'remote']) api.getOrCreate(id);
    for (const id of ['claude', 'codex']) {
      const enable = terminal(id).parser.registerCsiHandler.mock.calls.find(([identifier]) => identifier.final === 'h')![1];
      enable([9001]);
    }
    api.setBroadcastTargets(['claude', 'codex', 'remote']);
    const handler = keyHandler('claude');
    expect(press(handler, 'keydown', { key: 'Enter', shiftKey: true, ctrlKey: false })).toEqual({ result: false, prevented: true });
    press(handler, 'keyup', { key: 'Enter', shiftKey: true, ctrlKey: false });
    expect(mocks.sendInput.mock.calls).toEqual([
      ['claude', '\n'],
      ['codex', '\x1b[13;28;13;1;16;1_\x1b[13;28;13;0;16;1_'],
      ['remote', '\x1b[13;2u'],
    ]);
  });

  it('uses current CLI metadata for an existing terminal, including legacy Claude sessions', () => {
    render({ sessions: [{ id: 'a', cliTool: 'codex' }] });
    api.getOrCreate('a');
    const enable = terminal('a').parser.registerCsiHandler.mock.calls.find(([identifier]) => identifier.final === 'h')![1];
    enable([9001]);
    render({ sessions: [{ id: 'a' }] });
    const handler = keyHandler('a');
    press(handler, 'keydown', { key: 'Enter', shiftKey: true, ctrlKey: false });
    expect(mocks.sendInput).toHaveBeenCalledExactlyOnceWith('a', '\n');
    mocks.sendInput.mockClear();
    render({ sessions: [{ id: 'a', cliTool: 'custom' }] });
    press(handler, 'keydown', { key: 'Enter', shiftKey: true, ctrlKey: false });
    expect(mocks.sendInput).toHaveBeenCalledExactlyOnceWith('a', '\x1b[13;28;13;1;16;1_\x1b[13;28;13;0;16;1_');
  });

  it('passes Escape and ordinary typing through after a Claude Windows newline', () => {
    render({ sessions: [{ id: 'a', cliTool: 'claude' }] });
    api.getOrCreate('a');
    const enable = terminal('a').parser.registerCsiHandler.mock.calls.find(([identifier]) => identifier.final === 'h')![1];
    enable([9001]);
    const handler = keyHandler('a');
    press(handler, 'keydown', { key: 'Enter', shiftKey: true, ctrlKey: false });
    expect(press(handler, 'keydown', { key: 'Escape', ctrlKey: false })).toEqual({ result: true, prevented: false });
    terminal('a').input?.('\x1b');
    terminal('a').input?.('hello');
    expect(mocks.sendInput.mock.calls).toEqual([['a', '\n'], ['a', '\x1b'], ['a', 'hello']]);
  });

  it('copies the trimmed selection once per Ctrl+C press and cancels only the keydown', () => {
    api.getOrCreate('a');
    const handler = keyHandler('a');
    terminal('a').selection = 'first line   \nsecond  ';

    expect(press(handler, 'keydown', { key: 'c' })).toEqual({ result: false, prevented: true });
    expect(press(handler, 'keyup', { key: 'c' })).toEqual({ result: false, prevented: false });
    expect(mocks.clipboard.writeText).toHaveBeenCalledExactlyOnceWith('first line\nsecond');
  });

  it('passes Ctrl+C through as SIGINT when nothing is selected', () => {
    api.getOrCreate('a');
    const handler = keyHandler('a');

    expect(press(handler, 'keydown', { key: 'c' })).toEqual({ result: true, prevented: false });
    expect(mocks.clipboard.writeText).not.toHaveBeenCalled();
  });

  it('copies on Ctrl+Shift+C keydown only, and never writes an empty selection', () => {
    api.getOrCreate('a');
    const handler = keyHandler('a');

    expect(press(handler, 'keydown', { key: 'C', shiftKey: true })).toEqual({ result: false, prevented: true });
    expect(mocks.clipboard.writeText).not.toHaveBeenCalled();

    terminal('a').selection = 'picked  ';
    expect(press(handler, 'keydown', { key: 'C', shiftKey: true }).result).toBe(false);
    expect(press(handler, 'keyup', { key: 'C', shiftKey: true }).result).toBe(false);
    expect(mocks.clipboard.writeText).toHaveBeenCalledExactlyOnceWith('picked');
  });

  it('leaves Ctrl+V to the native paste event without reading the clipboard', () => {
    api.getOrCreate('a');
    const handler = keyHandler('a');

    expect(press(handler, 'keydown', { key: 'v' })).toEqual({ result: false, prevented: false });
    expect(terminal('a').paste).not.toHaveBeenCalled();
    expect(mocks.clipboard.readText).not.toHaveBeenCalled();
  });

  // OSC 52 writes are honoured only for the pane the user is working in.
  function focusTerminal(sessionId: string): () => void {
    const fake = terminal(sessionId);
    fake.element ??= host.appendChild(document.createElement('div'));
    const input = fake.element.appendChild(document.createElement('textarea'));
    input.focus();
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    return () => { hasFocus.mockRestore(); input.remove(); };
  }

  it('forwards an OSC 52 write to the clipboard and consumes the sequence', () => {
    api.getOrCreate('a');
    const blur = focusTerminal('a');
    const [[code, handler]] = terminal('a').parser.registerOscHandler.mock.calls as [[number, (data: string) => boolean]];
    expect(code).toBe(52);

    expect(handler(`c;${Buffer.from('café\nline two', 'utf8').toString('base64')}`)).toBe(true);
    expect(mocks.clipboard.writeText).toHaveBeenCalledExactlyOnceWith('café\nline two');
    expect(handler('c;?')).toBe(true);
    expect(mocks.clipboard.writeText).toHaveBeenCalledOnce();
    blur();
  });

  it('drops an OSC 52 write from a terminal the user is not working in', () => {
    api.getOrCreate('a');
    api.getOrCreate('b');
    const blur = focusTerminal('a');
    const [[, background]] = terminal('b').parser.registerOscHandler.mock.calls as [[number, (data: string) => boolean]];

    // Still consumed, so the sequence never reaches the screen.
    expect(background(`c;${Buffer.from('hijack').toString('base64')}`)).toBe(true);
    expect(mocks.clipboard.writeText).not.toHaveBeenCalled();
    blur();
  });

  it('swallows a failed clipboard write from every copy path', async () => {
    // A plain function, not vi.fn(): vitest's mock tracks returned promises
    // itself, which marks a rejection as handled and would hide the bug.
    const writes: string[] = [];
    vi.stubGlobal('electronAPI', {
      session: mocks,
      clipboard: { writeText: (text: string) => { writes.push(text); return Promise.reject(new Error('ipc gone')); } },
    });
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      api.getOrCreate('a');
      const handler = keyHandler('a');
      terminal('a').selection = 'x';
      press(handler, 'keydown', { key: 'c' });
      press(handler, 'keydown', { key: 'C', shiftKey: true });
      const blur = focusTerminal('a');
      const [[, osc]] = terminal('a').parser.registerOscHandler.mock.calls as [[number, (data: string) => boolean]];
      expect(osc(`c;${Buffer.from('y').toString('base64')}`)).toBe(true);
      blur();
      expect(writes).toEqual(['x', 'x', 'y']);
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});

describe('terminal links', () => {
  type LinkActivate = (event: MouseEvent, uri: string) => void;

  /** The handler WebLinksAddon was constructed with — the regex-matched path. */
  function regexLink(sessionId: string): LinkActivate {
    const addon = terminal(sessionId).loadAddon.mock.calls
      .map(([addon]) => addon)
      .find(addon => addon instanceof mocks.FakeWebLinksAddon) as InstanceType<typeof mocks.FakeWebLinksAddon>;
    return addon.handler;
  }

  /** The `linkHandler` Terminal option — the OSC 8 hyperlink path. */
  function osc8Link(sessionId: string): LinkActivate {
    const { linkHandler } = terminal(sessionId).options as { linkHandler?: { activate: LinkActivate } };
    if (!linkHandler) throw new Error('no linkHandler: OSC 8 links fall back to xterm, which cannot open them');
    return linkHandler.activate;
  }

  const click = (init: MouseEventInit = {}) => new MouseEvent('click', init);

  it('opens an OSC 8 hyperlink in the system browser on Ctrl+click', () => {
    api.getOrCreate('a');
    osc8Link('a')(click({ ctrlKey: true }), 'https://example.com/');
    expect(mocks.shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://example.com/');
  });

  it('opens an OSC 8 hyperlink on Cmd+click', () => {
    api.getOrCreate('a');
    osc8Link('a')(click({ metaKey: true }), 'https://example.com/');
    expect(mocks.shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://example.com/');
  });

  it('ignores a bare click on either link kind, so remote output cannot navigate unprompted', () => {
    api.getOrCreate('a');
    osc8Link('a')(click(), 'https://example.com/');
    regexLink('a')(click(), 'https://example.com/');
    expect(mocks.shell.openExternal).not.toHaveBeenCalled();
  });

  it('pastes a file path into one session, even while typing goes to several', () => {
    render();
    api.getOrCreate('a');
    api.getOrCreate('b');
    api.setBroadcastTargets(['a', 'b']);
    mocks.sendInput.mockClear();
    (terminal('a').modes as { bracketedPasteMode?: boolean }).bracketedPasteMode = true;
    api.pasteInto('a', '/tmp/a.png ');
    api.pasteInto('b', '/tmp/b.png ');
    expect(mocks.sendInput.mock.calls).toEqual([['a', '\x1b[200~/tmp/a.png \x1b[201~'], ['b', '/tmp/b.png ']]);
  });

  it('gates regex-matched URLs the same way', () => {
    api.getOrCreate('a');
    regexLink('a')(click({ ctrlKey: true }), 'https://example.com/');
    expect(mocks.shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://example.com/');
  });

  it('leaves a Ctrl+click to a CLI that has mouse reporting on, so the link opens once', () => {
    api.getOrCreate('a');
    for (const mode of ['x10', 'vt200', 'drag', 'any'] as const) {
      terminal('a').modes.mouseTrackingMode = mode;
      osc8Link('a')(click({ ctrlKey: true }), 'https://example.com/');
      regexLink('a')(click({ ctrlKey: true }), 'https://example.com/');
    }
    expect(mocks.shell.openExternal).not.toHaveBeenCalled();
  });

  it('opens on Ctrl+Shift+click while mouse reporting is on, since Shift keeps the click local', () => {
    api.getOrCreate('a');
    terminal('a').modes.mouseTrackingMode = 'vt200';
    osc8Link('a')(click({ ctrlKey: true, shiftKey: true }), 'https://example.com/osc8');
    regexLink('a')(click({ ctrlKey: true, shiftKey: true }), 'https://example.com/regex');
    expect(mocks.shell.openExternal.mock.calls).toEqual([['https://example.com/osc8'], ['https://example.com/regex']]);
  });

  it('opens on Ctrl+click again once the CLI turns mouse reporting off', () => {
    api.getOrCreate('a');
    terminal('a').modes.mouseTrackingMode = 'any';
    osc8Link('a')(click({ ctrlKey: true }), 'https://example.com/');
    terminal('a').modes.mouseTrackingMode = 'none';
    osc8Link('a')(click({ ctrlKey: true }), 'https://example.com/');
    expect(mocks.shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://example.com/');
  });

  it('on macOS, Shift does not keep the click local, matching xterm', () => {
    vi.stubGlobal('electronAPI', { ...window.electronAPI, platform: 'darwin' });
    api.getOrCreate('a');
    terminal('a').modes.mouseTrackingMode = 'vt200';
    osc8Link('a')(click({ metaKey: true, shiftKey: true }), 'https://example.com/');
    expect(mocks.shell.openExternal).not.toHaveBeenCalled();
  });
});
