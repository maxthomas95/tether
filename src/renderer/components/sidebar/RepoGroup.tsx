import { Fragment, useState, useRef, useEffect } from 'react';
import { SessionItem, type SessionMenuItem } from './SessionItem';
import { ChildAgentRows } from './ChildAgentRows';
import { Icon } from '../Icon';
import type { ChildAgentInfo, ChildAgentList } from '../../../shared/child-agents';
import type { SessionInfo, EnvironmentType } from '../../../shared/types';
import { onKeyActivate, stopPropagationOnKey } from '../../utils/a11y';
import type { PaneLocation } from '../../lib/layout-tree';
import { useBranchStatus } from '../../hooks/useBranchStatus';
import { isSessionActive } from '../../utils/session-status';
import { namedGroupId } from '../../../shared/session-groups';
import { SESSION_REORDER_TYPE, draggedSessionFor, isInGroup } from '../../lib/session-drag';

type GroupAction = (environmentId: string, workingDir: string) => void;

interface RepoGroupProps {
  /** Group key: the working directory, or a named group's key. */
  repoPath: string;
  displayName?: string;
  onRenameGroup?: (environmentId: string, workingDir: string, name: string) => void;
  environmentId: string;
  /** Local repo groups get a branch + uncommitted-change badge; SSH/Coder never do. */
  environmentType: EnvironmentType;
  sessions: SessionInfo[];
  collapsed: boolean;
  onToggleCollapsed: () => void;
  activeSessionId: string | null;
  /** Sessions the user has looked at since their status last changed. */
  seenSessionIds?: ReadonlySet<string>;
  /** False lists the sessions directly under the environment, as for the home folder. */
  showHeading?: boolean;
  pinned: boolean;
  onTogglePin: (environmentId: string, workingDir: string) => void;
  onDropRepoGroup: (environmentId: string, sourceDir: string, targetDir: string, position: 'above' | 'below') => void;
  onSelectSession: (id: string) => void;
  onStop: (id: string) => void;
  onRename: (id: string, label: string) => void;
  onRemove: (id: string) => void;
  onDuplicate: (id: string) => void;
  onOpenChanges?: (id: string) => void;
  onToggleShell?: (id: string) => void;
  onHandoff?: (id: string) => void;
  onResumePrevious?: (id: string) => void;
  onCliMaintenance?: (id: string) => void;
  canResumePrevious?: (session: SessionInfo) => boolean;
  showResumeBadge?: boolean;
  /** When provided, surfaces the "Mute notifications" toggle on each session row. */
  onToggleNotificationsMuted?: (id: string, muted: boolean) => void;
  onToggleParked?: (id: string, parked: boolean) => void;
  /** Opens the group picker for a session. */
  onMoveToGroup?: (environmentId: string, sessionId: string) => void;
  /** A session from another group was dropped on this group's header. */
  onDropSession: (sessionId: string, groupKey: string) => void;
  /** Named groups only. */
  onNewSessionInGroup?: GroupAction;
  /** Named groups only: forget the group and list its sessions under their folders. */
  onRemoveGroup?: GroupAction;
  onDragStart?: (sessionId: string) => void;
  onDragEnd?: () => void;
  /**
   * Reorder a session within this group. RepoGroup forwards the call enriched
   * with its env+dir context so the parent doesn't need to look them up.
   */
  onReorderSession?: (environmentId: string, workingDir: string, sourceSessionId: string, targetSessionId: string, position: 'above' | 'below') => void;
  onStopAllInGroup?: GroupAction;
  onRestartAllInGroup?: GroupAction;
  onClearAllInGroup?: GroupAction;
  /** Map of sessionId -> pane location for sessions currently mounted in the layout. */
  paneLocations?: Map<string, PaneLocation>;
  /** Map of paneId -> true when the pane is hidden by another maximized pane. */
  hiddenPaneIds?: Set<string>;
  /** Focus the pane at the given id (and un-maximize if it's hidden). */
  onFocusPane?: (paneId: string) => void;
  /**
   * Phase 2 stagger: index within the environment's group list, used by CSS
   * to delay the enter animation per row. Optional — falls back to 0.
   */
  staggerIndex?: number;
  /**
   * Returns the last few lines of a session's terminal buffer for the
   * hover preview popover, or `[]` if the session has no terminal yet.
   * Omitted entirely disables the preview.
   */
  getPreviewLines?: (sessionId: string) => string[];
  /** Subagent lists by session id; sessions without one render no child rows. */
  childAgents?: ReadonlyMap<string, ChildAgentList>;
  expandedChildAgents?: ReadonlySet<string>;
  onToggleChildAgents?: (sessionId: string) => void;
  onOpenChildAgent?: (sessionId: string, agent: ChildAgentInfo, viaKeyboard: boolean) => void;
  /** The row the docked subagent panel is showing, in whichever group it lives. */
  viewedChildAgent?: { sessionId: string; agentId: string } | null;
}

/** A group's default name, plus its folder and worktree source unless it is a named group. */
function describeGroup(key: string, isLocal: boolean, sessions: SessionInfo[]): { defaultName: string; path?: string; sourceRepo?: string } {
  if (namedGroupId(key) !== undefined) return { defaultName: 'Group' };
  const sourceRepo = isLocal ? sessions.find(s => s.worktreeOf)?.worktreeOf : undefined;
  const projectPath = sourceRepo || key;
  return { defaultName: projectPath.split(/[\\/]/).findLast(Boolean) || projectPath, path: key, sourceRepo };
}

/** The dragged session, when dropping it on this group's header would move it into the group. */
function sessionJoining(event: React.DragEvent, groupKey: string, environmentId: string, environmentType: EnvironmentType) {
  if (!event.dataTransfer.types.includes(SESSION_REORDER_TYPE)) return null;
  const source = draggedSessionFor(id => id === environmentId || (id === null && environmentType === 'local'), groupKey);
  return source && !isInGroup(source, groupKey) ? source : null;
}

function NamedGroupMenuItems({ isEmpty, onNewSession, onRemove }: Readonly<{ isEmpty: boolean; onNewSession: () => void; onRemove: () => void }>) {
  return (
    <>
      <button type="button" role="menuitem" className="context-menu-item" onClick={onNewSession}>New session in group…</button>
      <button type="button" role="menuitem" className="context-menu-item" onClick={onRemove}
        title="Sessions stay open and are listed under their folders">
        {isEmpty ? 'Delete group' : 'Ungroup sessions'}
      </button>
    </>
  );
}

export function RepoGroup({
  repoPath,
  displayName,
  onRenameGroup,
  environmentId,
  environmentType,
  sessions,
  collapsed,
  onToggleCollapsed,
  activeSessionId,
  seenSessionIds,
  showHeading = true,
  pinned,
  onTogglePin,
  onDropRepoGroup,
  onSelectSession,
  onStop,
  onRename,
  onRemove,
  onDuplicate,
  onOpenChanges,
  onToggleShell,
  onHandoff,
  onResumePrevious,
  onCliMaintenance,
  canResumePrevious,
  showResumeBadge,
  onToggleNotificationsMuted,
  onToggleParked,
  onMoveToGroup,
  onDropSession,
  onNewSessionInGroup,
  onRemoveGroup,
  onDragStart,
  onDragEnd,
  onReorderSession,
  onStopAllInGroup,
  onRestartAllInGroup,
  onClearAllInGroup,
  paneLocations,
  hiddenPaneIds,
  onFocusPane,
  staggerIndex,
  getPreviewLines,
  childAgents,
  expandedChildAgents,
  onToggleChildAgents,
  onOpenChildAgent,
  viewedChildAgent,
}: Readonly<RepoGroupProps>) {
  const isNamedGroup = namedGroupId(repoPath) !== undefined;
  const [dropPosition, setDropPosition] = useState<'above' | 'below' | 'into' | null>(null);
  const [showMenu, setShowMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (editing) {
      nameInput.current?.focus();
      nameInput.current?.select();
    }
    if (showMenu) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [editing, showMenu]);
  const branchStatus = useBranchStatus(repoPath, environmentType === 'local' && !isNamedGroup && showHeading);
  const dirtyHint = branchStatus && branchStatus.dirtyCount > 0 ? ` — ${branchStatus.dirtyCount} uncommitted change(s)` : '';

  // Close context menu on outside click
  useEffect(() => {
    if (!showMenu) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowMenu(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showMenu]);

  const runningCount = sessions.filter(isSessionActive).length;
  const hasTargets = sessions.some(session => !session.parked);
  const scope = sessions.some(session => session.parked) ? 'unparked' : 'all';
  const renderBulkAction = (name: 'Stop' | 'Restart' | 'Clear', action?: GroupAction) => {
    if (!action) return null;
    const disabled = name === 'Stop' ? runningCount === 0 : !hasTargets;
    const activate = () => {
      if (disabled) return;
      setShowMenu(false);
      action(environmentId, repoPath);
    };
    const classes = ['context-menu-item', name === 'Clear' && 'context-menu-item--danger', disabled && 'context-menu-item--disabled'];
    return (
      <div className={classes.filter(Boolean).join(' ')} role="menuitem"
        tabIndex={disabled ? -1 : 0} aria-disabled={disabled || undefined}
        onClick={activate} onKeyDown={onKeyActivate(activate)}>
        {name} {scope}{name === 'Stop' && runningCount > 0 && ` (${runningCount})`}
      </div>
    );
  };

  const { defaultName: dirName, path, sourceRepo } = describeGroup(repoPath, environmentType === 'local', sessions);
  const beginRename = () => {
    setShowMenu(false);
    setEditing(true);
  };
  const commitRename = () => {
    const next = nameInput.current?.value.trim();
    setEditing(false);
    // A named group has no folder name to fall back to.
    if (isNamedGroup && !next) return;
    if (next !== undefined && next !== (displayName ?? dirName)) onRenameGroup?.(environmentId, repoPath, next);
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setShowMenu(true);
  };

  const handleDragStartGroup = (e: React.DragEvent) => {
    e.stopPropagation();
    e.dataTransfer.setData('application/tether-repogroup', JSON.stringify({
      environmentId,
      workingDir: repoPath,
    }));
    e.dataTransfer.effectAllowed = 'move';
  };

  const joiningSession = (e: React.DragEvent) => sessionJoining(e, repoPath, environmentId, environmentType);

  const handleDragOver = (e: React.DragEvent) => {
    if (joiningSession(e)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setDropPosition('into');
      return;
    }
    if (!e.dataTransfer.types.includes('application/tether-repogroup')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const rect = e.currentTarget.getBoundingClientRect();
    const midY = rect.top + rect.height / 2;
    setDropPosition(e.clientY < midY ? 'above' : 'below');
  };

  const handleDragLeave = () => {
    setDropPosition(null);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDropPosition(null);
    const joining = joiningSession(e);
    if (joining) {
      onDropSession(joining.id, repoPath);
      return;
    }
    const raw = e.dataTransfer.getData('application/tether-repogroup');
    if (!raw) return;
    try {
      const source = JSON.parse(raw);
      if (source.environmentId !== environmentId) return;
      if (source.workingDir === repoPath) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      const pos = e.clientY < midY ? 'above' : 'below';
      onDropRepoGroup(environmentId, source.workingDir, repoPath, pos);
    } catch { /* ignore bad data */ }
  };

  const headerClasses = [
    'repo-group-header',
    pinned ? 'repo-group-header--pinned' : '',
    dropPosition ? `repo-group-header--drop-${dropPosition}` : '',
  ].filter(Boolean).join(' ');

  return (
    <div
      className={`repo-group${showHeading ? '' : ' repo-group--headless'}`}
      style={staggerIndex != null
        ? ({ '--stagger-index': staggerIndex } as React.CSSProperties)
        : undefined}
    >
      {showHeading && <div className="repo-group-heading">
        <div
          ref={headerRef}
          className={headerClasses}
          title={path}
          aria-expanded={!collapsed}
          onClick={editing ? undefined : onToggleCollapsed}
          onKeyDown={e => {
            if (e.currentTarget !== e.target) return;
            if (e.key === 'F2' && onRenameGroup) { e.preventDefault(); beginRename(); }
            else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); setShowMenu(true); }
            else onKeyActivate(onToggleCollapsed)(e);
          }}
          role="button"
          tabIndex={0}
          onContextMenu={handleContextMenu}
          draggable={!editing}
          onDragStart={handleDragStartGroup}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <Icon name="chevron" size={12} style={{ transform: collapsed ? undefined : 'rotate(90deg)' }} />
          {editing ? <input
            ref={nameInput} aria-label={isNamedGroup ? 'Group name' : 'Repo group name'} className="session-rename-input repo-group-rename"
            defaultValue={displayName ?? dirName} placeholder={dirName} maxLength={80}
            onBlur={commitRename}
            onKeyDown={event => {
              event.stopPropagation();
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); headerRef.current?.focus(); }
              if (event.key === 'Escape') {
                event.currentTarget.value = displayName ?? dirName;
                setEditing(false); headerRef.current?.focus();
              }
            }}
          /> : <span className="repo-group-name">{displayName || dirName}</span>}
          {!editing && sourceRepo && <span className="repo-group-worktree" aria-label="Managed worktree" title={repoPath}>⑂</span>}
          {!editing && branchStatus && (
            <span
              className="repo-group-branch"
              title={`Branch ${branchStatus.branch}${dirtyHint}`}
            >
              {branchStatus.branch}
              {branchStatus.dirtyCount > 0 && <span className="repo-group-dirty">●{branchStatus.dirtyCount}</span>}
            </span>
          )}
          {!editing && <span className="repo-group-count">
            {sessions.length}
            {runningCount > 0 && (
              <span className="repo-group-active"> / {runningCount} active</span>
            )}
          </span>}
          <span
            className="repo-group-pin-btn"
            title={pinned ? 'Unpin' : 'Pin to top'}
            role="button"
            tabIndex={0}
            onClick={(e) => { e.stopPropagation(); onTogglePin(environmentId, repoPath); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onTogglePin(environmentId, repoPath);
              }
            }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" style={{ display: 'block' }}>
              <path d="M16 12V4h1V2H7v2h1v8l-2 2v2h5v6l1 1 1-1v-6h5v-2z" />
            </svg>
          </span>
        </div>
        {showMenu && (
          <div ref={menuRef} className="context-menu" onClick={e => e.stopPropagation()} onKeyDown={event => {
            stopPropagationOnKey(event);
            if (event.key === 'Escape') { setShowMenu(false); headerRef.current?.focus(); }
          }} role="menu" tabIndex={-1}>
            {onRenameGroup && <button type="button" role="menuitem" className="context-menu-item" onClick={beginRename}>Rename group</button>}
            {displayName && !isNamedGroup && onRenameGroup && <button type="button" role="menuitem" className="context-menu-item" onClick={() => {
              setShowMenu(false); onRenameGroup(environmentId, repoPath, '');
            }}>Reset group name</button>}
            <div
              className="context-menu-item"
              role="menuitem"
              tabIndex={0}
              onClick={() => {
                setShowMenu(false);
                onTogglePin(environmentId, repoPath);
              }}
              onKeyDown={onKeyActivate(() => {
                setShowMenu(false);
                onTogglePin(environmentId, repoPath);
              })}
            >
              {pinned ? 'Unpin' : 'Pin to top'}
            </div>
            {isNamedGroup && <NamedGroupMenuItems
              isEmpty={sessions.length === 0}
              onNewSession={() => { setShowMenu(false); onNewSessionInGroup?.(environmentId, repoPath); }}
              onRemove={() => { setShowMenu(false); onRemoveGroup?.(environmentId, repoPath); }}
            />}
            {(onStopAllInGroup || onRestartAllInGroup || onClearAllInGroup) && (
              <div className="context-menu-separator" role="separator" />
            )}
            {renderBulkAction('Stop', onStopAllInGroup)}
            {renderBulkAction('Restart', onRestartAllInGroup)}
            {renderBulkAction('Clear', onClearAllInGroup)}
          </div>
        )}
      </div>}
      {(!collapsed || !showHeading) && sessions.map(session => {
        const location = paneLocations?.get(session.id);
        const children = childAgents?.get(session.id);
        const workflowMenuItems: SessionMenuItem[] = [];
        if (onOpenChanges) workflowMenuItems.push({ label: 'Git changes', onSelect: () => onOpenChanges(session.id) });
        if (onToggleShell && session.state !== 'stopped' && session.state !== 'dead') {
          workflowMenuItems.push({ label: 'Pop a shell here', onSelect: () => onToggleShell(session.id) });
        }
        if (onHandoff) workflowMenuItems.push({ label: 'Hand off to another CLI…', onSelect: () => onHandoff(session.id) });
        return (
          <Fragment key={session.id}>
            <SessionItem
              session={session}
              isActive={session.id === activeSessionId}
              seen={seenSessionIds?.has(session.id) ?? true}
              onClick={() => onSelectSession(session.id)}
              onStop={() => onStop(session.id)}
              onRename={(label) => onRename(session.id, label)}
              onRemove={() => onRemove(session.id)}
              onDuplicate={() => onDuplicate(session.id)}
              extraMenuItems={workflowMenuItems.length > 0 ? workflowMenuItems : undefined}
              onResumePrevious={onResumePrevious && canResumePrevious?.(session) ? () => onResumePrevious(session.id) : undefined}
              onCliMaintenance={onCliMaintenance ? () => onCliMaintenance(session.id) : undefined}
              showResumeBadge={showResumeBadge}
              onToggleNotificationsMuted={onToggleNotificationsMuted ? (muted) => onToggleNotificationsMuted(session.id, muted) : undefined}
              onToggleParked={onToggleParked ? parked => onToggleParked(session.id, parked) : undefined}
              onMoveToGroup={onMoveToGroup ? () => onMoveToGroup(environmentId, session.id) : undefined}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onReorderDrop={
                onReorderSession
                  ? (sourceId, targetId, position) =>
                      onReorderSession(environmentId, repoPath, sourceId, targetId, position)
                  : undefined
              }
              paneLocation={location}
              paneHidden={location ? hiddenPaneIds?.has(location.paneId) : false}
              onFocusPane={onFocusPane}
              getPreviewLines={getPreviewLines}
              nested
            />
            {children && children.agents.length > 0 && onToggleChildAgents && onOpenChildAgent && (
              <ChildAgentRows
                sessionLabel={session.label}
                list={children}
                expanded={expandedChildAgents?.has(session.id) ?? false}
                selectedId={viewedChildAgent?.sessionId === session.id ? viewedChildAgent.agentId : null}
                onToggle={() => onToggleChildAgents(session.id)}
                onOpen={(agent, viaKeyboard) => onOpenChildAgent(session.id, agent, viaKeyboard)}
              />
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
