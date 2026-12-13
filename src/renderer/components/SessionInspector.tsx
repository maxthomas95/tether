import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { Icon } from './Icon';
import type { InspectorViewModel } from '../utils/session-inspector';

interface SessionInspectorProps {
  view: InspectorViewModel;
  sessionLabel?: string;
  isOpen: boolean;
  onOpen: () => void;
  onClose: () => void;
}

export function SessionInspector({
  view,
  sessionLabel,
  isOpen,
  onOpen,
  onClose,
}: Readonly<SessionInspectorProps>) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, isOpen);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  return (
    <>
      <button
        type="button"
        className="pane-status-strip-details"
        onClick={onOpen}
        title="Show session details"
        aria-label="Show session details"
        aria-haspopup="dialog"
      >
        <Icon name="more" />
      </button>
      {isOpen && createPortal(
        <div className="dialog-overlay" onMouseDown={onClose} role="presentation">
          <div
            ref={dialogRef}
            className="dialog session-inspector-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Session details"
            tabIndex={-1}
            onMouseDown={event => event.stopPropagation()}
          >
            <div className="dialog-header">
              <div className="session-inspector-heading">
                <h2>Session details</h2>
                {sessionLabel && <div className="session-inspector-subtitle" title={sessionLabel}>{sessionLabel}</div>}
              </div>
              <button className="dialog-close" aria-label="Close dialog" onClick={onClose}><Icon name="close" /></button>
            </div>
            <div className="dialog-body session-inspector-body" tabIndex={0}>
              {view.sections.map(section => (
                <section key={section.title}>
                  <h3>{section.title}</h3>
                  <dl>
                    {section.rows.map(row => (
                      <div className="session-inspector-row" key={row.label}>
                        <dt>{row.label}</dt>
                        <dd className={row.muted ? 'session-inspector-muted' : undefined}>{row.value}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
            <div className="dialog-footer">
              <button type="button" className="form-btn" onClick={onClose}>Close</button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
