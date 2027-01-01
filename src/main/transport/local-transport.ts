// node-pty is imported lazily (via pty-loader) to avoid crashing the main
// process at startup if the native binary has an ABI mismatch.
import type { SessionTransport, TransportStartOptions, TransportExitInfo } from './types';
import { ExitWaiter } from './exit-waiter';
import { createLogger } from '../logger';
import { buildCliArgsForTool } from '../../shared/cli-tools';
import { loadPty } from './pty-loader';
import { tokenizeCliArgEntries } from './cli-args';
import { withRootSandboxBypass } from './root-sandbox';
import { assertSafeCmdExeCommand, escapeCmdExeArgForNodePty } from '../../shared/shell-quote';
import { resolveWindowsLaunch } from './win-binary-resolver';

const log = createLogger('local-pty');

interface IPty {
  pid: number;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
  onData(callback: (data: string) => void): { dispose(): void };
  onExit(callback: (info: { exitCode: number; signal?: number }) => void): { dispose(): void };
}

export class LocalTransport implements SessionTransport {
  private ptyProcess: IPty | null = null;
  private readonly exitWaiter = new ExitWaiter();
  private dataCallbacks: Array<(data: string) => void> = [];
  private exitCallbacks: Array<(info: TransportExitInfo) => void> = [];
  private _connected = false;
  private cancelLaunch: (() => void) | null = null;

  get connected(): boolean {
    return this._connected;
  }

  async start(options: TransportStartOptions): Promise<void> {
    const pty = loadPty();
    const binary = options.command?.file || options.binaryName || 'claude';

    const resumeToolSessionId = options.resumeToolSessionId || options.resumeClaudeSessionId;
    const toolSessionId = options.toolSessionId || options.claudeSessionId;
    const cliArgs = buildCliArgsForTool(options.cliTool || 'claude', options.cliArgs || [], {
      resumeToolSessionId,
      toolSessionId,
    });

    // Tokenize each entry on whitespace so multi-token flags stored as one string
    // (e.g. "--permission-mode plan") become separate process args. The SSH transport
    // gets this for free via shell-join; we replicate it here for parity.
    const tokenizedArgs = options.command ? [...options.command.args] : tokenizeCliArgEntries(cliArgs);

    // Spawn native binaries directly so every value stays a distinct argv entry.
    // Windows uses cmd.exe only for batch shims or commands that PATH/PATHEXT
    // resolution cannot identify, where the shell boundary is unavoidable.
    const isWin32 = process.platform === 'win32';
    const plan = isWin32 ? resolveWindowsLaunch(binary, { pathEnv: options.env.PATH ?? options.env.Path ?? process.env.PATH }) : null;
    const spawnFile = plan?.kind === 'direct' ? plan.file : isWin32 ? 'cmd.exe' : binary;
    const spawnArgs = plan?.kind === 'shell'
      ? ['/d', '/c', plan.file, ...tokenizedArgs.map(escapeCmdExeArgForNodePty)]
      : [...(plan?.args ?? []), ...tokenizedArgs];
    if (plan?.kind === 'shell') {
      assertSafeCmdExeCommand(plan.file, 'CLI binary');
    }
    // When running as a local root user (POSIX only — `getuid` is undefined on
    // Windows, so this is a no-op there today), let Claude's --dangerously-skip-
    // permissions flag through by signalling a sandbox. Mirrors the SSH-as-root path.
    const env = withRootSandboxBypass(options.env, options, process.getuid?.() === 0);

    log.info('Spawning local PTY', {
      spawnFile,
      cwd: options.workingDir,
      binary,
      argCount: tokenizedArgs.length,
    });
    const proc: IPty = pty.spawn(spawnFile, spawnArgs, {
      // The bundled ConPTY closes sessions without node-pty's fork helper,
      // which cannot run when Electron's RunAsNode fuse is disabled.
      ...(isWin32 ? { useConptyDll: true } : {}),
      name: 'xterm-256color',
      cols: options.cols,
      rows: options.rows,
      cwd: options.workingDir,
      env: {
        ...process.env,
        ...env,
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
      } as Record<string, string>,
    });
    this.ptyProcess = proc;
    this.exitWaiter.track(proc);

    this._connected = true;

    // On Windows, spawn() returns before the process is created. A failure such
    // as a missing folder arrives as an exit with no pid, so wait for the first
    // output (ConPTY always sends some) before calling the launch a success.
    let launched = Boolean(proc.pid);
    let launchSucceeded: () => void = () => {};
    let launchFailed: (error: Error) => void = () => {};
    const launch = launched ? Promise.resolve() : new Promise<void>((resolve, reject) => {
      launchSucceeded = resolve;
      launchFailed = reject;
    });
    const markLaunched = () => {
      launched = true;
      this.cancelLaunch = null;
      launchSucceeded();
    };
    if (!launched) {
      this.cancelLaunch = () => launchFailed(new Error('Session launch cancelled'));
    }

    proc.onData((data: string) => {
      if (!launched) markLaunched();
      for (const cb of this.dataCallbacks) {
        cb(data);
      }
    });

    proc.onExit(({ exitCode, signal }) => {
      this._connected = false;
      this.ptyProcess = null;
      if (!launched && !proc.pid) {
        this.cancelLaunch = null;
        launchFailed(new Error(`Cannot create process, error code: ${exitCode}`));
        return;
      }
      if (!launched) markLaunched();
      const info: TransportExitInfo = { exitCode, signal: signal?.toString() };
      for (const cb of this.exitCallbacks) {
        cb(info);
      }
    });

    await launch;
  }

  write(data: string): void {
    this.ptyProcess?.write(data);
  }

  resize(cols: number, rows: number): void {
    try {
      this.ptyProcess?.resize(cols, rows);
    } catch {
      // PTY may have exited between check and resize
    }
  }

  /** Resolves once the native PTY process has exited, or false after timeoutMs. */
  waitForExit(timeoutMs: number): Promise<boolean> {
    return this.exitWaiter.wait(timeoutMs);
  }

  async stop(): Promise<void> {
    if (!this.ptyProcess) return;
    this.ptyProcess.kill();
  }

  kill(): void {
    if (!this.ptyProcess) return;
    this.ptyProcess.kill();
    this._connected = false;
    this.ptyProcess = null;
    this.cancelLaunch?.();
    this.cancelLaunch = null;
  }

  onData(callback: (data: string) => void): void {
    this.dataCallbacks.push(callback);
  }

  onExit(callback: (exitInfo: TransportExitInfo) => void): void {
    this.exitCallbacks.push(callback);
  }

  dispose(): void {
    this.kill();
    this.dataCallbacks = [];
    this.exitCallbacks = [];
  }
}
