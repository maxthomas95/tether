import { useEffect, useRef, useState, type DragEvent, type RefObject } from 'react';
import type { EnvironmentInfo } from '../../../shared/types';
import { onKeyActivate, stopPropagationOnKey } from '../../utils/a11y';
import { EnvironmentMark } from '../EnvironmentMark';
import { Icon } from '../Icon';

/** Drag payload type, so environment drags never mix with session or repo-group drags. */
export const ENVIRONMENT_DRAG_TYPE = 'application/tether-environment';

type DropPosition = 'above' | 'below';

/** An action on every session in the home folder, which has no heading of its own to offer them. */
export interface HomeFolderAction {
  label: string;
  disabled?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

interface EnvironmentGroupHeaderProps {
  environment: Pick<EnvironmentInfo, 'id' | 'name' | 'color'>;
  collapsed: boolean;
  runningCount: number;
  menuOpen: boolean;
  menuRef: RefObject<HTMLDivElement | null>;
  /** Index in the sidebar. A change after Move up/down returns focus to this header. */
  position: number;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onToggleCollapsed: () => void;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onEdit: () => void;
  onCliTools: () => void;
  onTestHealth?: () => void;
  onDelete: () => void;
  onMove: (direction: 'up' | 'down') => void;
  onDropEnvironment: (sourceId: string, targetId: string, position: DropPosition) => void;
  homeFolderActions?: readonly HomeFolderAction[];
}

function dropPositionFor(event: DragEvent<HTMLElement>): DropPosition {
  const rect = event.currentTarget.getBoundingClientRect();
  return event.clientY < rect.top + rect.height / 2 ? 'above' : 'below';
}

export function EnvironmentGroupHeader({
  environment,
  collapsed,
  runningCount,
  menuOpen,
  menuRef,
  position,
  canMoveUp,
  canMoveDown,
  onToggleCollapsed,
  onToggleMenu,
  onCloseMenu,
  onEdit,
  onCliTools,
  onTestHealth,
  onDelete,
  onMove,
  onDropEnvironment,
  homeFolderActions = [],
}: Readonly<EnvironmentGroupHeaderProps>) {
  const [dropPosition, setDropPosition] = useState<DropPosition | null>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const draggingSelf = useRef(false);
  const refocusAfterMove = useRef(false);

  // Moving re-mounts the menu item that had focus; put focus back on the
  // header once the environment has landed in its new place.
  useEffect(() => {
    if (!refocusAfterMove.current) return;
    refocusAfterMove.current = false;
    headerRef.current?.focus();
  }, [position]);

  const move = (direction: 'up' | 'down') => {
    if (direction === 'up' ? !canMoveUp : !canMoveDown) return;
    onCloseMenu();
    refocusAfterMove.current = true;
    onMove(direction);
  };

  const run = (action: () => void) => () => { onCloseMenu(); action(); };

  const acceptsDrag = (event: DragEvent<HTMLElement>) =>
    !draggingSelf.current && event.dataTransfer.types.includes(ENVIRONMENT_DRAG_TYPE);

  const className = [
    'env-group-header',
    dropPosition === 'above' ? 'env-group-header--drop-above' : '',
    dropPosition === 'below' ? 'env-group-header--drop-below' : '',
  ].filter(Boolean).join(' ');

  return (
    <div
      ref={headerRef}
      className={className}
      onClick={onToggleCollapsed}
      onKeyDown={onKeyActivate(onToggleCollapsed)}
      role="button"
      tabIndex={0}
      aria-expanded={!collapsed}
      onContextMenu={e => { e.preventDefault(); onToggleMenu(); }}
      style={{ cursor: 'pointer', position: 'relative' }}
      draggable={!menuOpen}
      onDragStart={e => {
        e.stopPropagation();
        draggingSelf.current = true;
        e.dataTransfer.setData(ENVIRONMENT_DRAG_TYPE, environment.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragEnd={() => { draggingSelf.current = false; }}
      onDragOver={e => {
        if (!acceptsDrag(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        setDropPosition(dropPositionFor(e));
      }}
      onDragLeave={e => {
        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
        setDropPosition(null);
      }}
      onDrop={e => {
        if (!acceptsDrag(e)) return;
        e.preventDefault();
        setDropPosition(null);
        const sourceId = e.dataTransfer.getData(ENVIRONMENT_DRAG_TYPE);
        if (sourceId && sourceId !== environment.id) onDropEnvironment(sourceId, environment.id, dropPositionFor(e));
      }}
    >
      <span className="env-group-label">
        <Icon name="chevron" size={14} style={{ transform: collapsed ? undefined : 'rotate(90deg)' }} />
        <EnvironmentMark color={environment.color} />
        <span className="env-group-name" title={environment.name}>{environment.name}</span>
        {runningCount > 0 && (
          <span className="env-group-active"> {runningCount} active</span>
        )}
      </span>
      <button
        ref={menuButtonRef}
        className="icon-button env-group-menu"
        aria-label={`Actions for ${environment.name}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={e => { e.stopPropagation(); onToggleMenu(); }}
        onKeyDown={stopPropagationOnKey}
      ><Icon name="more" /></button>
      {menuOpen && (
        <div ref={menuRef} className="context-menu" onClick={e => e.stopPropagation()} onKeyDown={e => {
          stopPropagationOnKey(e);
          if (e.key === 'Escape') {
            e.preventDefault();
            onCloseMenu();
            menuButtonRef.current?.focus();
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
            const index = items.indexOf(document.activeElement as HTMLElement);
            items[(index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
          }
        }} role="menu" aria-label={`Actions for ${environment.name}`} tabIndex={-1}>
          <div className="context-menu-item" role="menuitem" tabIndex={0}
            onClick={run(onEdit)} onKeyDown={onKeyActivate(run(onEdit))}>
            Edit
          </div>
          <div className="context-menu-item" role="menuitem" tabIndex={0}
            onClick={run(onCliTools)} onKeyDown={onKeyActivate(run(onCliTools))}>
            CLI tools…
          </div>
          {onTestHealth && (
            <div className="context-menu-item" role="menuitem" tabIndex={0}
              onClick={run(onTestHealth)} onKeyDown={onKeyActivate(run(onTestHealth))}>
              Test environment…
            </div>
          )}
          {(canMoveUp || canMoveDown) && (
            <>
              <div className="context-menu-separator" role="separator" />
              <div
                className={`context-menu-item ${canMoveUp ? '' : 'context-menu-item--disabled'}`}
                role="menuitem"
                tabIndex={canMoveUp ? 0 : -1}
                aria-disabled={!canMoveUp || undefined}
                onClick={() => move('up')}
                onKeyDown={onKeyActivate(() => move('up'))}
              >
                Move up
              </div>
              <div
                className={`context-menu-item ${canMoveDown ? '' : 'context-menu-item--disabled'}`}
                role="menuitem"
                tabIndex={canMoveDown ? 0 : -1}
                aria-disabled={!canMoveDown || undefined}
                onClick={() => move('down')}
                onKeyDown={onKeyActivate(() => move('down'))}
              >
                Move down
              </div>
              <div className="context-menu-separator" role="separator" />
            </>
          )}
          {homeFolderActions.length > 0 && (
            <>
              <div className="context-menu-heading" role="presentation">Sessions in the home folder</div>
              {homeFolderActions.map(({ label, disabled, danger, onSelect }) => {
                const select = disabled ? () => { /* shown, but not available */ } : run(onSelect);
                return (
                  <div key={label} role="menuitem" tabIndex={disabled ? -1 : 0} aria-disabled={disabled || undefined}
                    className={['context-menu-item', danger && 'context-menu-item--danger', disabled && 'context-menu-item--disabled'].filter(Boolean).join(' ')}
                    onClick={select} onKeyDown={onKeyActivate(select)}>
                    {label}
                  </div>
                );
              })}
              <div className="context-menu-separator" role="separator" />
            </>
          )}
          <div className="context-menu-item context-menu-item--danger" role="menuitem" tabIndex={0}
            onClick={run(onDelete)} onKeyDown={onKeyActivate(run(onDelete))}>
            Delete
          </div>
        </div>
      )}
    </div>
  );
}
