import type { CliToolId } from '../../shared/cli-tools';
import type { RemoteKeepRunning } from './posix-shell';

export interface TransportStartOptions {
  /** Main-owned maintenance argv. Bypasses conversation flags and tokenization. */
  command?: { file: string; args: string[] };
  /** Close the remote login shell with the command's exit code after maintenance. */
  exitAfterCommand?: boolean;
  workingDir: string;
  env: Record<string, string>;
  cols: number;
  rows: number;
  cliArgs?: string[];
  /** CLI tool being launched. Defaults to 'claude' when omitted. */
  cliTool?: CliToolId;
  /** CLI binary to run. Defaults to 'claude' when omitted. */
  binaryName?: string;
  /** Tool-native session id to pin when the selected CLI supports it. */
  toolSessionId?: string;
  /** Tool-native session id to resume when the selected CLI supports it. */
  resumeToolSessionId?: string;
  /**
   * Pin a Claude session UUID via `--session-id`. Used on first launch so we
   * can resume the same conversation later.
   */
  claudeSessionId?: string;
  /**
   * Resume an existing Claude conversation via `--resume <id>`. When set,
   * `--session-id` is omitted (the two flags are mutually exclusive).
   */
  resumeClaudeSessionId?: string;
  /** Remote only: show a session that keeps running on that machine, or start one. */
  keepRunning?: RemoteKeepRunning;
  /**
   * Coder-only: if set, the transport runs `git clone <cloneUrl> <subDir>`
   * inside the workspace before cd'ing into the subdir and launching the selected CLI.
   */
  cloneUrl?: string;
}

export interface TransportExitInfo {
  exitCode: number;
  signal?: string;
}

export interface SessionTransport {
  start(options: TransportStartOptions): Promise<void>;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  stop(): Promise<void>;
  kill(): void;
  onData(callback: (data: string) => void): void;
  onExit(callback: (exitInfo: TransportExitInfo) => void): void;
  readonly connected: boolean;
  dispose(): void;
  /**
   * Resolves true once the underlying process has exited (immediately if it
   * never started), or false after timeoutMs. Used at app quit so native PTY
   * teardown finishes before the process exits. Transports without a local
   * process may omit it.
   */
  waitForExit?(timeoutMs: number): Promise<boolean>;
}
