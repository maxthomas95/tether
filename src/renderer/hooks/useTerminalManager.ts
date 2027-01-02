import { useRef, useCallback, useEffect, useMemo, useState } from 'react';
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon, type ISearchDecorationOptions, type ISearchResultChangeEvent } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import type { PaneId } from '../../shared/layout-types';
import { canWriteOsc52Clipboard, decodeOsc52Write } from '../utils/osc52';
import { DEFAULT_TERMINAL_FONT, loadTerminalFont } from '../styles/terminal-fonts';
import { EarlyOutput } from '../lib/early-output';
import { isTypedText, reportPipActivity } from '../lib/pip-activity';
import { PromptMarkerTracker } from '../lib/prompt-markers';
import { attachWebglRenderer, type AttachedWebgl, type WebglFallbackReason } from '../lib/terminal-webgl';
import { encodeShiftEnter } from '../utils/terminal-input';
import type { SessionInfo } from '../../shared/types';

interface ManagedTerminal {
  terminal: Terminal;
  fitAddon: FitAddon;
  searchAddon: SearchAddon;
  linksAddon: WebLinksAddon;
  promptMarkers: PromptMarkerTracker;
}

interface PaneEntry {
  sessionId: string;
  terminal: Terminal;
  fitAddon: FitAddon;
  searchAddon: SearchAddon;
  searchResultsDisposable?: { dispose: () => void };
  lastFindOptions?: NormalizedFindOptions;
  linksAddon: WebLinksAddon;
  promptMarkers: PromptMarkerTracker;
  webgl?: AttachedWebgl | null;
  container: HTMLDivElement | null;
}

interface NormalizedFindOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
}

function fitVisiblePane(entry: PaneEntry): void {
  const { container, terminal, fitAddon, sessionId } = entry;
  // FitAddon clamps a zero-size container to 2x1. Preserve the remote PTY's
  // last usable size during hidden/detached layout transitions instead.
  if (!container?.isConnected || container.clientWidth <= 0 || container.clientHeight <= 0) return;
  if (terminal.element?.parentElement !== container) return;
  try {
    fitAddon.fit();
    window.electronAPI.session.resize(sessionId, terminal.cols, terminal.rows);
  } catch {
    // The terminal may have been disposed during a layout change.
  }
}

/**
 * Read the terminal font stack from the `--font-mono-terminal` CSS variable
 * (defined in tokens.css). This is the seam that lets a future "Terminal font
 * family" user setting override only the terminal pane — `--font-mono-ui`
 * stays locked to the Tether identity face.
 */
function getTerminalFontFamily(): string {
  if (typeof window === 'undefined' || !document.documentElement) {
    return DEFAULT_TERMINAL_FONT;
  }
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue('--font-mono-terminal')
    .trim();
  return value || DEFAULT_TERMINAL_FONT;
}

export type TerminalCursorStyle = 'block' | 'underline' | 'bar';

const BASE_TERMINAL_OPTIONS = {
  fontSize: 14,
  allowProposedApi: true,
} as const;

function trimSelectionTrailingSpaces(text: string): string {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    let end = lines[i].length;
    while (end > 0 && lines[i][end - 1] === ' ') end--;
    if (end < lines[i].length) lines[i] = lines[i].slice(0, end);
  }
  return lines.join('\n');
}

function writeClipboard(text: string): void {
  void window.electronAPI.clipboard.writeText(text).catch(() => {});
}

/**
 * Whether xterm also reported this click to the CLI as mouse input. That happens
 * while the CLI has mouse reporting on (Codex's TUI, Claude Code's full-screen
 * rendering, vim), unless the click forces a local selection the way xterm's
 * SelectionService decides it: Shift, or on macOS Option when
 * macOptionClickForcesSelection is set.
 */
function clickReachesCli(terminal: Terminal, event: MouseEvent): boolean {
  if (terminal.modes.mouseTrackingMode === 'none') return false;
  const forcesSelection = window.electronAPI.platform === 'darwin'
    ? event.altKey && terminal.options.macOptionClickForcesSelection === true
    : event.shiftKey;
  return !forcesSelection;
}

/**
 * Opens a terminal link in the system browser, gated on Ctrl/Cmd. Shared by the
 * regex matcher (WebLinksAddon) and xterm's OSC 8 hyperlink path so a link obeys
 * the same policy however it was written into the pane.
 *
 * A click the CLI also received is left to the CLI, the way a native terminal
 * hands clicks to an app that asked for the mouse. Codex opens links itself on
 * any click, so opening here too launched every link twice. Ctrl+Shift+click
 * keeps the click local and still opens the link for a CLI that doesn't.
 */
function activateLink(terminal: Terminal, event: MouseEvent, uri: string): void {
  if (!event.ctrlKey && !event.metaKey) return;
  if (clickReachesCli(terminal, event)) return;
  void window.electronAPI.shell.openExternal(uri);
}

function copySelection(terminal: Terminal, e: KeyboardEvent): false {
  if (e.type === 'keydown') {
    e.preventDefault();
    if (terminal.hasSelection()) writeClipboard(trimSelectionTrailingSpaces(terminal.getSelection()));
  }
  return false;
}

/**
 * Scrollback buffer size constants. xterm.js's built-in default is 1000 lines,
 * which agent sessions blow past almost instantly. Tether's default is 10k.
 * The setting is exposed in Settings → Terminal and persisted via
 * `config.set('terminalScrollback', String(n))`.
 */
export const DEFAULT_SCROLLBACK = 10000;
export const MIN_SCROLLBACK = 100;
export const MAX_SCROLLBACK = 100000;

export function clampScrollback(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return DEFAULT_SCROLLBACK;
  }
  return Math.max(MIN_SCROLLBACK, Math.min(MAX_SCROLLBACK, Math.floor(value)));
}

export interface TerminalManagerAPI {
  getOrCreate: (sessionId: string) => ManagedTerminal;
  peek: (sessionId: string) => Terminal | undefined;
  writeData: (sessionId: string, data: string) => void;
  attachToPane: (paneId: PaneId, sessionId: string | null, container: HTMLDivElement, focusOnAttach?: boolean) => void;
  detachPane: (paneId: PaneId) => void;
  fitPane: (paneId: PaneId) => void;
  focusPane: (paneId: PaneId) => void;
  findInPane: (paneId: PaneId, term: string, options?: { caseSensitive?: boolean; wholeWord?: boolean; previous?: boolean; incremental?: boolean }) => boolean;
  clearFindInPane: (paneId: PaneId) => void;
  onFindResultsInPane: (paneId: PaneId, listener: (event: ISearchResultChangeEvent) => void) => () => void;
  /** Jump to the previous or next OSC 133 prompt marker in this pane. Returns false when none exists. */
  jumpPromptInPane: (paneId: PaneId, direction: 'prev' | 'next') => boolean;
  setSessionFontSize: (sessionId: string, fontSize: number) => void;
  setBroadcastTargets: (sessionIds: readonly string[]) => void;
  /** Paste text into this one session, even while typing goes to several. */
  pasteInto: (sessionId: string, text: string) => void;
  remove: (sessionId: string) => void;
}

export function useTerminalManager(
  xtermTheme?: ITheme,
  fontFamilyTrigger?: string,
  cursorStyle: TerminalCursorStyle = 'block',
  cursorBlink: boolean = true,
  scrollback?: number,
  sessions: readonly Pick<SessionInfo, 'id' | 'cliTool'>[] = [],
  webglEnabled: boolean = false,
  onWebglFallback?: (reason: WebglFallbackReason) => void,
): TerminalManagerAPI {
  const panes = useRef(new Map<PaneId, PaneEntry>());
  const backgroundTerminals = useRef(new Map<string, ManagedTerminal>());
  const searchResultListeners = useRef(new Map<PaneId, Set<(event: ISearchResultChangeEvent) => void>>());
  const broadcastTargets = useRef(new Set<string>());
  const [earlyOutput] = useState(() => new EarlyOutput());
  const win32InputModes = useRef(new Map<string, boolean>());
  const sessionCliTools = useRef(new Map<string, SessionInfo['cliTool']>());
  sessionCliTools.current = new Map(sessions.map(session => [session.id, session.cliTool ?? 'claude']));
  const themeRef = useRef<ITheme | undefined>(xtermTheme);
  const cursorStyleRef = useRef<TerminalCursorStyle>(cursorStyle);
  const cursorBlinkRef = useRef<boolean>(cursorBlink);
  const scrollbackRef = useRef<number>(clampScrollback(scrollback));
  const webglEnabledRef = useRef<boolean>(webglEnabled);
  webglEnabledRef.current = webglEnabled;
  const onWebglFallbackRef = useRef(onWebglFallback);
  onWebglFallbackRef.current = onWebglFallback;
  const resolvedFontFamily = fontFamilyTrigger === undefined
    ? getTerminalFontFamily()
    : fontFamilyTrigger.trim() || DEFAULT_TERMINAL_FONT;
  const fontFamilyRef = useRef(resolvedFontFamily);
  fontFamilyRef.current = resolvedFontFamily;

  // Update theme on all existing terminals when it changes
  useEffect(() => {
    themeRef.current = xtermTheme;
    if (!xtermTheme) return;
    for (const entry of panes.current.values()) {
      entry.terminal.options.theme = xtermTheme;
    }
    for (const managed of backgroundTerminals.current.values()) {
      managed.terminal.options.theme = xtermTheme;
    }
  }, [xtermTheme]);

  // App's CSS effect runs after this hook's effects. Use the saved preset
  // directly and wait for its webfont before xterm measures the new columns.
  useEffect(() => {
    const family = resolvedFontFamily;
    let cancelled = false;
    void loadTerminalFont(family).catch(() => {}).then(() => {
      if (cancelled) return;
      for (const entry of panes.current.values()) {
        entry.terminal.options.fontFamily = family;
        fitVisiblePane(entry);
      }
      for (const managed of backgroundTerminals.current.values()) {
        managed.terminal.options.fontFamily = family;
      }
    });
    return () => { cancelled = true; };
  }, [resolvedFontFamily]);

  // Propagate cursor shape + blink to every live terminal when the user
  // changes the setting. Mirrors the theme/font-family pattern above.
  useEffect(() => {
    cursorStyleRef.current = cursorStyle;
    cursorBlinkRef.current = cursorBlink;
    for (const entry of panes.current.values()) {
      entry.terminal.options.cursorStyle = cursorStyle;
      entry.terminal.options.cursorBlink = cursorBlink;
    }
    for (const managed of backgroundTerminals.current.values()) {
      managed.terminal.options.cursorStyle = cursorStyle;
      managed.terminal.options.cursorBlink = cursorBlink;
    }
  }, [cursorStyle, cursorBlink]);

  // Push scrollback changes to all live terminals so the setting takes effect
  // without requiring the user to recreate panes. xterm.js trims the existing
  // buffer if you shrink the value, so we clamp before assignment.
  useEffect(() => {
    const next = clampScrollback(scrollback);
    scrollbackRef.current = next;
    for (const entry of panes.current.values()) {
      entry.terminal.options.scrollback = next;
    }
    for (const managed of backgroundTerminals.current.values()) {
      managed.terminal.options.scrollback = next;
    }
  }, [scrollback]);

  // Attach or dispose the optional WebGL renderer across currently mounted panes
  // whenever the setting toggles. Background terminals remain DOM-only (0 GPU contexts).
  useEffect(() => {
    for (const entry of panes.current.values()) {
      if (webglEnabled) {
        if (!entry.webgl && entry.terminal.element) {
          entry.webgl = attachWebglRenderer(entry.terminal, reason => {
            entry.webgl = null;
            onWebglFallbackRef.current?.(reason);
          });
        }
      } else if (entry.webgl) {
        entry.webgl.dispose();
        entry.webgl = null;
      }
    }
  }, [webglEnabled]);

  const sendInput = useCallback((sessionId: string, data: string) => {
    const targets = broadcastTargets.current;
    if (targets.size > 1 && targets.has(sessionId)) {
      for (const targetId of targets) {
        window.electronAPI.session.sendInput(targetId, data);
      }
      return;
    }

    window.electronAPI.session.sendInput(sessionId, data);
  }, []);

  const setBroadcastTargets = useCallback((sessionIds: readonly string[]) => {
    broadcastTargets.current = new Set(sessionIds);
  }, []);

  const sendNewline = useCallback((sessionId: string) => {
    const targets = broadcastTargets.current;
    const destinationIds = targets.size > 1 && targets.has(sessionId) ? targets : [sessionId];
    for (const targetId of destinationIds) {
      window.electronAPI.session.sendInput(targetId, encodeShiftEnter(
        win32InputModes.current.get(targetId) === true,
        sessionCliTools.current.get(targetId),
      ));
    }
  }, []);

  const createTerminal = useCallback((sessionId: string): ManagedTerminal => {
    const family = fontFamilyRef.current;
    const terminal = new Terminal({
      ...BASE_TERMINAL_OPTIONS,
      // OSC 8 hyperlinks — emitted by Claude Code's login flow and many other
      // TUIs — never reach WebLinksAddon; xterm resolves them through its own
      // OSC link provider. With no linkHandler that provider falls back to
      // xterm's default, which opens a blank `window.open()` so it can clear
      // the opener before assigning `location.href`. Tether's
      // setWindowOpenHandler denies every window open, so that call returns
      // null and the link silently never opens. Handling them here fixes that
      // and applies the same Ctrl/Cmd gate the regex matcher uses — xterm's
      // default prompts on a bare click, which would let remote output raise a
      // navigation dialog without a modifier.
      linkHandler: { activate: (event, uri) => activateLink(terminal, event, uri) },
      cursorStyle: cursorStyleRef.current,
      cursorBlink: cursorBlinkRef.current,
      // A pending font effect will apply the chosen face once loaded. Start
      // with a stable fallback so a restored pane never measures a webfont
      // before its bytes arrive, then keeps those fallback column metrics.
      fontFamily: !document.fonts || document.fonts.check(`14px ${family}`) ? family : 'monospace',
      scrollback: scrollbackRef.current,
      theme: themeRef.current,
    });
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);

    const searchAddon = new SearchAddon();
    terminal.loadAddon(searchAddon);

    const linksAddon = new WebLinksAddon((event, uri) => activateLink(terminal, event, uri));
    terminal.loadAddon(linksAddon);

    // OSC 52 clipboard bridge. Claude Code's fullscreen rendering (and many
    // other TUIs) copy to the clipboard by emitting `ESC ] 52` sequences — the
    // only copy path that reaches the *local* machine over SSH, where the remote
    // CLI can't touch it directly. xterm.js ships no OSC 52 handler, so without
    // this the copy is silently dropped. Disposed automatically with the
    // terminal. Write-only: see decodeOsc52Write.
    terminal.parser.registerOscHandler(52, (data: string) => {
      const text = decodeOsc52Write(data);
      if (text !== null && canWriteOsc52Clipboard(document.hasFocus(), terminal.element, document.activeElement)) {
        writeClipboard(text);
      }
      return true;
    });

    const promptMarkers = new PromptMarkerTracker();
    // Passive OSC 133 prompt/command boundary tracking for jump navigation and
    // scrollbar ticks. Returning false keeps every terminal byte untouched.
    terminal.parser.registerOscHandler(133, (data: string) => {
      promptMarkers.recordOsc133(terminal, data, getPromptOverviewColors(themeRef.current));
      return false;
    });

    // Observe terminal input negotiation through xterm's parser. Returning
    // false leaves normal terminal processing and all PTY output untouched.
    for (const [final, enabled] of [['h', true], ['l', false]] as const) {
      terminal.parser.registerCsiHandler({ prefix: '?', final }, params => {
        if (params.includes(9001)) win32InputModes.current.set(sessionId, enabled);
        return false;
      });
    }
    terminal.parser.registerEscHandler({ final: 'c' }, () => {
      win32InputModes.current.delete(sessionId);
      return false;
    });

    // Wire up input forwarding. Pip's typing signal follows the PTY write and
    // never delays or changes it. xterm fires onKey and then onData for one
    // keystroke, so the key event says what kind of input the next write is.
    // Input with no key event counts only when it is text: xterm also sends
    // focus reports, query replies and mouse reports through onData.
    let pendingKey: 'key' | 'submit' | null = null;
    terminal.onData((data: string) => {
      sendInput(sessionId, data);
      const key = pendingKey;
      pendingKey = null;
      if (key) reportPipActivity(sessionId, key === 'submit');
      else if (isTypedText(data)) reportPipActivity(sessionId);
    });
    terminal.onKey(({ domEvent }) => {
      const plainEnter = domEvent.key === 'Enter' && !domEvent.shiftKey && !domEvent.ctrlKey && !domEvent.altKey && !domEvent.metaKey;
      pendingKey = plainEnter ? 'submit' : 'key';
    });

    terminal.attachCustomKeyEventHandler((e: KeyboardEvent) => {
      // An app shortcut already used this key, so the CLI must not get it too.
      if (e.defaultPrevented) return false;

      const ctrl = e.ctrlKey || e.metaKey;

      // Use the input protocol requested by each CLI. Native Windows Codex
      // requests Win32 key events; CSI-u appears as literal text there.
      if (e.key === 'Enter' && e.shiftKey && !ctrl && !e.altKey) {
        if (e.type === 'keydown') {
          e.preventDefault();
          sendNewline(sessionId);
          reportPipActivity(sessionId);
        }
        return false;
      }

      // Ctrl+C with selection → copy to clipboard
      if (ctrl && e.key === 'c' && terminal.hasSelection()) return copySelection(terminal, e);

      // Ctrl+V → no preventDefault: the native paste event reaches xterm, which
      // applies bracketed paste, so the renderer never reads the clipboard.
      // Still return false, or xterm sends ^V and cancels that paste event.
      if (ctrl && e.key === 'v' && e.type === 'keydown') {
        return false;
      }

      // Ctrl+Shift+C → copy the selection, never passed through
      if (ctrl && e.shiftKey && e.key === 'C') return copySelection(terminal, e);

      return true;
    });

    const early = earlyOutput.take(sessionId);
    if (early) terminal.write(early);

    return { terminal, fitAddon, searchAddon, linksAddon, promptMarkers };
  }, [earlyOutput, sendInput, sendNewline]);

  // Get or create a background terminal for sessions not in any visible pane
  const getOrCreate = useCallback((sessionId: string): ManagedTerminal => {
    let managed = backgroundTerminals.current.get(sessionId);
    if (!managed) {
      managed = createTerminal(sessionId);
      backgroundTerminals.current.set(sessionId, managed);
    }
    return managed;
  }, [createTerminal]);

  // Look up the terminal for a session (pane-mounted or backgrounded)
  // without creating one. For read-only peeks — e.g. the sidebar hover
  // preview — that must never instantiate a terminal just from a hover.
  const peek = useCallback((sessionId: string): Terminal | undefined => {
    const bg = backgroundTerminals.current.get(sessionId);
    if (bg) return bg.terminal;
    for (const entry of panes.current.values()) {
      if (entry.sessionId === sessionId) return entry.terminal;
    }
    return undefined;
  }, []);

  const pasteInto = useCallback((sessionId: string, text: string) => {
    const bracketed = peek(sessionId)?.modes.bracketedPasteMode;
    window.electronAPI.session.sendInput(sessionId, bracketed ? `\x1b[200~${text}\x1b[201~` : text);
  }, [peek]);

  // Write data to ALL panes showing this session + background terminal
  const writeData = useCallback((sessionId: string, data: string) => {
    // Write to background terminal if exists
    const bg = backgroundTerminals.current.get(sessionId);
    let written = false;
    if (bg) {
      bg.terminal.write(data);
      written = true;
    }

    // Write to all panes showing this session
    for (const entry of panes.current.values()) {
      if (entry.sessionId === sessionId) {
        entry.terminal.write(data);
        written = true;
      }
    }
    if (!written) earlyOutput.hold(sessionId, data);
  }, [earlyOutput]);

  // Attach a terminal to a pane container
  const attachToPane = useCallback((paneId: PaneId, sessionId: string | null, container: HTMLDivElement, focusOnAttach = true) => {
    if (sessionId === null) return;

    let terminal: Terminal;
    let fitAddon: FitAddon;
    let searchAddon: SearchAddon;
    let linksAddon: WebLinksAddon;
    let promptMarkers: PromptMarkerTracker;

    // Reuse background terminal if it exists — it has the scrollback buffer
    const bg = backgroundTerminals.current.get(sessionId);
    let wasBackground = false;
    if (bg) {
      terminal = bg.terminal;
      fitAddon = bg.fitAddon;
      searchAddon = bg.searchAddon;
      linksAddon = bg.linksAddon;
      promptMarkers = bg.promptMarkers;
      backgroundTerminals.current.delete(sessionId);
      wasBackground = true;

      if (!terminal.element) {
        terminal.open(container);
      } else {
        container.appendChild(terminal.element);
      }
    } else {
      // No background terminal — create fresh
      const managed = createTerminal(sessionId);
      terminal = managed.terminal;
      fitAddon = managed.fitAddon;
      searchAddon = managed.searchAddon;
      linksAddon = managed.linksAddon;
      promptMarkers = managed.promptMarkers;
      terminal.open(container);
    }

    const paneEntry: PaneEntry = { sessionId, terminal, fitAddon, searchAddon, linksAddon, promptMarkers, container };
    if (webglEnabledRef.current) {
      paneEntry.webgl = attachWebglRenderer(terminal, reason => {
        paneEntry.webgl = null;
        onWebglFallbackRef.current?.(reason);
      });
    }
    paneEntry.searchResultsDisposable = searchAddon.onDidChangeResults((event) => {
      const listeners = searchResultListeners.current.get(paneId);
      if (!listeners) return;
      for (const listener of listeners) listener(event);
    });
    panes.current.set(paneId, paneEntry);

    // Fit after the layout has settled — a single rAF can be too early for
    // flex containers that haven't received their final dimensions yet.
    const doFit = () => {
      if (panes.current.get(paneId) !== paneEntry) return;
      fitVisiblePane(paneEntry);
    };
    requestAnimationFrame(() => {
      if (panes.current.get(paneId) !== paneEntry) return;
      doFit();
      if (wasBackground) {
        // After DOM reattachment, xterm.js's renderer and viewport may be
        // stale — the renderer skips paints while the element is detached,
        // and the viewport's scroll area can desync. Force a full repaint
        // and scroll-area recalculation so scrollback works again.
        terminal.refresh(0, terminal.rows - 1);
        terminal.scrollToBottom();
      }
      if (focusOnAttach) terminal.focus();
      // Second fit after another frame to catch late layout shifts
      requestAnimationFrame(doFit);
    });
  }, [createTerminal]);

  // Detach a pane's terminal
  const detachPane = useCallback((paneId: PaneId) => {
    const entry = panes.current.get(paneId);
    if (!entry) return;

    const { sessionId, terminal, fitAddon, searchAddon, linksAddon, promptMarkers } = entry;
    entry.webgl?.dispose();
    entry.webgl = null;
    entry.searchResultsDisposable?.dispose();
    searchResultListeners.current.delete(paneId);

    // Check if any OTHER pane shows this session
    let otherPaneExists = false;
    for (const [id, e] of panes.current.entries()) {
      if (id !== paneId && e.sessionId === sessionId) {
        otherPaneExists = true;
        break;
      }
    }

    // If no other pane shows this session, keep the existing terminal as a
    // background terminal so the scrollback buffer is preserved.
    if (!otherPaneExists && !backgroundTerminals.current.has(sessionId)) {
      // Detach from the DOM without disposing — the buffer stays intact
      if (terminal.element?.parentElement) {
        terminal.element.parentElement.removeChild(terminal.element);
      }
      backgroundTerminals.current.set(sessionId, { terminal, fitAddon, searchAddon, linksAddon, promptMarkers });
    } else {
      promptMarkers.dispose();
      terminal.dispose();
    }

    panes.current.delete(paneId);
  }, []);

  // Fit a specific pane and send resize IPC
  const fitPane = useCallback((paneId: PaneId) => {
    const entry = panes.current.get(paneId);
    if (!entry) return;
    fitVisiblePane(entry);
  }, []);

  // Apply a font size to all terminals (panes + background) for a session,
  // then refit visible panes so the dimensions stay accurate.
  const setSessionFontSize = useCallback((sessionId: string, fontSize: number) => {
    const bg = backgroundTerminals.current.get(sessionId);
    if (bg && bg.terminal.options.fontSize !== fontSize) {
      bg.terminal.options.fontSize = fontSize;
    }
    for (const entry of panes.current.values()) {
      if (entry.sessionId !== sessionId) continue;
      if (entry.terminal.options.fontSize === fontSize) continue;
      entry.terminal.options.fontSize = fontSize;
      fitVisiblePane(entry);
    }
  }, []);

  // Focus a specific pane's terminal
  const focusPane = useCallback((paneId: PaneId) => {
    const entry = panes.current.get(paneId);
    if (!entry) return;
    entry.terminal.focus();
    fitVisiblePane(entry);
  }, []);

  const findInPane = useCallback<TerminalManagerAPI['findInPane']>((paneId, term, options = {}) => {
    const entry = panes.current.get(paneId);
    if (!entry) return false;
    if (!term) {
      clearFindEntry(entry);
      return false;
    }
    const normalizedOptions: NormalizedFindOptions = {
      caseSensitive: options.caseSensitive ?? false,
      wholeWord: options.wholeWord ?? false,
    };
    if (hasFindOptionChange(entry.lastFindOptions, normalizedOptions)) {
      entry.searchAddon.clearDecorations();
    }
    entry.lastFindOptions = normalizedOptions;
    const searchOptions = {
      ...normalizedOptions,
      incremental: options.incremental ?? false,
      decorations: getSearchDecorations(themeRef.current),
    };
    return options.previous
      ? entry.searchAddon.findPrevious(term, searchOptions)
      : entry.searchAddon.findNext(term, searchOptions);
  }, []);

  const clearFindInPane = useCallback((paneId: PaneId) => {
    const entry = panes.current.get(paneId);
    if (entry) clearFindEntry(entry);
  }, []);

  const onFindResultsInPane = useCallback<TerminalManagerAPI['onFindResultsInPane']>((paneId, listener) => {
    let listeners = searchResultListeners.current.get(paneId);
    if (!listeners) {
      listeners = new Set();
      searchResultListeners.current.set(paneId, listeners);
    }
    listeners.add(listener);
    return () => {
      const current = searchResultListeners.current.get(paneId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) searchResultListeners.current.delete(paneId);
    };
  }, []);

  const jumpPromptInPane = useCallback<TerminalManagerAPI['jumpPromptInPane']>((paneId, direction) => {
    const entry = panes.current.get(paneId);
    if (!entry) return false;
    return entry.promptMarkers.jump(entry.terminal, direction);
  }, []);

  // Remove ALL terminals for a session (panes + background)
  const remove = useCallback((sessionId: string) => {
    win32InputModes.current.delete(sessionId);
    // Remove from panes
    for (const [paneId, entry] of panes.current.entries()) {
      if (entry.sessionId === sessionId) {
        entry.webgl?.dispose();
        entry.promptMarkers.dispose();
        entry.searchResultsDisposable?.dispose();
        searchResultListeners.current.delete(paneId);
        entry.terminal.dispose();
        panes.current.delete(paneId);
      }
    }
    // Remove background terminal
    const bg = backgroundTerminals.current.get(sessionId);
    if (bg) {
      bg.promptMarkers.dispose();
      bg.terminal.dispose();
      backgroundTerminals.current.delete(sessionId);
    }
  }, []);

  // Cleanup all terminals on unmount
  useEffect(() => {
    return () => {
      for (const entry of panes.current.values()) {
        entry.webgl?.dispose();
        entry.promptMarkers.dispose();
        entry.searchResultsDisposable?.dispose();
        entry.terminal.dispose();
      }
      panes.current.clear();
      for (const managed of backgroundTerminals.current.values()) {
        managed.promptMarkers.dispose();
        managed.terminal.dispose();
      }
      backgroundTerminals.current.clear();
      win32InputModes.current.clear();
    };
  }, []);

  return useMemo<TerminalManagerAPI>(() => ({
    getOrCreate,
    peek,
    writeData,
    attachToPane,
    detachPane,
    fitPane,
    focusPane,
    findInPane,
    clearFindInPane,
    onFindResultsInPane,
    jumpPromptInPane,
    setSessionFontSize,
    setBroadcastTargets,
    pasteInto,
    remove,
  }), [getOrCreate, peek, writeData, attachToPane, detachPane, fitPane, focusPane, findInPane, clearFindInPane, onFindResultsInPane, jumpPromptInPane, setSessionFontSize, setBroadcastTargets, pasteInto, remove]);
}

function clearFindEntry(entry: PaneEntry): void {
  entry.searchAddon.clearDecorations();
  entry.terminal.clearSelection();
  entry.lastFindOptions = undefined;
}

function hasFindOptionChange(previous: NormalizedFindOptions | undefined, next: NormalizedFindOptions): boolean {
  return Boolean(previous && (previous.caseSensitive !== next.caseSensitive || previous.wholeWord !== next.wholeWord));
}

function getPromptOverviewColors(theme: ITheme | undefined): { promptColor: string; errorColor: string } {
  return {
    promptColor: normalizeHexColor(theme?.blue) ?? normalizeHexColor(theme?.cyan) ?? '#5fa8ff',
    errorColor: normalizeHexColor(theme?.red) ?? '#f87171',
  };
}

function getSearchDecorations(theme: ITheme | undefined): ISearchDecorationOptions {
  const foreground = normalizeHexColor(theme?.foreground) ?? '#cdd6f4';
  const selectionBackground = normalizeHexColor(theme?.selectionBackground) ?? '#45475a';
  const selectionForeground = normalizeHexColor(theme?.selectionForeground) ?? foreground;
  const accent = normalizeHexColor(theme?.cursor) ?? foreground;

  return {
    matchBackground: selectionBackground,
    matchBorder: accent,
    matchOverviewRuler: accent,
    activeMatchBackground: accent,
    activeMatchBorder: selectionForeground,
    activeMatchColorOverviewRuler: selectionForeground,
  };
}

function normalizeHexColor(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  const short = /^#([0-9a-f]{3})$/i.exec(trimmed);
  if (short) {
    return `#${short[1].split('').map(ch => ch + ch).join('').toLowerCase()}`;
  }
  const full = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(trimmed);
  if (full) return `#${full[1].toLowerCase()}`;
  const rgb = /^rgba?\(\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(?:\s*[/,]\s*[\d.]+%?)?\s*\)$/i.exec(trimmed)
    ?? /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i.exec(trimmed);
  if (!rgb) return undefined;
  const channels = rgb.slice(1, 4).map(Number);
  if (channels.some(channel => !Number.isInteger(channel) || channel < 0 || channel > 255)) return undefined;
  return `#${channels.map(channel => channel.toString(16).padStart(2, '0')).join('')}`;
}
