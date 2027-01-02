import { projectKey, type ProjectLaunch } from '../../shared/project-launches';
import type { SessionInfo } from '../../shared/types';
import { getDb, saveDb } from '../db/database';

/** Enough for the folders someone returns to on one machine. */
const MAX_PER_ENVIRONMENT = 12;

type LaunchedSession = Pick<SessionInfo,
  'environmentId' | 'workingDir' | 'worktreeOf' | 'cliTool' | 'customCliBinary' | 'launchSnapshotId' | 'alwaysOnId'>;

const keyOf = (launch: ProjectLaunch) => projectKey(launch.environmentId, launch.workingDir);

/** Most recent first, without folders of environments that are gone. */
export function listProjectLaunches(): ProjectLaunch[] {
  const db = getDb();
  const environmentIds = new Set(db.environments.map(environment => environment.id));
  return db.projectLaunches.filter(launch => !launch.environmentId || environmentIds.has(launch.environmentId));
}

export function rememberProjectLaunch(session: LaunchedSession, now = new Date()): void {
  // An always-on session has its own place in the sidebar and its own start button.
  const workingDir = (session.worktreeOf ?? session.workingDir).trim();
  if (session.alwaysOnId || !workingDir) return;
  const launch: ProjectLaunch = {
    environmentId: session.environmentId ?? undefined,
    workingDir,
    cliTool: session.cliTool ?? 'claude',
    customCliBinary: session.customCliBinary ?? undefined,
    launchSnapshotId: session.launchSnapshotId,
    lastUsedAt: now.toISOString(),
  };
  const key = keyOf(launch);
  const perEnvironment = new Map<string | undefined, number>();
  getDb().projectLaunches = [launch, ...listProjectLaunches().filter(other => keyOf(other) !== key)].filter(({ environmentId }) => {
    const count = (perEnvironment.get(environmentId) ?? 0) + 1;
    perEnvironment.set(environmentId, count);
    return count <= MAX_PER_ENVIRONMENT;
  });
  saveDb();
}

export function forgetProjectLaunch(environmentId: string | undefined, workingDir: string): void {
  const db = getDb();
  const key = projectKey(environmentId, workingDir);
  const kept = db.projectLaunches.filter(launch => keyOf(launch) !== key);
  if (kept.length === db.projectLaunches.length) return;
  db.projectLaunches = kept;
  saveDb();
}
