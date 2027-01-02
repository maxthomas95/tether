import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import { quotePosixShellArg as q } from '../../shared/shell-quote';
import { connectSshControl } from '../cli-config/remote/ssh-control-connection';
import { getEnvironment } from '../db/environment-repo';
import { resolveSshConfig } from '../ssh/resolve-ssh-config';
import { authGeneration, markRemoteAuthFailed } from '../usage/remote-auth-state';

/**
 * Short commands on a session's machine for things the user just asked for:
 * copying a file over, or looking through folders. It is a second connection
 * beside the terminal's own, so the PTY stream is never touched.
 *
 * Commands run as the login user, without sudo. Plain `sh` keeps SSH hosts and
 * Coder workspaces on one code path, with no need for an SFTP server.
 */
export interface RemoteShell {
  run(script: string, args: string[], options?: RemoteRunOptions): Promise<string>;
  /** The connection is gone; a new one is needed. */
  isClosed(): boolean;
  close(): void;
}

export interface RemoteRunOptions {
  input?: Readable;
  signal?: AbortSignal;
  /** 0 leaves the limit to `signal`. */
  timeoutMs?: number;
}

/** Everything a login script prints before this line is not ours. */
export const OUTPUT_MARKER = '__TETHER_FILES__';
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const RUN_TIMEOUT_MS = 20_000;
/** A few pastes in a row should not each sign in again. */
const IDLE_CLOSE_MS = 5 * 60_000;
const SSH_AUTH_REFUSED = /authentication methods failed|authentication failed/i;

export class RemoteShellError extends Error {
  constructor(message: string, readonly code: number | null) {
    super(message);
    this.name = 'RemoteShellError';
  }
}

/**
 * Scripts are a single line: a newline inside an argument does not survive
 * every login shell, nor every way of starting `coder` on Windows.
 */
export function buildShellCommand(script: string, args: string[]): string {
  return ['sh', '-c', q(script), 'tether', ...args.map(q)].join(' ');
}

function readOutput(stdout: string, code: number | null): string {
  const at = stdout.lastIndexOf(`${OUTPUT_MARKER}\n`);
  if (at === -1) throw new RemoteShellError('The remote command did not finish', code);
  return stdout.slice(at + OUTPUT_MARKER.length + 1);
}

async function openSshShell(environmentId: string, config: Record<string, unknown>): Promise<RemoteShell> {
  const generation = authGeneration(environmentId);
  let connection: Awaited<ReturnType<typeof connectSshControl>>;
  try {
    connection = await connectSshControl(await resolveSshConfig(config));
  } catch (error) {
    // Background readers must not repeat a sign-in the host just refused.
    if (error instanceof Error && SSH_AUTH_REFUSED.test(error.message) && authGeneration(environmentId) === generation) {
      markRemoteAuthFailed(environmentId);
    }
    throw error;
  }
  let closed = false;
  connection.onClose(() => { closed = true; });
  return {
    run: async (script, args, options) => {
      const result = await connection.exec(buildShellCommand(script, args), {
        input: options?.input, signal: options?.signal, timeoutMs: options?.timeoutMs ?? RUN_TIMEOUT_MS, maxBytes: MAX_OUTPUT_BYTES,
      });
      return readOutput(result.stdout, result.code);
    },
    isClosed: () => closed,
    close: () => { closed = true; connection.end(); },
  };
}

/** `coder ssh` owns the tunnel, so each command is a process of its own. */
function openCoderShell(config: Record<string, unknown>, workspace: string): RemoteShell {
  const binary = typeof config.binaryPath === 'string' && config.binaryPath.trim() ? config.binaryPath.trim() : 'coder';
  const running = new Set<ReturnType<typeof spawn>>();
  let closed = false;
  return {
    run: (script, args, options) => new Promise<string>((resolve, reject) => {
      const child = spawn(binary, ['ssh', '--disable-autostart', workspace, '--', buildShellCommand(script, args)], {
        windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      });
      running.add(child);
      const output: Buffer[] = [];
      let bytes = 0;
      let settled = false;
      const finish = (apply: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        options?.signal?.removeEventListener('abort', abort);
        options?.input?.destroy();
        running.delete(child);
        child.kill();
        apply();
      };
      const fail = (message: string) => finish(() => reject(new Error(message)));
      const abort = () => fail('Remote command cancelled');
      const timeoutMs = options?.timeoutMs ?? RUN_TIMEOUT_MS;
      const timer = timeoutMs > 0 ? setTimeout(() => fail('Remote command timed out'), timeoutMs) : undefined;
      child.stdout.on('data', (data: Buffer) => {
        bytes += data.length;
        if (bytes > MAX_OUTPUT_BYTES) fail('Remote command output exceeded limit');
        else output.push(data);
      });
      // Never retain or log remote stderr; drain it so the process cannot stall.
      child.stderr.on('data', () => { /* discarded by design */ });
      child.stdin.on('error', () => { /* the exit tells the story */ });
      child.on('error', error => finish(() => reject(error)));
      child.on('close', code => finish(() => {
        try { resolve(readOutput(Buffer.concat(output).toString('utf8'), code)); } catch (error) { reject(error); }
      }));
      if (options?.signal?.aborted) { abort(); return; }
      options?.signal?.addEventListener('abort', abort, { once: true });
      if (options?.input) {
        options.input.on('error', error => finish(() => reject(error)));
        options.input.pipe(child.stdin);
      } else child.stdin.end();
    }),
    isClosed: () => closed,
    close: () => {
      closed = true;
      for (const child of running) child.kill();
    },
  };
}

async function openRemoteShell(environmentId: string, workspace: string): Promise<RemoteShell> {
  const env = getEnvironment(environmentId);
  if (env?.type !== 'ssh' && env?.type !== 'coder') throw new Error('This environment is not a remote machine');
  const config = JSON.parse(env.config) as Record<string, unknown>;
  return env.type === 'ssh' ? openSshShell(environmentId, config) : openCoderShell(config, workspace);
}

interface Entry {
  shell: Promise<RemoteShell>;
  users: number;
  idleTimer?: ReturnType<typeof setTimeout>;
}

/** Keeps one connection per machine for a short while, shared by everything that needs it. */
export class RemoteShells {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly open: typeof openRemoteShell = openRemoteShell) {}

  async use<T>(environmentId: string, workspace: string, action: (shell: RemoteShell) => Promise<T>): Promise<T> {
    const key = JSON.stringify([environmentId, workspace]);
    const entry = await this.acquire(key, environmentId, workspace);
    try {
      return await action(await entry.shell);
    } finally {
      this.release(key, entry);
    }
  }

  /** The environment changed or is gone: its next use connects afresh. */
  forget(environmentId: string): void {
    for (const key of [...this.entries.keys()]) {
      if ((JSON.parse(key) as string[])[0] === environmentId) this.drop(key);
    }
  }

  dispose(): void {
    for (const key of [...this.entries.keys()]) this.drop(key);
  }

  private async acquire(key: string, environmentId: string, workspace: string): Promise<Entry> {
    const existing = this.entries.get(key);
    if (existing) {
      const shell = await existing.shell.catch(() => null);
      if (shell && !shell.isClosed() && this.entries.get(key) === existing) return this.hold(existing);
      if (this.entries.get(key) === existing) this.drop(key);
      // Someone else may have reconnected while this call was waiting.
      if (this.entries.has(key)) return this.acquire(key, environmentId, workspace);
    }
    const entry: Entry = { shell: this.open(environmentId, workspace), users: 0 };
    this.entries.set(key, entry);
    entry.shell.catch(() => { if (this.entries.get(key) === entry) this.entries.delete(key); });
    return this.hold(entry);
  }

  private hold(entry: Entry): Entry {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = undefined;
    entry.users++;
    return entry;
  }

  private release(key: string, entry: Entry): void {
    entry.users--;
    if (entry.users > 0 || this.entries.get(key) !== entry) return;
    entry.idleTimer = setTimeout(() => this.drop(key), IDLE_CLOSE_MS);
    entry.idleTimer.unref?.();
  }

  private drop(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    clearTimeout(entry.idleTimer);
    entry.shell.then(shell => shell.close(), () => { /* it never opened */ });
  }
}

export const remoteShells = new RemoteShells();
