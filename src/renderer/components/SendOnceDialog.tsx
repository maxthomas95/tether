import { useId, useMemo, useRef, useState } from 'react';
import type { EnvironmentInfo, SessionInfo } from '../../shared/types';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useFocusTrap } from '../hooks/useFocusTrap';
import {
  SEND_ONCE_SNIPPETS,
  classifySendOnceTarget,
  encodeSendOncePaste,
  type ClassifiedSendOnceTarget,
} from '../utils/send-once';
import { statusLook } from '../utils/session-status';
import '../styles/workflows.css';

interface SendOnceDialogProps {
  sessions: readonly SessionInfo[];
  environments: readonly EnvironmentInfo[];
  onClose: () => void;
  onSent?: (count: number) => void;
}

function TargetRow({
  target,
  selected,
  onToggle,
}: Readonly<{ target: ClassifiedSendOnceTarget; selected: boolean; onToggle: () => void }>) {
  const look = statusLook(target.session, false);
  return (
    <label className={`workflow-check-card ${target.ready ? '' : 'workflow-check-card--disabled'}`}>
      <input
        type="checkbox"
        checked={target.ready && selected}
        disabled={!target.ready}
        onChange={onToggle}
      />
      <span className={`status-dot status-dot--${look.dotClass}`} style={{ marginTop: 4 }} aria-hidden="true" />
      <div className="workflow-check-card__body">
        <div className="workflow-check-card__title">
          {target.session.label} <span className="form-hint">· {target.environmentName}</span>
        </div>
        <div className={target.ready ? 'workflow-check-card__meta' : 'workflow-check-card__warn'}>
          {target.reason}
        </div>
      </div>
      <span className={`workflow-pill ${target.ready ? 'workflow-pill--ready' : 'workflow-pill--guarded'}`}>
        {target.ready ? 'Ready' : 'Guarded'}
      </span>
    </label>
  );
}

export function SendOnceDialog({ sessions, environments, onClose, onSent }: Readonly<SendOnceDialogProps>) {
  const formId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const envMap = useMemo(() => new Map(environments.map(e => [e.id, e])), [environments]);
  const targets = useMemo(() => sessions.map(s => classifySendOnceTarget(s, envMap)), [sessions, envMap]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => (
    new Set(targets.filter(t => t.ready).map(t => t.session.id))
  ));
  const [text, setText] = useState('');
  const [pressEnter, setPressEnter] = useState(true);

  useEscapeKey(onClose, true);
  useFocusTrap(dialogRef, true);

  const readySelected = targets.filter(t => t.ready && selectedIds.has(t.session.id));
  const guardedCount = targets.filter(t => !t.ready).length;
  const distinctEnvs = Array.from(new Set(readySelected.map(t => t.environmentName)));

  const toggle = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSend = () => {
    const trimmed = text.trim();
    if (!trimmed || readySelected.length === 0) return;
    const payload = encodeSendOncePaste(trimmed);
    for (const target of readySelected) {
      window.electronAPI.session.sendInput(target.session.id, payload);
      if (pressEnter) {
        const sid = target.session.id;
        setTimeout(() => window.electronAPI.session.sendInput(sid, '\r'), 120);
      }
    }
    onSent?.(readySelected.length);
    onClose();
  };

  return (
    <div className="dialog-overlay">
      <div
        ref={dialogRef}
        className="dialog workflow-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Send once to selected sessions"
      >
        <div className="dialog-header">
          <span>Send once to selected sessions</span>
          <button type="button" className="dialog-close" aria-label="Close dialog" onClick={onClose}>&times;</button>
        </div>

        <div className="dialog-body">
          <div className="form-group">
            <span className="form-label">Quick snippets</span>
            <div className="workflow-snippets">
              {SEND_ONCE_SNIPPETS.map(snippet => (
                <button
                  key={snippet.id}
                  type="button"
                  className="form-btn"
                  onClick={() => setText(snippet.text)}
                >
                  {snippet.label}
                </button>
              ))}
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor={`${formId}-prompt`}>Prompt to send once</label>
            <textarea
              id={`${formId}-prompt`}
              className="form-input"
              rows={3}
              value={text}
              onChange={e => setText(e.target.value)}
              placeholder="Type a one-shot instruction to send to the selected sessions…"
            />
          </div>

          <div className="form-group">
            <span className="form-label">
              Target sessions ({readySelected.length} selected{guardedCount > 0 ? ` · ${guardedCount} guarded` : ''})
            </span>
            {distinctEnvs.length > 1 && (
              <p className="form-hint" style={{ color: 'var(--status-waiting)', marginBottom: 6 }}>
                Spans multiple environments: {distinctEnvs.join(', ')}.
              </p>
            )}
            <div className="workflow-check-list" style={{ maxHeight: 220, overflow: 'auto' }}>
              {targets.length === 0 ? (
                <p className="form-hint">No open sessions available.</p>
              ) : (
                targets.map(target => (
                  <TargetRow
                    key={target.session.id}
                    target={target}
                    selected={selectedIds.has(target.session.id)}
                    onToggle={() => toggle(target.session.id)}
                  />
                ))
              )}
            </div>
          </div>
        </div>

        <div className="dialog-footer" style={{ justifyContent: 'space-between' }}>
          <label className="form-radio-label">
            <input type="checkbox" checked={pressEnter} onChange={e => setPressEnter(e.target.checked)} />
            Press Enter after pasting
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="form-btn" onClick={onClose}>Cancel</button>
            <button
              type="button"
              className="form-btn form-btn--primary"
              disabled={!text.trim() || readySelected.length === 0}
              onClick={handleSend}
            >
              Send to {readySelected.length} {readySelected.length === 1 ? 'session' : 'sessions'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
