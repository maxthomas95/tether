import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import type { EnvironmentInfo, SessionInfo } from '../../shared/types';
import { abbreviatePath } from '../utils/paths';
import '../styles/companion-shell.css';

interface CompanionShellDrawerProps {
  sessionId: string;
  session: SessionInfo | undefined;
  environment?: EnvironmentInfo;
  visible: boolean;
  xtermTheme: ITheme;
  fontFamily: string;
  fontSize: number;
  onHide: () => void;
  onKill: () => void;
}

type ShellStatus = 'connecting' | 'live' | 'exited' | 'error';

const DEFAULT_HEIGHT = 210;
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 460;

export function CompanionShellDrawer({
  sessionId,
  session,
  environment,
  visible,
  xtermTheme,
  fontFamily,
  fontSize,
  onHide,
  onKill,
}: Readonly<CompanionShellDrawerProps>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const [height, setHeight] = useState(DEFAULT_HEIGHT);
  const [status, setStatus] = useState<ShellStatus>('connecting');
  const [shellLabel, setShellLabel] = useState('Shell');
  const [error, setError] = useState<string | null>(null);
  const [launchCount, setLaunchCount] = useState(0);

  const openShell = useCallback(() => {
    const term = terminalRef.current;
    const fitAddon = fitAddonRef.current;
    if (!term || !fitAddon) return;
    try { fitAddon.fit(); } catch { /* ignore initial hidden fit */ }
    const cols = Math.max(20, term.cols || 80);
    const rows = Math.max(5, term.rows || 12);
    setStatus('connecting');
    setError(null);
    void window.electronAPI.companionShell.open(sessionId, cols, rows)
      .then((res) => {
        setShellLabel(res.shellLabel || 'Shell');
        setStatus('live');
        if (visible) term.focus();
      })
      .catch((err) => {
        const message = err instanceof Error ? err.message : String(err);
        setError(message);
        setStatus('error');
      });
  }, [sessionId, visible]);

  // Create and wire xterm instance once per sessionId
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      cursorBlink: true,
      scrollback: 2000,
      fontFamily,
      fontSize: Math.max(10, fontSize - 1),
      theme: xtermTheme,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    terminalRef.current = term;
    fitAddonRef.current = fitAddon;

    const inputDisposable = term.onData((data) => {
      window.electronAPI.companionShell.sendInput(sessionId, data);
    });

    const offData = window.electronAPI.companionShell.onData((id, data) => {
      if (id === sessionId) term.write(data);
    });
    const offExited = window.electronAPI.companionShell.onExited((id, info) => {
      if (id !== sessionId) return;
      setStatus('exited');
      term.writeln(`\r\n[shell exited with code ${info.exitCode}]`);
    });

    const observer = new ResizeObserver(() => {
      if (!container.offsetParent) return;
      try {
        fitAddon.fit();
        if (term.cols > 0 && term.rows > 0) {
          window.electronAPI.companionShell.resize(sessionId, term.cols, term.rows);
        }
      } catch {
        // Ignore transient layout glitches during resize
      }
    });
    observer.observe(container);

    openShell();

    return () => {
      observer.disconnect();
      inputDisposable.dispose();
      offData();
      offExited();
      term.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
    };
  }, [sessionId, launchCount]);

  // Keep theme/font synced without tearing down the live shell
  useEffect(() => {
    const term = terminalRef.current;
    if (!term) return;
    term.options.theme = xtermTheme;
    term.options.fontFamily = fontFamily;
    term.options.fontSize = Math.max(10, fontSize - 1);
    if (visible) {
      try { fitAddonRef.current?.fit(); } catch { /* ignore */ }
    }
  }, [xtermTheme, fontFamily, fontSize, visible]);

  // Refit and focus whenever reopened
  useEffect(() => {
    if (!visible) return;
    const frame = requestAnimationFrame(() => {
      const term = terminalRef.current;
      const fitAddon = fitAddonRef.current;
      if (!term || !fitAddon) return;
      try {
        fitAddon.fit();
        window.electronAPI.companionShell.resize(sessionId, term.cols, term.rows);
      } catch { /* ignore */ }
      term.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [visible, sessionId]);

  const startResize = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const startY = event.clientY;
    const startHeight = height;
    const onMove = (moveEvent: MouseEvent) => {
      const next = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, startHeight + (startY - moveEvent.clientY)));
      setHeight(next);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleKill = () => {
    void window.electronAPI.companionShell.kill(sessionId);
    onKill();
  };

  const envName = environment?.name ?? 'Local';
  const dirLabel = session ? abbreviatePath(session.workingDir) : '';

  let statusText = 'Connecting…';
  let statusClass = 'companion-shell__status';
  if (status === 'live') {
    statusText = 'Live';
    statusClass = 'companion-shell__status companion-shell__status--live';
  } else if (status === 'exited') {
    statusText = 'Exited';
  } else if (status === 'error') {
    statusText = 'Error';
    statusClass = 'companion-shell__status companion-shell__status--error';
  }

  return (
    <div
      className={`companion-shell ${visible ? '' : 'companion-shell--hidden'}`}
      style={{ height }}
      aria-label="Companion utility shell"
      onMouseDown={e => e.stopPropagation()}
    >
      <div
        className="companion-shell__resize"
        onMouseDown={startResize}
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize companion shell"
      />
      <div className="companion-shell__header">
        <div className="companion-shell__title">
          <span className="companion-shell__badge">&gt;_</span>
          <span>{shellLabel}</span>
          <span className="companion-shell__path">· {envName}{dirLabel ? ` · ${dirLabel}` : ''}</span>
          <span className={statusClass}>· {statusText}</span>
        </div>
        <div className="companion-shell__actions">
          {status === 'exited' || status === 'error' ? (
            <button
              type="button"
              className="companion-shell__btn"
              onClick={() => setLaunchCount(c => c + 1)}
            >
              Restart
            </button>
          ) : (
            <button
              type="button"
              className="companion-shell__btn"
              onClick={() => terminalRef.current?.clear()}
              title="Clear shell screen"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            className="companion-shell__btn"
            onClick={onHide}
            title="Hide drawer (keeps shell running)"
          >
            Hide
          </button>
          <button
            type="button"
            className="companion-shell__btn companion-shell__btn--danger"
            onClick={handleKill}
            title="Close and terminate companion shell"
          >
            Kill
          </button>
        </div>
      </div>

      {error && <div className="companion-shell__error">{error}</div>}
      <div
        ref={containerRef}
        className="companion-shell__xterm"
        onClick={() => terminalRef.current?.focus()}
      />
    </div>
  );
}
