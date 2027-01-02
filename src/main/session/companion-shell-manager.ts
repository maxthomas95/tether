import path from 'node:path';
import type { SessionTransport, TransportExitInfo } from '../transport/types';
import { LocalTransport } from '../transport/local-transport';
import { SSHTransport } from '../transport/ssh-transport';
import { CoderTransport } from '../transport/coder-transport';
import { resolveWindowsLaunch } from '../transport/win-binary-resolver';
import { resolveSshConfig } from '../ssh/resolve-ssh-config';
import { refreshWindowsPath } from '../cli/windows-path';
import { getEnvironment } from '../db/environment-repo';
import { sessionManager } from './session-manager';
import { createLogger } from '../logger';

const log = createLogger('companion-shell');

const LOGIN_CAPABLE_SHELLS = new Set(['bash', 'zsh', 'fish', 'ksh', 'mksh']);

export interface CompanionShellCallbacks {
  onData(parentSessionId: string, data: string): void;
  onExit(parentSessionId: string, exitInfo: TransportExitInfo): void;
}

export interface CompanionShellParent {
  id: string;
  workingDir: string;
  environmentId: string | null;
  maintenanceEnv: Record<string, string>;
}

export interface CompanionShellOpenResult {
  ok: true;
  alreadyRunning: boolean;
  shellLabel: string;
}

export interface CompanionShellDeps {
  getParent?: (sessionId: string) => CompanionShellParent | undefined;
  createTransport?: (environmentId: string | null) => Promise<{
    transport: SessionTransport;
    isRemote: boolean;
  }>;
  platform?: NodeJS.Platform;
  resolveWinLaunch?: typeof resolveWindowsLaunch;
}

interface CompanionShellEntry {
  parentSessionId: string;
  transport: SessionTransport;
  shellLabel: string;
  callbacks: CompanionShellCallbacks;
}

export function resolveLocalShellCommand(
  env: Record<string, string>,
  platform: NodeJS.Platform = process.platform,
  resolveWin: typeof resolveWindowsLaunch = resolveWindowsLaunch,
): { file: string; args: string[]; label: string } {
  if (platform === 'win32') {
    const pathEnv = env.PATH ?? env.Path ?? process.env.PATH;
    if (resolveWin('pwsh', { pathEnv }).kind === 'direct') {
      return { file: 'pwsh', args: ['-NoLogo'], label: 'PowerShell 7' };
    }
    if (resolveWin('powershell', { pathEnv }).kind === 'direct') {
      return { file: 'powershell', args: ['-NoLogo'], label: 'PowerShell' };
    }
    return { file: 'cmd.exe', args: [], label: 'Command Prompt' };
  }
  const rawShell = (env.SHELL || process.env.SHELL || '/bin/sh').trim() || '/bin/sh';
  const base = path.posix.basename(rawShell);
  const args = LOGIN_CAPABLE_SHELLS.has(base) ? ['-l'] : [];
  return { file: rawShell, args, label: base };
}

async function defaultCreateTransport(environmentId: string | null): Promise<{
  transport: SessionTransport;
  isRemote: boolean;
}> {
  const env = environmentId ? getEnvironment(environmentId) : undefined;
  if (env?.type !== 'ssh') await refreshWindowsPath();
  if (!env || env.type === 'local') {
    return { transport: new LocalTransport(), isRemote: false };
  }
  if (env.type === 'ssh') {
    const raw = JSON.parse(env.config) as Record<string, unknown>;
    return { transport: new SSHTransport(await resolveSshConfig(raw)), isRemote: true };
  }
  if (env.type === 'coder') {
    const raw = JSON.parse(env.config) as Record<string, unknown>;
    return {
      transport: new CoderTransport({
        binaryPath: typeof raw.binaryPath === 'string' ? raw.binaryPath : undefined,
      }),
      isRemote: true,
    };
  }
  return { transport: new LocalTransport(), isRemote: false };
}

/**
 * Manages at most one companion utility shell per live Tether session.
 * Reuses the parent session's resolved env (`maintenanceEnv`), working
 * directory, and transport (Local / SSH / Coder) without exposing secrets
 * to the renderer or adding sidebar rows.
 */
export class CompanionShellManager {
  private readonly shells = new Map<string, CompanionShellEntry>();
  private readonly opening = new Map<string, Promise<CompanionShellOpenResult>>();
  private disposed = false;

  constructor(private readonly deps: CompanionShellDeps = {}) {}

  private getParent(sessionId: string): CompanionShellParent | undefined {
    if (this.deps.getParent) return this.deps.getParent(sessionId);
    const session = sessionManager.getSession(sessionId);
    if (!session) return undefined;
    return {
      id: session.id,
      workingDir: session.workingDir,
      environmentId: session.environmentId,
      maintenanceEnv: session.maintenanceEnv,
    };
  }

  isOpen(parentSessionId: string): boolean {
    return Boolean(this.shells.get(parentSessionId)?.transport.connected);
  }

  async open(
    parentSessionId: string,
    cols: number,
    rows: number,
    callbacks: CompanionShellCallbacks,
  ): Promise<CompanionShellOpenResult> {
    if (this.disposed) throw new Error('Companion shell manager is disposed');

    const existing = this.shells.get(parentSessionId);
    if (existing?.transport.connected) {
      existing.callbacks = callbacks;
      existing.transport.resize(Math.max(20, cols), Math.max(5, rows));
      return { ok: true, alreadyRunning: true, shellLabel: existing.shellLabel };
    }

    const inFlight = this.opening.get(parentSessionId);
    if (inFlight) return inFlight;

    const promise = this.startShell(parentSessionId, cols, rows, callbacks)
      .finally(() => {
        if (this.opening.get(parentSessionId) === promise) {
          this.opening.delete(parentSessionId);
        }
      });
    this.opening.set(parentSessionId, promise);
    return promise;
  }

  private async startShell(
    parentSessionId: string,
    cols: number,
    rows: number,
    callbacks: CompanionShellCallbacks,
  ): Promise<CompanionShellOpenResult> {
    const parent = this.getParent(parentSessionId);
    if (!parent) throw new Error('Parent session not found');

    const createTransport = this.deps.createTransport ?? defaultCreateTransport;
    const { transport, isRemote } = await createTransport(parent.environmentId);

    if (this.disposed) {
      transport.dispose();
      throw new Error('Companion shell manager is disposed');
    }

    const env = { ...parent.maintenanceEnv };
    const localCmd = isRemote
      ? null
      : resolveLocalShellCommand(env, this.deps.platform, this.deps.resolveWinLaunch);
    const command = isRemote
      ? { file: 'sh', args: ['-c', 'exec "${SHELL:-/bin/sh}" -l'] }
      : { file: localCmd!.file, args: localCmd!.args };
    const shellLabel = isRemote ? 'Remote shell' : localCmd!.label;

    const entry: CompanionShellEntry = {
      parentSessionId,
      transport,
      shellLabel,
      callbacks,
    };
    this.shells.set(parentSessionId, entry);

    let remoteSetup = isRemote;
    transport.onData((data) => {
      if (this.shells.get(parentSessionId) !== entry) return;
      if (remoteSetup) return;
      entry.callbacks.onData(parentSessionId, data);
    });
    transport.onExit((exitInfo) => {
      if (this.shells.get(parentSessionId) !== entry) return;
      this.shells.delete(parentSessionId);
      entry.callbacks.onExit(parentSessionId, exitInfo);
    });

    try {
      await transport.start({
        command,
        exitAfterCommand: isRemote,
        workingDir: parent.workingDir,
        env,
        cols: Math.max(20, cols),
        rows: Math.max(5, rows),
      });
      remoteSetup = false;
      log.info('Companion shell started', { parentSessionId, shellLabel, isRemote });
      return { ok: true, alreadyRunning: false, shellLabel };
    } catch (err) {
      if (this.shells.get(parentSessionId) === entry) {
        this.shells.delete(parentSessionId);
      }
      transport.dispose();
      throw err;
    }
  }

  write(parentSessionId: string, data: string): void {
    this.shells.get(parentSessionId)?.transport.write(data);
  }

  resize(parentSessionId: string, cols: number, rows: number): void {
    const entry = this.shells.get(parentSessionId);
    if (!entry) return;
    entry.transport.resize(Math.max(20, cols), Math.max(5, rows));
  }

  kill(parentSessionId: string): void {
    const entry = this.shells.get(parentSessionId);
    if (!entry) return;
    this.shells.delete(parentSessionId);
    try {
      entry.transport.kill();
    } catch {
      // Ignore already-closed transport
    }
    entry.transport.dispose();
  }

  dispose(): void {
    this.disposed = true;
    for (const parentSessionId of [...this.shells.keys()]) {
      this.kill(parentSessionId);
    }
    this.opening.clear();
  }
}

export const companionShellManager = new CompanionShellManager();
