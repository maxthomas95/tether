import type { CliToolId } from './cli-tools';
import type { CreateSessionOptions, SessionInfo } from './types';

export const MAX_ALWAYS_ON_SESSIONS = 32;
export const MAX_ALWAYS_ON_NAME_LENGTH = 60;

/** What is saved. Flags and environment variables live in the encrypted launch snapshot. */
export interface AlwaysOnSession {
  id: string;
  name: string;
  workingDir: string;
  environmentId?: string;
  cliTool: CliToolId;
  customCliBinary?: string;
  launchSnapshotId?: string;
  /** Other Claude Code sessions may message this one. Claude Code only. */
  reachable: boolean;
  createdAt: string;
}

/**
 * `retrying` waits to start again after a crash or a lost connection. `failed`
 * has given up and needs the user to start it.
 */
export type AlwaysOnStatus = 'stopped' | 'starting' | 'running' | 'retrying' | 'failed';

export interface AlwaysOnInfo extends AlwaysOnSession {
  status: AlwaysOnStatus;
  /** The live or last ended session, if it has one in this run of Tether. */
  sessionId?: string;
  error?: string;
}

export interface CreateAlwaysOnOptions {
  name: string;
  reachable: boolean;
  launch: CreateSessionOptions;
}

export interface AlwaysOnAPI {
  list(): Promise<AlwaysOnInfo[]>;
  /** Saves it and starts it. Nothing is saved when it cannot start. */
  create(options: CreateAlwaysOnOptions): Promise<SessionInfo>;
  /** The saved workspace is back; start everything that is always on. Runs once per app launch. */
  startAll(): Promise<void>;
  /** Null when it is already running or did not start. */
  start(id: string): Promise<SessionInfo | null>;
  stop(id: string): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  remove(id: string): Promise<void>;
  onChanged(cb: (sessions: AlwaysOnInfo[]) => void): () => void;
  /** A session started. `replacedId` is the ended one whose place it takes. */
  onSession(cb: (session: SessionInfo, replacedId?: string) => void): () => void;
}

/** Only Claude Code sessions can message each other by name. */
export function supportsMessaging(cliTool: CliToolId): boolean {
  return cliTool === 'claude';
}

/** The address other sessions use. CLI flags split on spaces, so it has none. */
export function messageName(name: string): string {
  return name.trim().split(/\W+/).filter(Boolean).join('-');
}

/** `--name` is the address on this machine; `--remote-control` is what sessions elsewhere reach. */
export function messagingFlags(name: string): string[] {
  const address = messageName(name);
  return [`--name ${address}`, `--remote-control ${address}`];
}
