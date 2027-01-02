import { useRef } from 'react';
import type { TranscriptPreview } from '../../shared/workflows';
import { CLI_TOOL_REGISTRY } from '../../shared/cli-tools';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { onKeyActivate, stopPropagationOnKey } from '../utils/a11y';
import { abbreviatePath } from '../utils/paths';
import '../styles/workflows.css';

interface TranscriptPreviewDialogProps {
  preview: TranscriptPreview | null;
  loading?: boolean;
  error?: string | null;
  onResume: (preview: TranscriptPreview) => void;
  onClose: () => void;
}

export function TranscriptPreviewDialog({
  preview,
  loading = false,
  error = null,
  onResume,
  onClose,
}: Readonly<TranscriptPreviewDialogProps>) {
  const isOpen = Boolean(preview || loading || error);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, isOpen);

  if (!isOpen) return null;

  const toolName = preview
    ? (CLI_TOOL_REGISTRY[preview.cliTool]?.displayName ?? preview.cliTool)
    : 'Transcript';

  return (
    <div
      className="dialog-overlay"
      onClick={onClose}
      onKeyDown={onKeyActivate(onClose)}
      role="button"
      tabIndex={-1}
    >
      <div
        ref={dialogRef}
        className="dialog transcript-preview-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Conversation preview"
        onClick={e => e.stopPropagation()}
        onKeyDown={e => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
            return;
          }
          stopPropagationOnKey(e);
        }}
        tabIndex={-1}
      >
        <div className="dialog-header">
          <span>{preview?.title || 'Conversation preview'}</span>
          <button type="button" className="dialog-close" onClick={onClose} aria-label="Close">&times;</button>
        </div>

        <div className="dialog-body">
          {preview && (
            <div className="workflow-check-card__meta" style={{ marginBottom: 8 }}>
              {toolName}
              {preview.workingDir ? ` · ${abbreviatePath(preview.workingDir)}` : ''}
              {preview.truncated ? ' · Showing recent turns' : ''}
            </div>
          )}
          {loading && <div className="workflow-check-card__meta">Loading transcript…</div>}
          {!loading && error && <div className="form-hint" style={{ color: 'var(--status-dead)' }}>{error}</div>}
          {!loading && !error && preview && preview.entries.length === 0 && (
            <div className="workflow-check-card__meta">No readable user or assistant turns found in this transcript.</div>
          )}
          {!loading && !error && preview && preview.entries.length > 0 && (
            <div className="transcript-preview-entries">
              {preview.entries.map((entry, idx) => (
                <div key={`${entry.role}-${idx}`} className="transcript-preview-entry">
                  <div className="transcript-preview-entry__role">
                    {entry.role === 'user' ? 'You' : toolName}
                  </div>
                  <pre className="transcript-preview-entry__text">{entry.text}</pre>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="dialog-footer">
          <button type="button" className="form-btn" onClick={onClose}>Close</button>
          {preview && (
            <button
              type="button"
              className="form-btn form-btn--primary"
              onClick={() => onResume(preview)}
            >
              Resume conversation
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
