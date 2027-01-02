import { useState, useRef, useEffect } from 'react';
import type { SessionInfo } from '../../../shared/types';
import { CLI_TOOL_REGISTRY } from '../../../shared/cli-tools';
import { CliToolBadge } from '../CliToolBadge';
import { PaneLocationBadge } from './PaneLocationBadge';
import { onKeyActivate, stopPropagationOnKey } from '../../utils/a11y';
import { abbreviatePath } from '../../utils/paths';
import { ENDED_STATUS, isEndedState, waitingText } from '../../utils/session-status';
import { sidebarGroupKey } from '../../../shared/session-groups';
import { isBlockedReason } from '../../../shared/waiting-reason';
import { SESSION_REORDER_TYPE, draggedSessionFor, setDraggedSession } from '../../lib/session-drag';
import { Icon } from '../Icon';
import type { PaneLocation } from '../../lib/layout-tree';

export interface SessionMenuItem {
  label: string;
  onSelect: () => void;
}

interface SessionItemProps {
  session: SessionInfo;
  isActive: boolean;
  /** True when the session is mounted in a pane currently visible to the user
   *  (i.e. mounted AND not hidden behind a maximized pane). When false, a
   *  session in 'waiting' state gets the amber-with-bang affordance — the
   *  user can't see the session itself, so the dot has to call out. */
  isVisibleInLayout?: boolean;
  /** True when the user has already acknowledged this session's current
   *  waiting cycle by viewing it. Suppresses the bang even when the session
   *  is invisible (Slack/Discord style: see-once-then-quiet). Permission
   *  prompts override this — those always bang. */
  bangSuppressed?: boolean;
  onClick: () => void;
  onStop: () => void;
  onRename: (label: string) => void;
  onRemove: () => void;
  onDuplicate?: () => void;
  /** Actions listed first in the context menu. */
  extraMenuItems?: SessionMenuItem[];
  /** Replaces the working directory on the row's second line. */
  detail?: string;
  /** When provided, the context menu shows "Resume previous conversation...". */
  onResumePrevious?: () => void;
  onCliMaintenance?: () => void;
  /** When true, render a small ↻ marker for sessions launched via resume. */
  showResumeBadge?: boolean;
  /** When provided, render the "Mute notifications" / "Unmute notifications" context-menu toggle. */
  onToggleNotificationsMuted?: (muted: boolean) => void;
  onToggleParked?: (parked: boolean) => void;
  onMoveToGroup?: () => void;
  nested?: boolean;
  onDragStart?: (sessionId: string) => void;
  onDragEnd?: () => void;
  /**
   * Called when another session that fits this row's group is dropped onto it.
   * The parent moves the source into the group if needed and persists the order.
   */
  onReorderDrop?: (sourceSessionId: string, targetSessionId: string, position: 'above' | 'below') => void;
  /** When this session occupies a pane in the active layout, where it is. */
  paneLocation?: PaneLocation;
  /** True when the session's pane is currently hidden behind another maximized pane. */
  paneHidden?: boolean;
  /** Focus this session's pane (and un-maximize if needed). */
  onFocusPane?: (paneId: string) => void;
  /**
   * Returns the last few lines of this session's terminal buffer for the
   * hover preview popover, or `[]` if there's nothing to show. Omitted
   * disables the preview entirely.
   */
  getPreviewLines?: (sessionId: string) => string[];
}

/** Hover-intent delay before the preview popover is requested and shown. */
const PREVIEW_HOVER_DELAY_MS = 350;

export function SessionItem({
  session, isActive, isVisibleInLayout, bangSuppressed, onClick, onStop, onRename, onRemove,
  onDuplicate, onResumePrevious, onCliMaintenance, showResumeBadge, onToggleNotificationsMuted,
  onToggleParked, onMoveToGroup, nested, onDragStart, onDragEnd, onReorderDrop, paneLocation, paneHidden,
  onFocusPane, getPreviewLines, extraMenuItems, detail,
}: Readonly<SessionItemProps>) {
  const [showMenu, setShowMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState(session.label);
  const [reorderDropPosition, setReorderDropPosition] = useState<'above' | 'below' | null>(null);
  const [preview, setPreview] = useState<{ lines: string[]; top: number; left: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isAlive = !isEndedState(session.state);
  const rowStatus = getRowStatus(session, isVisibleInLayout, bangSuppressed);
  const toggleParked = () => {
    setShowMenu(false);
    rowRef.current?.focus();
    onToggleParked?.(!session.parked);
  };

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  useEffect(() => {
    if (!showMenu) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const handleClick = (e: MouseEvent) => {
      if (e.target instanceof Element && rowRef.current?.contains(e.target) && e.target.closest('.session-menu-button')) return;
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [showMenu]);

  // Clear any pending hover-intent timer on unmount so it doesn't fire
  // setPreview after the row is gone.
  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) clearTimeout(hoverTimerRef.current);
    };
  }, []);

  const clearHoverTimer = () => {
    if (hoverTimerRef.current !== null) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  const hidePreview = () => {
    clearHoverTimer();
    setPreview(null);
  };

  const handleMouseEnterRow = () => {
    if (!getPreviewLines) return;
    clearHoverTimer();
    hoverTimerRef.current = setTimeout(() => {
      hoverTimerRef.current = null;
      const lines = getPreviewLines(session.id);
      if (lines.length === 0) return;
      const rect = rowRef.current?.getBoundingClientRect();
      if (!rect) return;
      // Clamp so a row near the bottom edge can't push the popover
      // off-screen (~6 lines + padding ≈ 140px).
      const top = Math.max(8, Math.min(rect.top, window.innerHeight - 140));
      setPreview({ lines, top, left: rect.right + 8 });
    }, PREVIEW_HOVER_DELAY_MS);
  };

  const handleRowClick = () => {
    hidePreview();
    onClick();
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    hidePreview();
    setShowMenu(true);
  };

  const beginRename = () => {
    hidePreview();
    setShowMenu(false);
    setEditValue(session.label);
    setEditing(true);
  };

  const submitRename = () => {
    const trimmed = editValue.trim();
    if (trimmed && trimmed !== session.label) {
      onRename(trimmed);
    }
    setEditing(false);
  };

  /**
   * Re-checked inline in handlers (not at render) because the dragged session
   * changes without triggering a re-render — a render-time value would be stale.
   */
  const isReorderEligible = (): boolean => {
    if (!onReorderDrop) return false;
    const source = draggedSessionFor(id => id === (session.environmentId ?? null), sidebarGroupKey(session));
    return !!source && source.id !== session.id;
  };

  const itemClasses = [
    'session-item',
    isActive ? 'session-item--active' : '',
    session.parked ? 'session-item--parked' : '',
    nested ? 'session-item--nested' : '',
    reorderDropPosition ? `session-item--drop-${reorderDropPosition}` : '',
  ].filter(Boolean).join(' ');

  return (
    <div
      ref={rowRef}
      className={itemClasses}
      onClick={handleRowClick}
      onKeyDown={e => {
        if (e.target === e.currentTarget && e.key === 'F2') {
          e.preventDefault(); beginRename();
        } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
          e.preventDefault(); hidePreview(); setShowMenu(true);
        } else if (e.key === 'Escape' && showMenu) {
          e.stopPropagation(); setShowMenu(false);
        } else if (e.target === e.currentTarget) onKeyActivate(handleRowClick)(e);
      }}
      role="button"
      tabIndex={0}
      title={[session.label, session.workingDir, detail].filter(Boolean).join('\n')}
      onContextMenu={handleContextMenu}
      onMouseEnter={handleMouseEnterRow}
      onMouseLeave={hidePreview}
      draggable={!editing}
      onDragStart={(e) => {
        // Drag suppresses the mouseleave that would normally clear the
        // preview — hide it explicitly so it can't linger over the drag.
        hidePreview();
        e.dataTransfer.setData('application/tether-session', session.id);
        // Second payload signals reorder intent — separate type so existing
        // pane-drop receivers (TerminalPane / DropZoneOverlay) ignore it.
        e.dataTransfer.setData(SESSION_REORDER_TYPE, session.id);
        e.dataTransfer.effectAllowed = 'copyMove';
        setDraggedSession(session);
        onDragStart?.(session.id);
      }}
      onDragEnd={() => {
        setDraggedSession(null);
        setReorderDropPosition(null);
        onDragEnd?.();
      }}
      onDragOver={(e) => {
        if (!isReorderEligible()) return;
        if (!e.dataTransfer.types.includes(SESSION_REORDER_TYPE)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        const rect = e.currentTarget.getBoundingClientRect();
        const midY = rect.top + rect.height / 2;
        setReorderDropPosition(e.clientY < midY ? 'above' : 'below');
      }}
      onDragLeave={() => setReorderDropPosition(null)}
      onDrop={(e) => {
        if (!isReorderEligible() || !onReorderDrop) {
          setReorderDropPosition(null);
          return;
        }
        const sourceId = e.dataTransfer.getData(SESSION_REORDER_TYPE);
        if (!sourceId || sourceId === session.id) {
          setReorderDropPosition(null);
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        const midY = rect.top + rect.height / 2;
        const pos: 'above' | 'below' = e.clientY < midY ? 'above' : 'below';
        setReorderDropPosition(null);
        onReorderDrop(sourceId, session.id, pos);
      }}
    >
      <span
        className={`status-dot status-dot--${rowStatus.dotClass}`}
        role="status"
        aria-label={rowStatus.label}
        title={rowStatus.title}
      />
      <div className="session-info">
        {editing ? (
          <input
            ref={inputRef}
            className="session-rename-input"
            aria-label="Session name"
            value={editValue}
            onChange={e => setEditValue(e.target.value)}
            onBlur={submitRename}
            onKeyDown={e => {
              // Stop bubbling so the parent's onKeyActivate (which treats
              // Space/Enter as a click) doesn't swallow the spacebar or
              // refocus the terminal and blur us out of rename mode.
              e.stopPropagation();
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') submitRename();
              if (e.key === 'Escape') setEditing(false);
            }}
            onClick={e => e.stopPropagation()}
          />
        ) : (
          <>
            <span className="session-label" onDoubleClick={beginRename}>
              {session.label}
              {showResumeBadge && session.resumed && (
                <span
                  title="Resumed from a previous chat"
                  style={{ marginLeft: 6, opacity: 0.7, fontSize: 11 }}
                >
                  ↻
                </span>
              )}
              {showResumeBadge && session.resumeOutcome && (
                <span title={session.resumeOutcome === 'requested'
                  ? 'Resume requested. Remote history is unverified.'
                  : 'Started fresh. Saved history could not be verified.'}>
                  {session.resumeOutcome === 'requested' ? ' ↻?' : ' Fresh'}
                </span>
              )}
              {session.notificationsMuted && (
                <span
                  title="Notifications muted"
                  style={{ marginLeft: 6, opacity: 0.55, fontSize: 11 }}
                >
                  🔕
                </span>
              )}
            </span>
            <span className="session-path">
              <CliToolBadge session={session} />
              {session.alwaysOnId && (
                <span className="cli-tool-badge always-on-badge" title="Starts with Tether and runs until you quit it">
                  Always on
                </span>
              )}
              <span className="session-path-text">{nested || session.parked ? rowStatus.text : detail ?? abbreviatePath(session.workingDir)}</span>
              {paneLocation && onFocusPane && (
                <PaneLocationBadge
                  location={paneLocation}
                  hidden={!!paneHidden}
                  onClick={() => onFocusPane(paneLocation.paneId)}
                />
              )}
            </span>
          </>
        )}
      </div>

      {!editing && <button
        type="button"
        className="icon-button session-menu-button"
        aria-label={`Actions for ${session.label}`}
        aria-haspopup="menu"
        aria-expanded={showMenu}
        onClick={e => { e.stopPropagation(); hidePreview(); setShowMenu(v => !v); }}
        onKeyDown={e => { if (e.key !== 'Escape') e.stopPropagation(); }}
      ><Icon name="more" /></button>}

      {showMenu && (
        <div ref={menuRef} className="context-menu" onClick={e => e.stopPropagation()} onKeyDown={e => {
          stopPropagationOnKey(e);
          if (e.key === 'Escape') {
            e.preventDefault(); setShowMenu(false); rowRef.current?.focus();
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
            const index = items.indexOf(document.activeElement as HTMLElement);
            items[(index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
          }
        }} role="menu" aria-label={`Actions for ${session.label}`} tabIndex={-1}>
          {extraMenuItems?.map(item => {
            const select = () => { setShowMenu(false); item.onSelect(); };
            return (
              <div key={item.label} className="context-menu-item" role="menuitem" tabIndex={0}
                onClick={select} onKeyDown={onKeyActivate(select)}>
                {item.label}
              </div>
            );
          })}
          <div
            className="context-menu-item"
            role="menuitem"
            tabIndex={0}
            onClick={beginRename}
            onKeyDown={onKeyActivate(beginRename)}
          >
            Rename
          </div>
          {onDuplicate && (
            <div
              className="context-menu-item"
              role="menuitem"
              tabIndex={0}
              onClick={() => { setShowMenu(false); onDuplicate(); }}
              onKeyDown={onKeyActivate(() => { setShowMenu(false); onDuplicate(); })}
            >
              Duplicate
            </div>
          )}
          {onResumePrevious && (
            <div
              className="context-menu-item"
              role="menuitem"
              tabIndex={0}
              onClick={() => { setShowMenu(false); onResumePrevious(); }}
              onKeyDown={onKeyActivate(() => { setShowMenu(false); onResumePrevious(); })}
            >
              Resume previous conversation...
            </div>
          )}
          {onCliMaintenance && CLI_TOOL_REGISTRY[session.cliTool ?? 'claude'].maintenance && (
            <div className="context-menu-item" role="menuitem" tabIndex={0}
              onClick={() => { setShowMenu(false); onCliMaintenance(); }}
              onKeyDown={onKeyActivate(() => { setShowMenu(false); onCliMaintenance(); })}>
              Check / update CLI…
            </div>
          )}
          {onMoveToGroup && (
            <div className="context-menu-item" role="menuitem" tabIndex={0}
              onClick={() => { setShowMenu(false); onMoveToGroup(); }}
              onKeyDown={onKeyActivate(() => { setShowMenu(false); onMoveToGroup(); })}>
              Move to group…
            </div>
          )}
          {onToggleParked && (
            <div className="context-menu-item" role="menuitem" tabIndex={0}
              onClick={toggleParked} onKeyDown={onKeyActivate(toggleParked)}
              title={session.parked ? 'Restore normal status and alert settings' : 'Keep this terminal open and silence alerts until you unpark it'}>
              {session.parked ? 'Unpark session' : 'Park session'}
            </div>
          )}
          {onToggleNotificationsMuted && !session.parked && (
            <div
              className="context-menu-item"
              role="menuitem"
              tabIndex={0}
              onClick={() => { setShowMenu(false); onToggleNotificationsMuted(!session.notificationsMuted); }}
              onKeyDown={onKeyActivate(() => { setShowMenu(false); onToggleNotificationsMuted(!session.notificationsMuted); })}
              title={session.notificationsMuted ? 'Re-enable desktop notifications for this session' : 'Stop showing desktop notifications for this session'}
            >
              {session.notificationsMuted ? 'Unmute notifications' : 'Mute notifications'}
            </div>
          )}
          {isAlive && (
            <div
              className="context-menu-item"
              role="menuitem"
              tabIndex={0}
              onClick={() => { setShowMenu(false); onStop(); }}
              onKeyDown={onKeyActivate(() => { setShowMenu(false); onStop(); })}
            >
              Stop
            </div>
          )}
          <div
            className="context-menu-item context-menu-item--danger"
            role="menuitem"
            tabIndex={0}
            onClick={() => { setShowMenu(false); onRemove(); }}
            onKeyDown={onKeyActivate(() => { setShowMenu(false); onRemove(); })}
          >
            Remove
          </div>
        </div>
      )}

      {preview && (
        <div
          className="session-preview-popover"
          style={{ top: preview.top, left: preview.left }}
          aria-hidden="true"
        >
          {preview.lines.map((line, i) => (
            <div key={i} className="session-preview-popover-line">{line}</div>
          ))}
        </div>
      )}
    </div>
  );
}

interface RowStatus {
  dotClass: string;
  label: string;
  text: string;
  title?: string;
}

/** Keep the visible state, its icon and screen reader announcement in sync. */
function getRowStatus(
  { state, parked, waitingReason, statusSource, statusDetail }: SessionInfo,
  isVisibleInLayout?: boolean,
  bangSuppressed?: boolean,
): RowStatus {
  if (isEndedState(state)) {
    const ended = ENDED_STATUS[state];
    return parked ? { ...ended, text: `Parked · ${ended.text}` } : ended;
  }
  if (parked) {
    return {
      dotClass: 'parked', text: 'Parked', label: 'Status: parked',
      title: 'This terminal stays live with alerts off. Use the session menu to unpark.',
    };
  }
  if (state === 'running' || state === 'starting') {
    return { dotClass: 'running', text: state === 'starting' ? 'Starting' : 'Running', label: 'Status: running' };
  }
  if (isBlockedReason(waitingReason)) {
    const text = waitingText(waitingReason);
    return {
      dotClass: 'waiting-permission', text, label: `Status: ${text.toLowerCase()}`,
      title: statusDetail ? `${text}: ${statusDetail}` : `${text}. Switch in to respond.`,
    };
  }

  // An unseen wait keeps its bang even if the detector later reclassifies it as idle.
  const text = state === 'idle' ? 'Idle' : waitingText(waitingReason, statusSource);
  if (isVisibleInLayout === false && !bangSuppressed) {
    return {
      dotClass: 'waiting-permission', text, label: 'Status: waiting (not currently visible)',
      title: 'This session is waiting and not currently visible',
    };
  }
  return state === 'idle'
    ? { dotClass: 'idle', text, label: 'Status: idle' }
    : { dotClass: 'waiting', text, label: 'Status: waiting for your input' };
}
