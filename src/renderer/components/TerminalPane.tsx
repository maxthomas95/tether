import { useRef, useEffect, useCallback } from 'react';
import '@xterm/xterm/css/xterm.css';
import type { EnvironmentInfo, SessionInfo } from '../../shared/types';
import type { TerminalManagerAPI } from '../hooks/useTerminalManager';
import type { LayoutAction } from '../hooks/useLayoutState';
import { usePaneFiles, type AttachFiles } from '../hooks/usePaneFiles';
import { DropZoneOverlay } from './DropZoneOverlay';
import { CliToolBadge } from './CliToolBadge';
import { PaneStatusStrip } from './PaneStatusStrip';
import { StatusAge } from './StatusAge';
import { TerminalSearchBar } from './TerminalSearchBar';
import { CompanionShellDrawer } from './CompanionShellDrawer';
import type { PaneWorkflowProps } from '../hooks/useWorkflowModals';
import { abbreviatePath } from '../utils/paths';
import { isEndedState, statusLook } from '../utils/session-status';
import { Icon } from './Icon';
import '../styles/compact-pane.css';

interface TerminalPaneProps {
  paneId: string;
  sessionId: string | null;
  session: SessionInfo | undefined;
  environment?: EnvironmentInfo;
  isMaximized: boolean;
  onChooseSession: () => void;
  isFocused: boolean;
  canvas?: boolean;
  isDragging: boolean;
  draggingPaneId: string | null;
  onDragStateChange: (dragging: boolean, sourcePaneId?: string) => void;
  layoutDispatch: React.Dispatch<LayoutAction>;
  termManager: TerminalManagerAPI;
  enablePaneSplitting: boolean;
  currentLeafCount: number;
  maxPanes: number;
  defaultFontSize: number;
  onFontSizeDelta: (sessionId: string, delta: number) => void;
  isBroadcastTarget: boolean;
  isBroadcastActive: boolean;
  broadcastTargetCount: number;
  onToggleBroadcastTarget: (paneId: string) => void;
  isSearchOpen: boolean;
  searchFocusRequest: number;
  onOpenSearch: (paneId: string) => void;
  onCloseSearch: (paneId: string) => void;
  /** Recreate the dead session in this pane with the same params. */
  onRestartInPane?: (paneId: string, sessionId: string) => void;
  /** Files pasted into or dropped on this pane. */
  onAttachFiles?: AttachFiles;
  /** Wave 4 per-pane workflow controls (Changes drawer + Companion shell). */
  paneWorkflows?: PaneWorkflowProps;
}

function dropLabel(count: number, environment: EnvironmentInfo | undefined): string {
  const files = count === 1 ? 'file' : `${count} files`;
  return environment && environment.type !== 'local'
    ? `Drop to copy ${count === 1 ? 'the file' : files} to ${environment.name}`
    : `Drop to paste the path of ${count === 1 ? 'the file' : files}`;
}

function endedTitle(state: 'stopped' | 'dead', detached: boolean | undefined): string {
  if (detached) return 'Still running in the background';
  return state === 'dead' ? 'Session exited with an error' : 'Session ended';
}

export function TerminalPane({
  paneId,
  sessionId,
  session,
  environment,
  isMaximized,
  onChooseSession,
  isFocused,
  canvas = false,
  isDragging,
  draggingPaneId,
  onDragStateChange,
  layoutDispatch,
  termManager,
  enablePaneSplitting,
  currentLeafCount,
  maxPanes,
  defaultFontSize,
  onFontSizeDelta,
  isBroadcastTarget,
  isBroadcastActive,
  broadcastTargetCount,
  onToggleBroadcastTarget,
  isSearchOpen,
  searchFocusRequest,
  onOpenSearch,
  onCloseSearch,
  onRestartInPane,
  onAttachFiles,
  paneWorkflows,
}: TerminalPaneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const previousSessionIdRef = useRef<string | null>(sessionId);
  const isPlaceholder = sessionId === null;
  const endedState = !isPlaceholder && isEndedState(session?.state) ? session.state : null;
  const isDead = endedState !== null;

  // Mount terminal into container
  useEffect(() => {
    const container = containerRef.current;
    if (!container || sessionId === null) {
      termManager.clearFindInPane(paneId);
      termManager.detachPane(paneId);
      return;
    }

    // Several panes can mount at once: leaving a maximized pane, restoring a
    // workspace. Only the focused one may take the keyboard, or the last to
    // mount would win and typing would reach the wrong session.
    termManager.attachToPane(paneId, sessionId, container, !canvas && isFocused);

    return () => {
      termManager.clearFindInPane(paneId);
      termManager.detachPane(paneId);
    };
  }, [paneId, sessionId, termManager, canvas]);

  useEffect(() => {
    if (previousSessionIdRef.current !== sessionId) {
      if (isSearchOpen) onCloseSearch(paneId);
      previousSessionIdRef.current = sessionId;
    }
  }, [isSearchOpen, onCloseSearch, paneId, sessionId]);

  // Attaching several visible canvas panels must not let the last one steal focus.
  useEffect(() => {
    if (!canvas || !isFocused || !sessionId) return;
    const frame = requestAnimationFrame(() => termManager.focusPane(paneId));
    return () => cancelAnimationFrame(frame);
  }, [canvas, isFocused, paneId, sessionId, termManager]);

  // An empty slot has no terminal container. Rebind when its session changes,
  // and send a final fit after resize bursts/flex layout changes settle.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || sessionId === null) return;

    let frame: number | null = null;
    let settled: ReturnType<typeof setTimeout> | null = null;
    const scheduleFit = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        termManager.fitPane(paneId);
      });
    };
    const handleResize = () => {
      scheduleFit();
      if (settled !== null) clearTimeout(settled);
      settled = setTimeout(() => {
        settled = null;
        scheduleFit();
      }, 150);
    };

    const observer = new ResizeObserver(handleResize);
    observer.observe(container);
    window.addEventListener('resize', handleResize);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', handleResize);
      if (frame !== null) cancelAnimationFrame(frame);
      if (settled !== null) clearTimeout(settled);
    };
  }, [paneId, sessionId, termManager]);

  // Apply effective font size to the terminal whenever the session override
  // or the global default changes.
  useEffect(() => {
    if (!sessionId) return;
    const size = session?.fontSize ?? defaultFontSize;
    termManager.setSessionFontSize(sessionId, size);
  }, [sessionId, session?.fontSize, defaultFontSize, termManager]);

  // Ctrl+wheel on the pane body adjusts this session's font size by ±1.
  // We attach as a non-passive listener on the container so we can preventDefault
  // (React's onWheel is passive in newer versions and can't stop the page from scaling).
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !sessionId) return;
    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      if (e.deltaY === 0) return;
      e.preventDefault();
      onFontSizeDelta(sessionId, e.deltaY < 0 ? 1 : -1);
    };
    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [sessionId, onFontSizeDelta]);

  // Listen for focus events on the container to set focus in layout
  const handleFocus = useCallback(() => {
    layoutDispatch({ type: 'SET_FOCUS', paneId });
  }, [paneId, layoutDispatch]);

  const handleFilesDropped = useCallback(() => {
    handleFocus();
    termManager.focusPane(paneId);
  }, [handleFocus, paneId, termManager]);
  const { draggedCount, dropHandlers } = usePaneFiles(
    containerRef, isDead ? null : sessionId, onAttachFiles, handleFilesDropped,
  );

  const handleClose = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    if (isPlaceholder) {
      layoutDispatch({ type: 'COMPACT_PLACEHOLDER', paneId });
    } else {
      layoutDispatch({ type: 'REMOVE_PANE', paneId });
    }
  }, [paneId, layoutDispatch, isPlaceholder]);

  const handleMaximize = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    layoutDispatch({ type: 'TOGGLE_MAXIMIZE', paneId });
  }, [paneId, layoutDispatch]);

  const handleBroadcastToggle = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    onToggleBroadcastTarget(paneId);
  }, [paneId, onToggleBroadcastTarget]);

  const handleOpenSearch = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    handleFocus();
    onOpenSearch(paneId);
  }, [handleFocus, onOpenSearch, paneId]);

  const handleCloseSearch = useCallback(() => {
    termManager.clearFindInPane(paneId);
    onCloseSearch(paneId);
    requestAnimationFrame(() => termManager.focusPane(paneId));
  }, [onCloseSearch, paneId, termManager]);

  const label = session?.label || 'Session';
  const path = session ? abbreviatePath(session.workingDir) : '';
  // The user is looking at this pane, so only a blocked session still calls out.
  const look = session ? statusLook(session) : undefined;
  const headerLabel = isPlaceholder ? 'Empty pane' : label;
  // The home folder says nothing the machine's name does not.
  const headerPath = isPlaceholder || path === '~' ? '' : path;
  const environmentLabel = environment
    ? environment.type === 'local' ? environment.name : `${environment.type === 'ssh' ? 'SSH' : 'Coder'}: ${environment.name}`
    : session?.environmentId ? 'Unknown environment' : 'Local';
  const canDragPane = !canvas && enablePaneSplitting && sessionId !== null;
  const isCompactSinglePane = Boolean(paneWorkflows?.compactSinglePane && !canvas && !enablePaneSplitting && !isPlaceholder);
  let broadcastTitle = 'Include this pane in broadcast input';
  if (isBroadcastTarget) {
    broadcastTitle = isBroadcastActive
      ? 'Broadcast input is active for this pane'
      : 'Selected for broadcast input; select another pane to activate';
  }

  return (
    <div
      className={[
        'terminal-pane',
        isFocused && (enablePaneSplitting || canvas) ? 'terminal-pane--focused' : '',
        isBroadcastTarget ? 'terminal-pane--broadcast-target' : '',
      ].join(' ')}
      onFocus={handleFocus}
      onMouseDown={handleFocus}
    >
      <div
        className={`terminal-pane-header ${isCompactSinglePane ? 'terminal-pane-header--compact' : ''} ${environment && !isPlaceholder ? `terminal-pane-header--marked environment-color--${environment.color ?? 'accent'}` : ''}`}
        style={canDragPane || canvas ? undefined : { cursor: 'default' }}
        draggable={canDragPane}
        onDragStart={(e) => {
          if (!canDragPane) return;
          e.dataTransfer.setData('application/tether-pane', paneId);
          e.dataTransfer.setData('application/tether-session', sessionId);
          e.dataTransfer.effectAllowed = 'move';
          onDragStateChange(true, paneId);
        }}
        onDragEnd={() => onDragStateChange(false)}
      >
        <span className={`status-dot status-dot--${look?.dotClass ?? 'idle'}`} title={look?.title ?? look?.text} />
        {session && <CliToolBadge session={session} />}
        <span className="terminal-pane-header-label" title={session ? `${headerLabel}\n${environmentLabel}\n${session.workingDir}` : headerLabel}>
          <span className="terminal-pane-title">{headerLabel}</span>
          {headerPath && <span className="terminal-pane-path">{headerPath}</span>}
        </span>
        {!isPlaceholder && (!isCompactSinglePane || (environment && environment.type !== 'local')) && (
          <span className="terminal-pane-environment" title={environmentLabel}>{environmentLabel}</span>
        )}
        {look && session && (
          <span className="terminal-pane-status" title={look.title}>
            <span className={look.attention ? `session-status--${look.attention}` : undefined}>{look.text}</span>
            <StatusAge since={session.statusSince} />
          </span>
        )}
        {isCompactSinglePane && (
          <PaneStatusStrip
            sessionId={session?.usageSessionId || session?.claudeSessionId || session?.toolSessionId}
            remoteStatus={session?.remoteUsageStatus}
            tetherSessionId={sessionId}
            session={session}
            environment={environment}
            inline
          />
        )}
        {sessionId && paneWorkflows && (
          <button
            type="button"
            className={`terminal-pane-header-btn ${paneWorkflows.changesSessionId === sessionId ? 'terminal-pane-header-btn--active' : ''}`}
            onClick={(e) => { e.stopPropagation(); paneWorkflows.onToggleChanges(sessionId); }}
            title="Toggle Git changes drawer"
            aria-label="Toggle Git changes drawer"
            aria-pressed={paneWorkflows.changesSessionId === sessionId}
          >
            <Icon name="diff" />
          </button>
        )}
        {sessionId && paneWorkflows && !isDead && (
          <button
            type="button"
            className={`terminal-pane-header-btn ${paneWorkflows.visibleShellSessionIds.has(sessionId) ? 'terminal-pane-header-btn--active' : ''}`}
            onClick={(e) => { e.stopPropagation(); paneWorkflows.onToggleShell(sessionId); }}
            title="Pop a companion shell here"
            aria-label="Pop a companion shell here"
            aria-pressed={paneWorkflows.visibleShellSessionIds.has(sessionId)}
          >
            <Icon name="terminal" />
          </button>
        )}
        {sessionId && (
          <button
            type="button"
            className={`terminal-pane-header-btn ${isSearchOpen ? 'terminal-pane-header-btn--active' : ''}`}
            onClick={handleOpenSearch}
            title="Find in terminal"
            aria-label="Find in terminal"
            aria-pressed={isSearchOpen}
          >
            <Icon name="search" />
          </button>
        )}
        {enablePaneSplitting && sessionId && !isDead && !session?.parked && (
          <button
            type="button"
            className={`terminal-pane-header-btn terminal-pane-header-btn--broadcast ${isBroadcastTarget ? 'terminal-pane-header-btn--active' : ''}`}
            onClick={handleBroadcastToggle}
            title={broadcastTitle}
            aria-label={broadcastTitle}
            aria-pressed={isBroadcastTarget}
          >
            <Icon name="broadcast" />
          </button>
        )}
        {isBroadcastTarget && (
          <span
            className="terminal-pane-broadcast-label"
            aria-label={isBroadcastActive ? `Broadcast to ${broadcastTargetCount} sessions` : 'Broadcast selected'}
          >
            {isBroadcastActive ? `Broadcast to ${broadcastTargetCount}` : 'Broadcast selected'}
          </span>
        )}
        {!isCompactSinglePane && (
          <button
            className="terminal-pane-header-btn"
            onClick={handleMaximize}
            title={isMaximized ? 'Restore panes' : 'Maximize pane'}
            aria-label={isMaximized ? 'Restore panes' : 'Maximize pane'}
            aria-pressed={isMaximized}
          >
            <Icon name={isMaximized ? 'restore' : 'maximize'} />
          </button>
        )}
        <button
          className="terminal-pane-header-btn"
          onClick={handleClose}
          title={isPlaceholder ? 'Remove slot' : 'Close pane'}
          aria-label={isPlaceholder ? 'Remove slot' : 'Close pane'}
        >
          <Icon name="close" />
        </button>
      </div>
      <div className={`terminal-pane-body ${isPlaceholder ? 'terminal-pane-body--placeholder' : ''}`}>
        {isPlaceholder ? (
          <button
            type="button"
            className="terminal-pane-placeholder"
            onClick={() => { handleFocus(); onChooseSession(); }}
          >
            <Icon name="plus" size={22} />
            <span>Choose a session</span>
            <span>Or drag a session here from the sidebar</span>
          </button>
        ) : (
          <div className="terminal-pane-content" {...dropHandlers}>
            {isSearchOpen && (
              <TerminalSearchBar
                paneId={paneId}
                focusRequest={searchFocusRequest}
                onSearch={termManager.findInPane}
                onResults={termManager.onFindResultsInPane}
                onClose={handleCloseSearch}
              />
            )}
            <div
              ref={containerRef}
              className="terminal-pane-xterm"
            />
            {sessionId && paneWorkflows?.mountedShellSessionIds.has(sessionId) && (
              <CompanionShellDrawer
                sessionId={sessionId}
                session={session}
                environment={environment}
                visible={paneWorkflows.visibleShellSessionIds.has(sessionId)}
                xtermTheme={paneWorkflows.xtermTheme}
                fontFamily={paneWorkflows.terminalFontFamily}
                fontSize={session?.fontSize ?? defaultFontSize}
                onHide={() => paneWorkflows.onHideShell(sessionId)}
                onKill={() => paneWorkflows.onKillShell(sessionId)}
              />
            )}
            {draggedCount > 0 && (
              <div className="file-drop-overlay">{dropLabel(draggedCount, environment)}</div>
            )}
            {!isCompactSinglePane && (
              <PaneStatusStrip
                sessionId={session?.usageSessionId || session?.claudeSessionId || session?.toolSessionId}
                remoteStatus={session?.remoteUsageStatus}
                tetherSessionId={sessionId}
                session={session}
                environment={environment}
              />
            )}
            {endedState && sessionId && (
              <div className="dead-pane-overlay" role="status">
                <div className="dead-pane-overlay-card">
                  <div className={`dead-pane-overlay-title dead-pane-overlay-title--${session?.detached ? 'stopped' : endedState}`}>
                    {endedTitle(endedState, session?.detached)}
                  </div>
                  <div className="dead-pane-overlay-actions">
                    {onRestartInPane && (
                      <button
                        type="button"
                        className="dead-pane-overlay-btn dead-pane-overlay-btn--primary"
                        onClick={() => onRestartInPane(paneId, sessionId)}
                      >
                        {session?.detached ? 'Show it again' : 'Restart in this pane'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="dead-pane-overlay-btn"
                      onClick={() => layoutDispatch({ type: 'REMOVE_PANE', paneId })}
                    >
                      Close pane
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
        {enablePaneSplitting && isDragging && draggingPaneId !== paneId && (
          <DropZoneOverlay
            paneId={paneId}
            layoutDispatch={layoutDispatch}
            currentLeafCount={currentLeafCount}
            maxPanes={maxPanes}
            isTargetPlaceholder={isPlaceholder}
            isPaneDrag={draggingPaneId !== null}
          />
        )}
      </div>
    </div>
  );
}
