import type { Transfer } from '../hooks/useAttachments';

interface TransferCardsProps {
  transfers: readonly Transfer[];
  onConfirm: (id: string) => void;
  onCancel: (id: string) => void;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

function wording({ phase, subject, target, sentBytes, totalBytes, error }: Transfer): { title: string; detail: string } {
  switch (phase) {
    case 'confirm':
      return { title: `Copy ${formatSize(totalBytes)} to ${target}?`, detail: `${subject}. Tether deletes its copies there after 7 days.` };
    case 'failed':
      return { title: `Could not copy ${subject} to ${target}`, detail: error ?? '' };
    default:
      return { title: `Copying ${subject} to ${target}`, detail: `${formatSize(sentBytes)} of ${formatSize(totalBytes)}` };
  }
}

/** Files on their way to a session, in the corner where notifications appear. */
export function TransferCards({ transfers, onConfirm, onCancel }: TransferCardsProps) {
  return transfers.map(transfer => {
    const { title, detail } = wording(transfer);
    const share = transfer.totalBytes > 0 ? Math.min(1, transfer.sentBytes / transfer.totalBytes) : 0;
    return (
      <div key={transfer.id} className={`notification notification--${transfer.phase === 'failed' ? 'error' : 'info'}`}
        role={transfer.phase === 'copying' ? undefined : 'alert'}>
        <div className="notification-body">
          <div className="notification-title">{title}</div>
          <div className="notification-message">{detail}</div>
          {transfer.phase === 'copying' && (
            <div className="transfer-bar" role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}>
              <div style={{ transform: `scaleX(${share})` }} />
            </div>
          )}
          {transfer.phase === 'confirm' && (
            <button type="button" className="notification-action" onClick={() => onConfirm(transfer.id)}>Copy</button>
          )}
        </div>
        <button type="button" className="transfer-dismiss" onClick={() => onCancel(transfer.id)}>
          {transfer.phase === 'failed' ? 'Dismiss' : 'Cancel'}
        </button>
      </div>
    );
  });
}
