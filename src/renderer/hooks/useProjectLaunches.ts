import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectLaunch } from '../../shared/project-launches';

/** How each recent folder was last started, most recent first. */
export function useProjectLaunches() {
  const [launches, setLaunches] = useState<ProjectLaunch[]>([]);
  const latest = useRef(0);

  /** Only the newest answer counts, so a slow first read cannot undo a later change. */
  const load = useCallback((request: () => Promise<ProjectLaunch[]>) => {
    const id = ++latest.current;
    request().then(
      rows => { if (id === latest.current) setLaunches(rows); },
      () => { /* The list is a convenience: keep what is shown. */ },
    );
  }, []);

  useEffect(() => load(() => globalThis.electronAPI.projects.list()), [load]);

  return {
    launches,
    rememberLaunch: useCallback((sessionId: string) => load(() => globalThis.electronAPI.projects.remember(sessionId)), [load]),
    forgetLaunch: useCallback((environmentId: string | undefined, workingDir: string) =>
      load(() => globalThis.electronAPI.projects.forget(environmentId, workingDir)), [load]),
  };
}
