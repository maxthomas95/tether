import { useEffect, useRef, useState } from 'react';
import type { AttentionItem } from '../../utils/attention-queue';
import { statusLook } from '../../utils/session-status';
import { StatusAge } from '../StatusAge';

interface AwayListProps {
  items: readonly AttentionItem[];
  onActivate: (sessionId: string) => void;
  onMarkFinishedSeen: () => void;
  onClose: () => void;
}

/** The last thing each finished session said, by session id. Missing when its history can't be read. */
function useLastReplies(items: readonly AttentionItem[]): ReadonlyMap<string, string> {
  const [replies, setReplies] = useState<ReadonlyMap<string, string>>(new Map());
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const { session, kind } of items) {
      const key = `${session.id}:${session.statusSince}`;
      if (kind !== 'finished' || asked.current.has(key)) continue;
      asked.current.add(key);
      globalThis.electronAPI.session.lastReply(session.id).then(
        reply => { if (reply) setReplies(previous => new Map(previous).set(session.id, reply)); },
        () => { /* The row still says that it finished. */ },
      );
    }
  }, [items]);
  return replies;
}

export function AwayList({ items, onActivate, onMarkFinishedSeen, onClose }: Readonly<AwayListProps>) {
  const listRef = useRef<HTMLDivElement>(null);
  const replies = useLastReplies(items);
  useEffect(() => { listRef.current?.querySelector<HTMLElement>('.away-item')?.focus(); }, []);

  const moveFocus = (step: number) => {
    const rows = [...listRef.current!.querySelectorAll<HTMLElement>('.away-item')];
    const index = rows.indexOf(document.activeElement as HTMLElement);
    rows[(index + step + rows.length) % rows.length]?.focus();
  };

  return (
    <div ref={listRef} className="away-list" role="dialog" aria-label="While you were away" onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); moveFocus(event.key === 'ArrowDown' ? 1 : -1); }
    }}>
      <div className="away-list-header">
        <span>While you were away</span>
        {items.some(item => item.kind === 'finished') && (
          <button type="button" className="away-list-seen" onClick={onMarkFinishedSeen}>Mark finished as seen</button>
        )}
      </div>
      <div className="away-list-items">
        {items.map(({ session }) => {
          const look = statusLook(session, false);
          const detail = replies.get(session.id) ?? session.statusDetail;
          return (
            <button key={session.id} type="button" className="away-item" onClick={() => onActivate(session.id)}>
              <span className={`status-dot status-dot--${look.dotClass}`} aria-hidden="true" />
              <span className="away-item-text">
                <span className="away-item-title"><span>{session.label}</span><StatusAge since={session.statusSince} /></span>
                <span className="away-item-detail">{look.text}{detail && `: ${detail}`}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
