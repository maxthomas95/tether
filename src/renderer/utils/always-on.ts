import { messageName, type AlwaysOnInfo } from '../../shared/always-on';
import type { EnvironmentInfo, SessionInfo } from '../../shared/types';
import { abbreviatePath } from './paths';

/** What a row shows when it has no session yet, or its last start never got that far. */
export function placeholderSession(row: AlwaysOnInfo): SessionInfo {
  return {
    id: row.id,
    alwaysOnId: row.id,
    environmentId: row.environmentId ?? null,
    cliTool: row.cliTool,
    customCliBinary: row.customCliBinary,
    label: row.name,
    workingDir: row.workingDir,
    state: row.status === 'starting' || row.status === 'stopped' ? row.status : 'dead',
    createdAt: row.createdAt,
  };
}

/** Second line of a row: where it runs, or why it is not running. */
export function alwaysOnDetail(row: AlwaysOnInfo, environment: EnvironmentInfo | undefined): string {
  switch (row.status) {
    case 'starting': return 'Starting';
    case 'retrying': return `Restarting soon: ${row.error ?? 'ended unexpectedly'}`;
    case 'failed': return `Not running: ${row.error ?? 'could not start'}`;
    case 'stopped': return 'Stopped';
    default: {
      const folder = abbreviatePath(row.workingDir);
      return environment && environment.type !== 'local' ? `${environment.name} · ${folder}` : folder;
    }
  }
}

/** Text for another Claude Code session, which has the tools to find and message this one. */
export function handoffInstructions(row: AlwaysOnInfo, machine: string): string {
  const name = messageName(row.name);
  return [
    `A Claude Code session named "${name}" is always running on ${machine}, in ${row.workingDir}.`,
    `When work belongs on that machine, hand it over: find "${name}" with ListAgents and send it a message with SendMessage.`,
    'It has not seen this conversation, so say what to do, which repository and branch, what is already known, and what to report back.',
    'It replies with a message when it is done. Carry on with anything that does not depend on the answer.',
  ].join('\n');
}
