import { v4 as uuidv4 } from 'uuid';
import {
  MAX_ALWAYS_ON_SESSIONS, messagingFlags, supportsMessaging,
  type AlwaysOnInfo, type AlwaysOnSession, type AlwaysOnStatus, type CreateAlwaysOnOptions,
} from '../../shared/always-on';
import { toolSupportsResume } from '../../shared/cli-tools';
import type { CreateSessionOptions, SessionInfo } from '../../shared/types';
import { getDb, saveDb } from '../db/database';
import { getEnvironment } from '../db/environment-repo';
import { createLogger } from '../logger';
import { captureLaunchIntent, createLaunchSnapshot, readLaunchIntent } from '../session/launch-snapshots';
import type { Session, SessionManager } from '../session/session-manager';
import { assertNameAvailable, normalizeAlwaysOnName } from './normalize';

const log = createLogger('always-on');

/** Waits before each restart. The last one repeats while a remote machine cannot be reached. */
const RESTART_DELAYS_MS = [2_000, 10_000, 30_000, 60_000, 300_000];
/** A session that lasted this long earns a fresh set of restarts. */
const HEALTHY_AFTER_MS = 5 * 60_000;
/** A resumed session that ends sooner than this probably cannot be resumed. */
const RESUME_FAILED_WITHIN_MS = 30_000;
/** Trying these again without the user can only fail again, prompt again, or lock an account. */
const NEEDS_USER = /auth|password|passphrase|host key|vault|denied|launch settings|launch profile/i;

interface Run {
  status: AlwaysOnStatus;
  sessionId?: string;
  error?: string;
  /** Restarts used since the session was last healthy. */
  restarts: number;
  startedAt: number;
  /** The current session was started by resuming a conversation. */
  resumed: boolean;
  /** Conversation the next start should continue, if any. */
  resumeId?: string;
  timer?: ReturnType<typeof setTimeout>;
  /** Changes on every start, stop and remove, so a start still in flight can tell it was overtaken. */
  generation: number;
}

export interface AlwaysOnDeps {
  manager: Pick<SessionManager, 'addLifecycleObserver' | 'getSession' | 'removeSession' | 'renameSession' | 'stopSession'>;
  /** Creates a session wired to the renderer, as the New Session dialog does. */
  launch(opts: CreateSessionOptions): Promise<Session>;
  onChanged(sessions: AlwaysOnInfo[]): void;
  onSession(session: SessionInfo, replacedId?: string): void;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Keeps saved sessions running for as long as Tether is open. It only decides
 * when to start one: each is an ordinary session, and nothing here reads its
 * output or sends it work.
 */
export class AlwaysOnService {
  private readonly runs = new Map<string, Run>();
  private readonly unsubscribe: () => void;
  private startedAll = false;
  private disposed = false;

  constructor(private readonly deps: AlwaysOnDeps) {
    this.unsubscribe = deps.manager.addLifecycleObserver({
      onStateChanged: session => this.handleState(session),
      onRemoved: sessionId => this.handleRemoved(sessionId),
    });
  }

  list(): AlwaysOnInfo[] {
    return this.rows().map(row => {
      const run = this.runs.get(row.id);
      return { ...row, status: run?.status ?? 'stopped', sessionId: run?.sessionId, error: run?.error };
    });
  }

  async create(options: CreateAlwaysOnOptions): Promise<SessionInfo> {
    const { launch } = options;
    const cliTool = launch.cliTool ?? 'claude';
    const name = normalizeAlwaysOnName(options.name);
    const reachable = options.reachable && supportsMessaging(cliTool);
    if (this.rows().length >= MAX_ALWAYS_ON_SESSIONS) throw new Error(`Always-on sessions are limited to ${MAX_ALWAYS_ON_SESSIONS}`);
    assertNameAvailable(this.rows(), name, reachable);

    const row: AlwaysOnSession = {
      id: uuidv4(),
      name,
      workingDir: launch.workingDir,
      environmentId: launch.environmentId,
      cliTool,
      customCliBinary: cliTool === 'custom' ? launch.customCliBinary : undefined,
      launchSnapshotId: createLaunchSnapshot(captureLaunchIntent(launch)),
      reachable,
      createdAt: new Date().toISOString(),
    };
    getDb().alwaysOnSessions.push(row);
    saveDb();
    const session = await this.launchRow(row);
    if (session) return session;
    const reason = this.runs.get(row.id)?.error ?? 'The session was stopped while it was starting';
    this.remove(row.id);
    throw new Error(reason);
  }

  /** One at a time: several CLIs starting in one folder are told apart by when their history files appear. */
  async startAll(): Promise<void> {
    if (this.startedAll) return;
    this.startedAll = true;
    for (const row of this.rows()) {
      // Skip any the user started or removed while earlier ones were starting.
      if (!this.runs.has(row.id) && this.rows().includes(row)) await this.launchRow(row);
    }
  }

  /** Null when it is already running or did not start; the reason is in `list()`. */
  async start(id: string): Promise<SessionInfo | null> {
    const row = this.requireRow(id);
    const run = this.run(id);
    if (run.status === 'starting' || run.status === 'running') return null;
    run.restarts = 0;
    return this.launchRow(row);
  }

  async stop(id: string): Promise<void> {
    this.requireRow(id);
    const run = this.run(id);
    if (run.status === 'running' && run.sessionId) {
      // Its exit arrives as a state change, which records where to resume.
      await this.deps.manager.stopSession(run.sessionId);
      return;
    }
    this.cancel(run);
    run.status = 'stopped';
    run.error = undefined;
    this.changed();
  }

  rename(id: string, input: string): void {
    const row = this.requireRow(id);
    const name = normalizeAlwaysOnName(input);
    assertNameAvailable(this.rows(), name, row.reachable, id);
    row.name = name;
    saveDb();
    const sessionId = this.runs.get(id)?.sessionId;
    if (sessionId) this.deps.manager.renameSession(sessionId, name);
    this.changed();
  }

  remove(id: string): void {
    const db = getDb();
    db.alwaysOnSessions = db.alwaysOnSessions.filter(row => row.id !== id);
    saveDb();
    const run = this.runs.get(id);
    this.runs.delete(id);
    if (run) {
      this.cancel(run);
      if (run.sessionId) this.deps.manager.removeSession(run.sessionId);
    }
    this.changed();
  }

  removeForEnvironment(environmentId: string): void {
    for (const row of this.rows().filter(candidate => candidate.environmentId === environmentId)) this.remove(row.id);
  }

  /** Called before sessions are torn down at quit, so none of those exits look like a crash. */
  dispose(): void {
    this.disposed = true;
    this.unsubscribe();
    for (const run of this.runs.values()) this.cancel(run);
  }

  private rows(): AlwaysOnSession[] {
    return getDb().alwaysOnSessions;
  }

  private requireRow(id: string): AlwaysOnSession {
    const row = this.rows().find(candidate => candidate.id === id);
    if (!row) throw new Error('That always-on session no longer exists');
    return row;
  }

  private run(id: string): Run {
    let run = this.runs.get(id);
    if (!run) {
      run = { status: 'stopped', restarts: 0, startedAt: 0, resumed: false, generation: 0 };
      this.runs.set(id, run);
    }
    return run;
  }

  private changed(): void {
    if (!this.disposed) this.deps.onChanged(this.list());
  }

  private cancel(run: Run): void {
    run.generation++;
    if (run.timer) clearTimeout(run.timer);
    run.timer = undefined;
  }

  private launchOptions(row: AlwaysOnSession, resumeId: string | undefined): CreateSessionOptions {
    const intent = row.launchSnapshotId ? readLaunchIntent(row.launchSnapshotId) : undefined;
    return {
      alwaysOnId: row.id,
      label: row.name,
      workingDir: row.workingDir,
      environmentId: row.environmentId,
      cliTool: row.cliTool,
      customCliBinary: row.customCliBinary,
      profileId: intent?.profileId,
      env: intent?.env,
      cliArgs: [...(intent?.cliArgs ?? []), ...(row.reachable ? messagingFlags(row.name) : [])],
      disabledInheritedFlags: intent?.disabledInheritedFlags,
      resumeToolSessionId: resumeId,
    };
  }

  /** Returns the new session, or null when it did not start or was overtaken. Never throws. */
  private async launchRow(row: AlwaysOnSession): Promise<SessionInfo | null> {
    if (this.disposed) return null;
    const run = this.run(row.id);
    this.cancel(run);
    const { generation } = run;
    const resumeId = run.resumeId;
    run.status = 'starting';
    run.error = undefined;
    this.changed();

    let session: Session;
    try {
      session = await this.deps.launch(this.launchOptions(row, resumeId));
    } catch (err) {
      if (run.generation === generation) this.handleLaunchFailure(row, run, errorMessage(err));
      return null;
    }
    if (run.generation !== generation) {
      this.deps.manager.removeSession(session.id);
      return null;
    }

    const replacedId = run.sessionId;
    run.sessionId = session.id;
    run.startedAt = Date.now();
    run.resumed = session.resumed || session.resumeOutcome === 'requested';
    run.status = 'running';
    const info = session.toInfo();
    this.deps.onSession(info, replacedId);
    if (replacedId) this.deps.manager.removeSession(replacedId);
    this.changed();
    // It may already have ended while the launch was settling.
    this.handleState(session);
    return info;
  }

  private handleLaunchFailure(row: AlwaysOnSession, run: Run, error: string): void {
    log.warn('Always-on session did not start', { id: row.id, error });
    const environment = row.environmentId ? getEnvironment(row.environmentId) : undefined;
    const remote = !!environment && environment.type !== 'local';
    if (remote && !NEEDS_USER.test(error)) this.scheduleRestart(row, run, error);
    else this.giveUp(run, error);
  }

  private handleState(session: Session): void {
    const row = this.rows().find(candidate => candidate.id === session.alwaysOnId);
    const run = row && this.runs.get(row.id);
    if (!row || !run || run.sessionId !== session.id || run.status !== 'running') return;
    if (session.state !== 'stopped' && session.state !== 'dead') return;

    const lasted = Date.now() - run.startedAt;
    const resumeFailed = run.resumed && lasted < RESUME_FAILED_WITHIN_MS;
    const canResume = toolSupportsResume(row.cliTool) && !resumeFailed;
    run.resumeId = canResume ? session.toolSessionId ?? undefined : undefined;

    // Stopped here, or the user left the CLI with its own exit command.
    if (session.state === 'stopped') {
      run.status = 'stopped';
      this.changed();
      return;
    }
    if (lasted >= HEALTHY_AFTER_MS) run.restarts = 0;
    if (run.restarts >= RESTART_DELAYS_MS.length) this.giveUp(run, 'It kept ending unexpectedly. Open it to see why.');
    else this.scheduleRestart(row, run, 'Ended unexpectedly');
  }

  private handleRemoved(sessionId: string): void {
    for (const run of this.runs.values()) {
      if (run.sessionId !== sessionId) continue;
      run.sessionId = undefined;
      if (run.status === 'running') run.status = 'stopped';
      this.changed();
    }
  }

  private scheduleRestart(row: AlwaysOnSession, run: Run, error: string): void {
    const delay = RESTART_DELAYS_MS[Math.min(run.restarts, RESTART_DELAYS_MS.length - 1)];
    run.restarts++;
    run.status = 'retrying';
    run.error = error;
    log.info('Restarting always-on session', { id: row.id, delay, restarts: run.restarts });
    run.timer = setTimeout(() => { void this.launchRow(row); }, delay);
    this.changed();
  }

  private giveUp(run: Run, error: string): void {
    run.status = 'failed';
    run.error = error;
    this.changed();
  }
}
