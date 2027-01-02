import { CLI_TOOL_REGISTRY, type CliToolId } from '../../shared/cli-tools';
import type { ProjectLaunch } from '../../shared/project-launches';

const optionalText = (value: unknown) => typeof value === 'string' && value ? value : undefined;

/** Drop rows that could not be started; keep the rest. */
export function normalizeProjectLaunches(value: unknown): ProjectLaunch[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row: unknown): ProjectLaunch[] => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return [];
    const input = row as Record<string, unknown>;
    const workingDir = optionalText(input.workingDir);
    if (!workingDir || typeof input.cliTool !== 'string' || !Object.hasOwn(CLI_TOOL_REGISTRY, input.cliTool)) return [];
    const cliTool = input.cliTool as CliToolId;
    const customCliBinary = cliTool === 'custom' ? optionalText(input.customCliBinary) : undefined;
    if (cliTool === 'custom' && !customCliBinary) return [];
    return [{
      environmentId: optionalText(input.environmentId),
      workingDir, cliTool, customCliBinary,
      launchSnapshotId: optionalText(input.launchSnapshotId),
      lastUsedAt: optionalText(input.lastUsedAt) ?? new Date(0).toISOString(),
    }];
  });
}
