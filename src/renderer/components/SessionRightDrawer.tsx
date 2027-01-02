import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import { useRef } from 'react';
import type { ChildAgentInfo } from '../../shared/child-agents';
import {
  CHILD_AGENT_PANEL_KEY_STEP,
  CHILD_AGENT_PANEL_MAX_WIDTH,
  CHILD_AGENT_PANEL_MIN_WIDTH,
  clampChildAgentPanelWidth,
} from '../utils/child-agent-panel';
import { ChangesDrawer } from './ChangesDrawer';
import { ChildAgentViewer } from './ChildAgentViewer';
import '../styles/changes-drawer.css';

export type RightDrawerTab = 'changes' | 'subagent';

interface SessionRightDrawerProps {
  width: number;
  activeTab: RightDrawerTab;
  onSelectTab: (tab: RightDrawerTab) => void;
  onResize: (width: number) => void;
  onResizeEnd?: (width: number) => void;
  changesSession?: { id: string; label: string } | null;
  onCloseChanges: () => void;
  viewedChildAgent?: {
    sessionId: string;
    sessionLabel?: string;
    agent: ChildAgentInfo;
    focusOnOpen?: boolean;
  } | null;
  onCloseSubagent: (restoreFocus?: boolean) => void;
}

/**
 * Shared docked right drawer hosting the session Git Changes drawer and the
 * Child Agent Viewer. Keeps one resize handle and width preference so terminals
 * stay usable alongside both tools.
 */
export function SessionRightDrawer({
  width,
  activeTab,
  onSelectTab,
  onResize,
  onResizeEnd,
  changesSession,
  onCloseChanges,
  viewedChildAgent,
  onCloseSubagent,
}: Readonly<SessionRightDrawerProps>) {
  const panelRef = useRef<HTMLElement>(null);
  const hasChanges = Boolean(changesSession);
  const hasSubagent = Boolean(viewedChildAgent);
  if (!hasChanges && !hasSubagent) return null;

  // When only the subagent viewer is open, delegate directly so its exact
  // focus/resize/Escape behavior stays unchanged.
  if (!hasChanges && viewedChildAgent) {
    return (
      <ChildAgentViewer
        key={`${viewedChildAgent.sessionId}:${viewedChildAgent.agent.id}`}
        sessionId={viewedChildAgent.sessionId}
        sessionLabel={viewedChildAgent.sessionLabel}
        agent={viewedChildAgent.agent}
        width={width}
        focusOnOpen={viewedChildAgent.focusOnOpen}
        onClose={onCloseSubagent}
        onResize={onResize}
        onResizeEnd={onResizeEnd}
      />
    );
  }

  const effectiveTab: RightDrawerTab = activeTab === 'subagent' && hasSubagent ? 'subagent' : 'changes';
  const showTabs = hasChanges && hasSubagent;

  const startDragResize = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    let latest = width;
    const onMove = (move: MouseEvent) => {
      latest = clampChildAgentPanelWidth(startWidth + (startX - move.clientX));
      onResize(latest);
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      onResizeEnd?.(latest);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  const handleResizeKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const delta = event.key === 'ArrowLeft' ? CHILD_AGENT_PANEL_KEY_STEP : -CHILD_AGENT_PANEL_KEY_STEP;
    const next = clampChildAgentPanelWidth(width + delta);
    onResize(next);
    onResizeEnd?.(next);
  };

  const handlePanelKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    if (effectiveTab === 'subagent') onCloseSubagent(true);
    else onCloseChanges();
  };

  let body: React.ReactNode = null;
  if (effectiveTab === 'changes' && changesSession) {
    body = (
      <ChangesDrawer
        sessionId={changesSession.id}
        sessionLabel={changesSession.label}
        showHeader={!showTabs}
        onClose={onCloseChanges}
      />
    );
  } else if (viewedChildAgent) {
    body = (
      <ChildAgentViewer
        key={`${viewedChildAgent.sessionId}:${viewedChildAgent.agent.id}`}
        sessionId={viewedChildAgent.sessionId}
        sessionLabel={viewedChildAgent.sessionLabel}
        agent={viewedChildAgent.agent}
        width={width}
        focusOnOpen={viewedChildAgent.focusOnOpen}
        onClose={onCloseSubagent}
        onResize={onResize}
        onResizeEnd={onResizeEnd}
      />
    );
  }

  return (
    <aside
      ref={panelRef}
      className="right-drawer"
      style={{ width }}
      aria-label="Session side drawer"
      onKeyDown={handlePanelKeyDown}
    >
      <div
        className="child-agent-resize-handle"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize side drawer"
        aria-valuemin={CHILD_AGENT_PANEL_MIN_WIDTH}
        aria-valuemax={CHILD_AGENT_PANEL_MAX_WIDTH}
        aria-valuenow={width}
        tabIndex={0}
        onMouseDown={startDragResize}
        onKeyDown={handleResizeKey}
      />

      {showTabs && (
        <div className="right-drawer-tabs" role="tablist">
          <div className="right-drawer-tab-list">
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'changes'}
              className={`right-drawer-tab ${effectiveTab === 'changes' ? 'right-drawer-tab--active' : ''}`}
              onClick={() => onSelectTab('changes')}
            >
              Changes
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'subagent'}
              className={`right-drawer-tab ${effectiveTab === 'subagent' ? 'right-drawer-tab--active' : ''}`}
              onClick={() => onSelectTab('subagent')}
            >
              Subagent: {viewedChildAgent!.agent.agentType}
            </button>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close active drawer tab"
            onClick={() => (effectiveTab === 'subagent' ? onCloseSubagent() : onCloseChanges())}
          >
            &times;
          </button>
        </div>
      )}

      <div className="right-drawer-body">{body}</div>
    </aside>
  );
}
