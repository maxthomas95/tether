import type { CliToolId } from './cli-tools';

/**
 * How a folder was last started, so it can be started the same way again. The
 * settings themselves stay encrypted in the main process, behind the snapshot id.
 */
export interface ProjectLaunch {
  environmentId?: string;
  workingDir: string;
  cliTool: CliToolId;
  customCliBinary?: string;
  launchSnapshotId?: string;
  lastUsedAt: string;
}

/** One folder on one machine. Windows paths are compared without case or a trailing separator. */
export function projectKey(environmentId: string | null | undefined, workingDir: string): string {
  const trimmed = workingDir.trim();
  const isWindowsPath = /^[a-z]:[\\/]/i.test(trimmed);
  let folder = isWindowsPath ? trimmed.replaceAll('/', '\\').toLowerCase() : trimmed;
  while (folder.length > 1 && (folder.endsWith('/') || (isWindowsPath && folder.endsWith('\\')))) folder = folder.slice(0, -1);
  return JSON.stringify([environmentId ?? null, folder]);
}
