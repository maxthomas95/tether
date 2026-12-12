import { Fragment, useState, useRef, useEffect } from 'react';
import { SessionItem } from './SessionItem';
import { ChildAgentRows } from './ChildAgentRows';
import type { ChildAgentInfo, ChildAgentList } from '../../../shared/child-agents';
import type { SessionInfo, EnvironmentType } from '../../../shared/types';
import { onKeyActivate, stopPropagationOnKey } from '../../utils/a11y';
import type { PaneLocation } from '../../lib/layout-tree';
import { useBranchStatus } from '../../hooks/useBranchStatus';

interface RepoGroupProps {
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
  /** Set of session ids currently visible in some pane (i.e. mounted and not
   *  hidden behind a maximize). Sessions outside this set get the
   *  amber-with-bang affordance when they enter waiting state. */
  visibleSessionIds?: Set<string>;
  /** Sessions whose current waiting cycle the user has already acknowledged
   *  (by viewing). These do NOT bang even if invisible — Slack-style
   *  see-once-then-quiet. Permission prompts override this in the dot logic. */
  bangSuppressedIds?: Set<string>;
  pinned: boolean;
  onTogglePin: (environmentId: string, workingDir: string) => void;
  onDropRepoGroup: (environmentId: string, sourceDir: string, targetDir: string, position: 'above' | 'below') => void;
  onSelectSession: (id: string) => void;
  onStop: (id: string) => void;
  onRename: (id: string, label: string) => void;
  onRemove: (id: string) => void;
  onDuplicate: (id: string) => void;
  onResumePrevious?: (id: string) => void;
  onCliMaintenance?: (id: string) => void;
  canResumePrevious?: (session: SessionInfo) => boolean;
  showResumeBadge?: boolean;
  /** When provided, surfaces the "Mute notifications" toggle on each session row. */
  onToggleNotificationsMuted?: (id: string, muted: boolean) => void;
  onDragStart?: (sessionId: string) => void;
  onDragEnd?: () => void;
  /**
   * Reorder a session within this group. RepoGroup forwards the call enriched
   * with its env+dir context so the parent doesn't need to look them up.
   */
  onReorderSession?: (environmentId: string, workingDir: string, sourceSessionId: string, targetSessionId: string, position: 'above' | 'below') => void;
  onStopAllInGroup?: (environmentId: string, workingDir: string) => void;
  onRestartAllInGroup?: (environmentId: string, workingDir: string) => void;
  onClearAllInGroup?: (environmentId: string, workingDir: string) => void;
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
  visibleSessionIds,
  bangSuppressedIds,
  pinned,
  onTogglePin,
  onDropRepoGroup,
  onSelectSession,
  onStop,
  onRename,
  onRemove,
  onDuplicate,
  onResumePrevious,
  onCliMaintenance,
  canResumePrevious,
  showResumeBadge,
  onToggleNotificationsMuted,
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
}: RepoGroupProps) {
  const [dropPosition, setDropPosition] = useState<'above' | 'below' | null>(null);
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
  const branchStatus = useBranchStatus(repoPath, environmentType === 'local');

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

  const runningCount = sessions.filter(
    s => s.state === 'running' || s.state === 'waiting',
  ).length;

  const sourceRepo = environmentType === 'local' ? sessions.find(s => s.worktreeOf)?.worktreeOf : undefined;
  const projectPath = sourceRepo || repoPath;
  const dirName = projectPath.split(/[\\/]/).filter(Boolean).at(-1) || projectPath;
  const beginRename = () => {
    setShowMenu(false);
    setEditing(true);
  };
  const commitRename = () => {
    const next = nameInput.current?.value.trim();
    setEditing(false);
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

  const handleDragOver = (e: React.DragEvent) => {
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
    dropPosition === 'above' ? 'repo-group-header--drop-above' : '',
    dropPosition === 'below' ? 'repo-group-header--drop-below' : '',
  ].filter(Boolean).join(' ');

  return (
    <div
      className="repo-group"
      style={staggerIndex != null
        ? ({ '--stagger-index': staggerIndex } as React.CSSProperties)
        : undefined}
    >
      <div className="repo-group-heading">
        <div
          ref={headerRef}
          className={headerClasses}
          title={repoPath}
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
          <span className="repo-group-chevron">
            {collapsed ? '\u25b8' : '\u25be'}
          </span>
          {editing ? <input
            ref={nameInput} aria-label="Repo group name" className="session-rename-input repo-group-rename"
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
              title={`Branch ${branchStatus.branch}${branchStatus.dirtyCount > 0 ? ` — ${branchStatus.dirtyCount} uncommitted change(s)` : ''}`}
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
            {displayName && onRenameGroup && <button type="button" role="menuitem" className="context-menu-item" onClick={() => {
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
            {(onStopAllInGroup || onRestartAllInGroup || onClearAllInGroup) && (
              <div className="context-menu-separator" role="separator" />
            )}
            {onStopAllInGroup && (
              <div
                className={`context-menu-item ${runningCount === 0 ? 'context-menu-item--disabled' : ''}`}
                role="menuitem"
                tabIndex={runningCount === 0 ? -1 : 0}
                aria-disabled={runningCount === 0 || undefined}
                onClick={() => {
                  if (runningCount === 0) return;
                  setShowMenu(false);
                  onStopAllInGroup(environmentId, repoPath);
                }}
                onKeyDown={onKeyActivate(() => {
                  if (runningCount === 0) return;
                  setShowMenu(false);
                  onStopAllInGroup(environmentId, repoPath);
                })}
              >
                Stop all{runningCount > 0 ? ` (${runningCount})` : ''}
              </div>
            )}
            {onRestartAllInGroup && (
              <div
                className={`context-menu-item ${sessions.length === 0 ? 'context-menu-item--disabled' : ''}`}
                role="menuitem"
                tabIndex={sessions.length === 0 ? -1 : 0}
                aria-disabled={sessions.length === 0 || undefined}
                onClick={() => {
                  if (sessions.length === 0) return;
                  setShowMenu(false);
                  onRestartAllInGroup(environmentId, repoPath);
                }}
                onKeyDown={onKeyActivate(() => {
                  if (sessions.length === 0) return;
                  setShowMenu(false);
                  onRestartAllInGroup(environmentId, repoPath);
                })}
              >
                Restart all
              </div>
            )}
            {onClearAllInGroup && (
              <div
                className={`context-menu-item context-menu-item--danger ${sessions.length === 0 ? 'context-menu-item--disabled' : ''}`}
                role="menuitem"
                tabIndex={sessions.length === 0 ? -1 : 0}
                aria-disabled={sessions.length === 0 || undefined}
                onClick={() => {
                  if (sessions.length === 0) return;
                  setShowMenu(false);
                  onClearAllInGroup(environmentId, repoPath);
                }}
                onKeyDown={onKeyActivate(() => {
                  if (sessions.length === 0) return;
                  setShowMenu(false);
                  onClearAllInGroup(environmentId, repoPath);
                })}
              >
                Clear all
              </div>
            )}
          </div>
        )}
      </div>
      {!collapsed && sessions.map(session => {
        const location = paneLocations?.get(session.id);
        const children = childAgents?.get(session.id);
        return (
          <Fragment key={session.id}>
            <SessionItem
              session={session}
              isActive={session.id === activeSessionId}
              isVisibleInLayout={visibleSessionIds?.has(session.id) ?? false}
              bangSuppressed={bangSuppressedIds?.has(session.id) ?? false}
              onClick={() => onSelectSession(session.id)}
              onStop={() => onStop(session.id)}
              onRename={(label) => onRename(session.id, label)}
              onRemove={() => onRemove(session.id)}
              onDuplicate={() => onDuplicate(session.id)}
              onResumePrevious={onResumePrevious && canResumePrevious?.(session) ? () => onResumePrevious(session.id) : undefined}
              onCliMaintenance={onCliMaintenance ? () => onCliMaintenance(session.id) : undefined}
              showResumeBadge={showResumeBadge}
              onToggleNotificationsMuted={onToggleNotificationsMuted ? (muted) => onToggleNotificationsMuted(session.id, muted) : undefined}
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
