import { useSharedNow } from '../hooks/useNow';
import { formatAge } from '../utils/session-status';

/** How long a session has had its current status, such as "4m". */
export function StatusAge({ since }: Readonly<{ since?: number }>) {
  const now = useSharedNow();
  if (since === undefined) return null;
  return (
    <span className="status-age" title={`Since ${new Date(since).toLocaleString()}`}>{formatAge(now - since)}</span>
  );
}
