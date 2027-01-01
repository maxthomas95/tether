import type { AlwaysOnInfo } from '../../../shared/always-on';
import type { EnvironmentInfo, SessionInfo } from '../../../shared/types';
import type { PaneLocation } from '../../lib/layout-tree';
import { alwaysOnDetail, placeholderSession } from '../../utils/always-on';
import { isEndedState } from '../../utils/session-status';
import { SessionItem, type SessionMenuItem } from './SessionItem';

interface AlwaysOnSectionProps {
  rows: AlwaysOnInfo[];
  sessions: SessionInfo[];
  environmentById: ReadonlyMap<string, EnvironmentInfo>;
  activeSessionId: string | null;
  visibleSessionIds: ReadonlySet<string>;
  paneLocations: ReadonlyMap<string, PaneLocation>;
  hiddenPaneIds: ReadonlySet<string>;
  onSelectSession: (sessionId: string) => void;
  onStart: (id: string) => void;
  onStop: (row: AlwaysOnInfo) => void;
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
  onCopyHandoff: (row: AlwaysOnInfo, machine: string) => void;
  onToggleNotificationsMuted: (sessionId: string, muted: boolean) => void;
  onDragStart: (sessionId: string) => void;
  onDragEnd: () => void;
  onFocusPane: (paneId: string) => void;
  getPreviewLines: (sessionId: string) => string[];
}

function machineName(environment: EnvironmentInfo | undefined): string {
  return environment && environment.type !== 'local' ? environment.name : 'my PC';
}

/** Sessions that run whenever Tether does. Hidden until there is one; New session creates them. */
export function AlwaysOnSection(props: Readonly<AlwaysOnSectionProps>) {
  const { rows, sessions, environmentById } = props;
  if (rows.length === 0) return null;

  const menuFor = (row: AlwaysOnInfo, ended: boolean): SessionMenuItem[] => {
    const items: SessionMenuItem[] = [];
    if (ended) items.push({ label: row.status === 'retrying' ? 'Start now' : 'Start', onSelect: () => props.onStart(row.id) });
    if (row.status === 'retrying') items.push({ label: 'Stop restarting', onSelect: () => props.onStop(row) });
    if (row.reachable) {
      const environment = row.environmentId ? environmentById.get(row.environmentId) : undefined;
      items.push({ label: 'Copy handoff instructions', onSelect: () => props.onCopyHandoff(row, machineName(environment)) });
    }
    return items;
  };

  return (
    <section className="always-on-section" aria-label="Always on">
      <div className="sidebar-section-heading">
        <span title="These start with Tether and run until you quit it">Always on</span>
      </div>
      {rows.map(row => {
        const live = row.sessionId ? sessions.find(session => session.id === row.sessionId) : undefined;
        const session = live ?? placeholderSession(row);
        const location = live && props.paneLocations.get(live.id);
        return (
          <SessionItem
            key={row.id}
            session={session}
            detail={alwaysOnDetail(row, row.environmentId ? environmentById.get(row.environmentId) : undefined)}
            extraMenuItems={menuFor(row, isEndedState(session.state))}
            isActive={live !== undefined && live.id === props.activeSessionId}
            isVisibleInLayout={live ? props.visibleSessionIds.has(live.id) : false}
            // Resting at its prompt is this session's normal state; only a permission prompt needs attention.
            bangSuppressed
            onClick={() => (live ? props.onSelectSession(live.id) : props.onStart(row.id))}
            onStop={() => props.onStop(row)}
            onRename={name => props.onRename(row.id, name)}
            onRemove={() => props.onRemove(row.id)}
            onToggleNotificationsMuted={live ? muted => props.onToggleNotificationsMuted(live.id, muted) : undefined}
            onDragStart={live ? props.onDragStart : undefined}
            onDragEnd={live ? props.onDragEnd : undefined}
            paneLocation={location}
            paneHidden={location ? props.hiddenPaneIds.has(location.paneId) : false}
            onFocusPane={props.onFocusPane}
            getPreviewLines={live ? props.getPreviewLines : undefined}
          />
        );
      })}
    </section>
  );
}
