import { useEffect, useRef, useState } from 'react';
import type { AttentionItem } from '../../utils/attention-queue';
import { Icon } from '../Icon';
import { AwayList } from './AwayList';

interface SidebarUtilitiesProps {
  queue: readonly AttentionItem[];
  nextWaitingShortcut: string;
  onOpenSettings: () => void;
  onActivateSession: (sessionId: string) => void;
  onMarkFinishedSeen: () => void;
}

/** The attention pill shares the permanent Settings row to avoid layout shifts. */
export function SidebarUtilities({ queue, nextWaitingShortcut, onOpenSettings, onActivateSession, onMarkFinishedSeen }: Readonly<SidebarUtilitiesProps>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLButtonElement>(null);
  const finished = queue.filter(item => item.kind === 'finished').length;
  const needYou = queue.length - finished;
  const shown = open && queue.length > 0;

  useEffect(() => { if (queue.length === 0) setOpen(false); }, [queue.length]);
  useEffect(() => {
    if (!shown) return;
    const closeOutside = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', closeOutside);
    return () => document.removeEventListener('mousedown', closeOutside);
  }, [shown]);

  return (
    <div ref={rootRef} className="sidebar-utilities">
      <button className="sidebar-settings" onClick={onOpenSettings}><Icon name="settings" /> Settings</button>
      {queue.length > 0 && (
        <button
          ref={pillRef}
          type="button"
          className={`attention-queue-pill${needYou > 0 ? '' : ' attention-queue-pill--finished'}`}
          aria-haspopup="dialog"
          aria-expanded={shown}
          onClick={() => setOpen(value => !value)}
          title={nextWaitingShortcut ? `Show them. ${nextWaitingShortcut} jumps to the next one.` : 'Show them'}
        >
          {needYou > 0 && <span className="attention-queue-need">{needYou} need{needYou === 1 ? 's' : ''} you</span>}
          {finished > 0 && <span className="attention-queue-finished">{finished} finished</span>}
        </button>
      )}
      {shown && (
        <AwayList
          items={queue}
          onActivate={id => { setOpen(false); onActivateSession(id); }}
          onMarkFinishedSeen={onMarkFinishedSeen}
          onClose={() => { setOpen(false); pillRef.current?.focus(); }}
        />
      )}
    </div>
  );
}
