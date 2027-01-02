import { MAX_ALWAYS_ON_NAME_LENGTH, messageName, type AlwaysOnInfo } from '../../shared/always-on';
import type { EnvironmentInfo, SessionInfo } from '../../shared/types';
import { isBlockedReason } from '../../shared/waiting-reason';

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

const comparablePath = (path: string) => path.trim().replaceAll('\\', '/').replace(/\/$/, '').toLowerCase();

/**
 * A free name for a new always-on session: the folder it looks after, or the
 * machine when it starts from the folder that holds every repo.
 */
export function suggestAlwaysOnName({ environment, directory, reposRoot, taken = [] }: {
  environment: Pick<EnvironmentInfo, 'name' | 'type' | 'config'> | undefined;
  directory: string;
  reposRoot: string | null;
  taken?: readonly string[];
}): string {
  const isLocal = !environment || environment.type === 'local';
  const defaultDir = environment?.config?.defaultDir;
  const wholeMachine = isLocal ? reposRoot : typeof defaultDir === 'string' ? defaultDir : '~';
  const folder = directory.split(/[\\/:~]/).findLast(part => part.trim());
  const subject = !folder || (wholeMachine && comparablePath(directory) === comparablePath(wholeMachine))
    ? (isLocal ? 'pc' : environment.name)
    : folder;
  // The same text as the address other sessions use, so there is one name to remember.
  const base = messageName(`${subject.slice(0, MAX_ALWAYS_ON_NAME_LENGTH - 10)} worker`).toLowerCase();
  const used = new Set(taken.map(name => messageName(name).toLowerCase()));
  let name = base;
  for (let n = 2; used.has(messageName(name).toLowerCase()); n++) name = `${base}-${n}`;
  return name;
}

/** Second line of a row: what it is doing, or why it is not running. */
export function alwaysOnDetail(row: AlwaysOnInfo, session?: Pick<SessionInfo, 'state' | 'waitingReason'>): string {
  switch (row.status) {
    case 'starting': return 'Starting';
    case 'retrying': return `Restarting: ${row.error ?? 'ended unexpectedly'}`;
    case 'failed': return `Failed: ${row.error ?? 'could not start'}`;
    case 'stopped': return 'Stopped';
    default:
      if (session?.state === 'starting') return 'Starting';
      if (session?.state === 'running') return 'Working';
      return session?.state === 'waiting' && isBlockedReason(session.waitingReason) ? 'Needs you' : 'Ready';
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
