import { useEffect, useRef } from 'react';
import { KEEP_RUNNING_ISSUE_TEXT } from '../../shared/keep-running';
import type { SessionInfo } from '../../shared/types';
import type { NotifyOptions } from '../components/Notifications';

/** Says once when a session that should keep running had to start the normal way. */
export function useKeepRunningNotices(sessions: readonly SessionInfo[], notify: (options: NotifyOptions) => unknown): void {
  const told = useRef(new Set<string>());
  useEffect(() => {
    for (const { id, label, keepRunningIssue } of sessions) {
      if (!keepRunningIssue || told.current.has(id)) continue;
      told.current.add(id);
      notify({
        type: 'warning',
        title: `${label} will end when Tether closes`,
        message: KEEP_RUNNING_ISSUE_TEXT[keepRunningIssue],
      });
    }
  }, [sessions, notify]);
}
