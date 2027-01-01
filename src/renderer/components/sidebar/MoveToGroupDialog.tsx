import { useEffect, useId, useRef, useState } from 'react';
import type { SessionInfo } from '../../../shared/types';
import type { NamedGroup } from '../../utils/sidebar-order';
import { MAX_GROUP_NAME_LENGTH } from '../../hooks/useSessionGroups';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { abbreviatePath } from '../../utils/paths';

interface MoveToGroupDialogProps {
  session: Pick<SessionInfo, 'label' | 'workingDir' | 'groupId'>;
  /** Named groups in the session's environment. */
  groups: NamedGroup[];
  onMove: (groupId: string | null) => Promise<boolean>;
  onCreate: (name: string) => Promise<boolean>;
  onClose: () => void;
}

export function MoveToGroupDialog({ session, groups, onMove, onCreate, onClose }: Readonly<MoveToGroupDialogProps>) {
  const inputId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  useEscapeKey(onClose, true);
  useFocusTrap(dialogRef, true);

  useEffect(() => {
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  const run = async (action: () => Promise<boolean>) => {
    if (busy) return;
    setBusy(true);
    const done = await action();
    setBusy(false);
    if (done) onClose();
  };

  return (
    <div className="dialog-overlay" role="presentation" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={dialogRef} className="dialog" role="dialog" aria-modal="true" aria-label={`Move ${session.label} to a group`} style={{ width: 400 }}>
        <div className="dialog-header">
          <span>Move “{session.label}” to group</span>
          <button className="dialog-close" aria-label="Close dialog" onClick={onClose}>&times;</button>
        </div>
        <div className="dialog-body">
          {(groups.length > 0 || session.groupId) && (
            <div className="move-to-group-list">
              {groups.map(group => (
                <button key={group.id} type="button" className="form-btn" disabled={busy || group.id === session.groupId}
                  onClick={() => { void run(() => onMove(group.id)); }}>
                  {group.name}{group.id === session.groupId && ' (current)'}
                </button>
              ))}
              {session.groupId && (
                <button type="button" className="form-btn" disabled={busy} title={session.workingDir}
                  onClick={() => { void run(() => onMove(null)); }}>
                  No group (list under {abbreviatePath(session.workingDir)})
                </button>
              )}
            </div>
          )}
          <form onSubmit={e => { e.preventDefault(); if (name.trim()) void run(() => onCreate(name)); }}>
            <label className="form-label" htmlFor={inputId}>New group</label>
            <div className="form-row">
              <input ref={inputRef} id={inputId} className="form-input" value={name} maxLength={MAX_GROUP_NAME_LENGTH}
                placeholder="Group name" onChange={e => setName(e.target.value)} />
              <button type="submit" className="form-btn form-btn--primary" disabled={busy || !name.trim()}>Create</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
