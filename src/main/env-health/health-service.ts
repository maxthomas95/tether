import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CLI_TOOL_REGISTRY, type CliToolId, type MaintainableCliTool } from '../../shared/cli-tools';
import type {
  CliStatusCapability,
  EnvironmentHealthCliCheck,
  EnvironmentHealthReport,
} from '../../shared/env-health';
import type { EnvironmentType } from '../../shared/types';
import { resolveCliExecutable } from '../cli/executable-resolver';
import { resolveCoderBinary } from '../coder/workspace-service';
import { getDb } from '../db/database';
import { getEnvironment } from '../db/environment-repo';
import { RemoteAuthError, isRemoteAuthFailed } from '../usage/remote-auth-state';
import { remoteProbeChannels } from '../usage/remote-probe-channels';
import type { RemoteHealthCliInfo, RemoteHealthReply } from '../usage/remote-protocol';

const CHECKED_CLIS: ReadonlyArray<Exclude<CliToolId, 'custom'>> = [
  'claude', 'codex', 'grok', 'antigravity', 'opencode', 'copilot',
];

const MAINTAINABLE_SET = new Set<string>(['claude', 'codex', 'grok', 'antigravity', 'opencode']);
const VERSION_TIMEOUT_MS = 4_000;
const VERSION_MAX_BYTES = 128 * 1024;
const ESC = String.fromCharCode(0x1b);
const ANSI_CSI_RE = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]`, 'g');

function stripFirstLine(raw: string): string | undefined {
  const clean = raw.replaceAll(ANSI_CSI_RE, '').trim();
  const first = clean.split(/\r?\n/).map(l => l.trim()).find(Boolean);
  return first ? first.slice(0, 120) : undefined;
}

function execVersion(file: string, args: readonly string[], verbatim = false): Promise<string | undefined> {
  return new Promise(resolve => {
    const child = execFile( // NOSONAR(typescript:S4036)
      file,
      [...args],
      {
        timeout: VERSION_TIMEOUT_MS,
        maxBuffer: VERSION_MAX_BYTES,
        windowsHide: true,
        windowsVerbatimArguments: verbatim,
        encoding: 'utf8',
      },
      (error, stdout) => {
        if (error) {
          resolve(undefined);
          return;
        }
        resolve(stripFirstLine(stdout));
      },
    );
    child.stdin?.end();
  });
}

function resolveSimpleLocalBinary(name: string): string | null {
  const pathEnv = process.env.PATH || '';
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of pathEnv.split(path.delimiter)) {
    const trimmed = dir.trim().replace(/^"|"$/g, '');
    if (!trimmed || !path.isAbsolute(trimmed)) continue;
    for (const ext of exts) {
      const candidate = path.join(trimmed, `${name}${ext}`);
      try {
        const st = fs.statSync(candidate);
        if (st.isFile()) return candidate;
      } catch { /* next candidate */ }
    }
  }
  return null;
}

function statusCapabilityFor(cli: CliToolId, envType: EnvironmentType, hooksEnabled: boolean): CliStatusCapability {
  if (cli === 'claude' || cli === 'codex' || cli === 'antigravity') return 'reported';
  if (cli === 'grok' && envType === 'local' && hooksEnabled) return 'hooks';
  return 'estimated';
}

function isLocalSqliteAvailable(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('node:sqlite');
    return true;
  } catch {
    return false;
  }
}

async function checkLocalCli(cli: Exclude<CliToolId, 'custom'>, hooksEnabled: boolean): Promise<EnvironmentHealthCliCheck> {
  const def = CLI_TOOL_REGISTRY[cli];
  const statusCapability = statusCapabilityFor(cli, 'local', hooksEnabled);
  if (MAINTAINABLE_SET.has(cli)) {
    const launch = resolveCliExecutable(cli as MaintainableCliTool, { args: ['--version'] });
    if (!launch) {
      return { id: cli, displayName: def.displayName, binary: def.binaryName, found: false, statusCapability };
    }
    const version = await execVersion(launch.file, launch.args, launch.kind === 'cmd');
    return {
      id: cli,
      displayName: def.displayName,
      binary: def.binaryName,
      found: true,
      path: launch.kind === 'direct' ? launch.file : def.binaryName,
      ...(version ? { version } : {}),
      statusCapability,
    };
  }
  const binaryPath = resolveSimpleLocalBinary(def.binaryName);
  if (!binaryPath) {
    return { id: cli, displayName: def.displayName, binary: def.binaryName, found: false, statusCapability };
  }
  const version = await execVersion(binaryPath, ['--version']);
  return {
    id: cli,
    displayName: def.displayName,
    binary: def.binaryName,
    found: true,
    path: binaryPath,
    ...(version ? { version } : {}),
    statusCapability,
  };
}

async function checkLocalEnvironment(id: string, name: string): Promise<EnvironmentHealthReport> {
  const start = Date.now();
  const hooksEnabled = getDb().config.cliHooksEnabled !== 'false';
  const nodePath = resolveSimpleLocalBinary('node');
  const gitPath = resolveSimpleLocalBinary('git');

  const [nodeVersion, gitVersion, clis] = await Promise.all([
    nodePath ? execVersion(nodePath, ['--version']) : Promise.resolve(undefined),
    gitPath ? execVersion(gitPath, ['--version']) : Promise.resolve(undefined),
    Promise.all(CHECKED_CLIS.map(cli => checkLocalCli(cli, hooksEnabled))),
  ]);

  const notes: string[] = [];
  if (hooksEnabled && !nodeVersion) {
    notes.push('Node.js was not found on PATH; CLI status hooks require Node.js.');
  }
  if (!gitVersion) {
    notes.push('Git was not found on PATH; worktrees and branch indicators require Git.');
  }

  let user = '';
  try { user = os.userInfo().username; } catch { /* ignore */ }

  return {
    environmentId: id,
    environmentName: name,
    environmentType: 'local',
    checkedAt: new Date().toISOString(),
    latencyMs: Date.now() - start,
    reachable: true,
    platform: process.platform,
    arch: process.arch,
    user,
    nodeVersion: nodeVersion ?? null,
    sqliteAvailable: isLocalSqliteAvailable(),
    gitVersion: gitVersion ?? null,
    hooksConfigured: hooksEnabled,
    clis,
    notes,
  };
}

function mapRemoteClis(rawClis: RemoteHealthCliInfo[], envType: EnvironmentType, hooksConfigured: boolean): EnvironmentHealthCliCheck[] {
  const byId = new Map(rawClis.map(item => [item.id, item]));
  return CHECKED_CLIS.map(cli => {
    const def = CLI_TOOL_REGISTRY[cli];
    const found = byId.get(cli);
    return {
      id: cli,
      displayName: def.displayName,
      binary: def.binaryName,
      found: found?.found === true,
      ...(found?.path ? { path: found.path } : {}),
      ...(found?.version ? { version: found.version } : {}),
      statusCapability: statusCapabilityFor(cli, envType, hooksConfigured),
    };
  });
}

function buildRemoteNotes(reply: RemoteHealthReply, envType: EnvironmentType, useSudo: boolean, hooksConfigured: boolean): string[] {
  const notes: string[] = [];
  if (!reply.sqliteAvailable) {
    notes.push('Remote Node.js lacks built-in node:sqlite (Node 22.5+); Antigravity child-agent listing requires Node 22.5+.');
  }
  if (!reply.gitVersion) {
    notes.push('Git was not found on the remote PATH.');
  }
  if (envType === 'ssh' && useSudo) {
    notes.push('Runs elevated via sudo -i; remote CLI hooks stay disabled by design.');
  } else if (envType === 'ssh' && !hooksConfigured) {
    notes.push('Remote CLI hooks are off; Claude, Codex, and Antigravity still report status directly via terminal OSC signals.');
  }
  return notes;
}

async function checkRemoteHost(
  id: string,
  name: string,
  envType: 'ssh' | 'coder',
  workspace: string,
  config: Record<string, unknown>,
): Promise<EnvironmentHealthReport> {
  const start = Date.now();
  const useSudo = envType === 'ssh' && config.useSudo === true;
  const globalHooks = getDb().config.cliHooksEnabled !== 'false';
  const hooksConfigured = envType === 'ssh' && globalHooks && config.remoteCliHooks === true && !useSudo;

  if (envType === 'ssh' && isRemoteAuthFailed(id)) {
    return {
      environmentId: id,
      environmentName: name,
      environmentType: envType,
      checkedAt: new Date().toISOString(),
      latencyMs: Date.now() - start,
      reachable: false,
      remoteAuthFailed: true,
      error: 'Previous authentication failed for this host. Edit the environment or open a session to retry.',
      hooksConfigured,
      clis: [],
      notes: ['No new login attempt was sent so failed credentials cannot lock the account.'],
    };
  }

  const lease = remoteProbeChannels.acquire({ environmentId: id, workspace, workingDir: '~' });
  try {
    const reply = await lease.call({ op: 'health' });
    return {
      environmentId: id,
      environmentName: name,
      environmentType: envType,
      ...(workspace ? { workspace } : {}),
      checkedAt: new Date().toISOString(),
      latencyMs: Date.now() - start,
      reachable: true,
      platform: reply.platform,
      arch: reply.arch,
      user: reply.user,
      nodeVersion: reply.nodeVersion,
      sqliteAvailable: reply.sqliteAvailable,
      gitVersion: reply.gitVersion,
      hooksConfigured,
      clis: mapRemoteClis(reply.clis, envType, hooksConfigured),
      notes: buildRemoteNotes(reply, envType, useSudo, hooksConfigured),
    };
  } catch (error) {
    const authFailed = error instanceof RemoteAuthError || isRemoteAuthFailed(id);
    const detail = authFailed
      ? 'Authentication was refused by the host.'
      : 'Could not reach the remote Node.js probe. Verify SSH/Coder connectivity and that Node.js is on the login-shell PATH.';
    return {
      environmentId: id,
      environmentName: name,
      environmentType: envType,
      ...(workspace ? { workspace } : {}),
      checkedAt: new Date().toISOString(),
      latencyMs: Date.now() - start,
      reachable: false,
      remoteAuthFailed: authFailed,
      error: detail,
      hooksConfigured,
      clis: [],
      notes: envType === 'coder'
        ? ['Workspace check uses --disable-autostart so stopped workspaces are never started automatically.']
        : [],
    };
  } finally {
    lease.release();
  }
}

async function checkCoderCliOnly(id: string, name: string): Promise<EnvironmentHealthReport> {
  const start = Date.now();
  const binary = resolveCoderBinary(id);
  const resolved = path.isAbsolute(binary) ? binary : resolveSimpleLocalBinary(binary);
  const coderVersion = resolved ? await execVersion(resolved, ['version']) : undefined;
  return {
    environmentId: id,
    environmentName: name,
    environmentType: 'coder',
    checkedAt: new Date().toISOString(),
    latencyMs: Date.now() - start,
    reachable: Boolean(resolved && coderVersion),
    ...(resolved && coderVersion ? {} : { error: `Could not run "${binary} version". Verify the Coder CLI path and sign-in.` }),
    coderVersion: coderVersion ?? null,
    clis: [],
    notes: ['Select a running workspace above to inspect Node.js, Git, and installed CLIs inside it without auto-starting stopped workspaces.'],
  };
}

/**
 * On-demand environment health check. Never runs in the background or starts
 * stopped Coder workspaces. Returns sanitized reachability, runtime, and CLI data.
 */
export async function checkEnvironmentHealth(
  environmentId: string,
  workspace?: string,
): Promise<EnvironmentHealthReport> {
  const env = getEnvironment(environmentId);
  if (!env) throw new Error('Environment not found');
  const envType = env.type as EnvironmentType;
  if (envType === 'local') return checkLocalEnvironment(env.id, env.name);

  let config: Record<string, unknown> = {};
  try { config = JSON.parse(env.config) as Record<string, unknown>; } catch { /* empty */ }

  if (envType === 'coder') {
    const cleanWorkspace = typeof workspace === 'string' ? workspace.trim() : '';
    if (!cleanWorkspace) return checkCoderCliOnly(env.id, env.name);
    return checkRemoteHost(env.id, env.name, 'coder', cleanWorkspace, config);
  }
  return checkRemoteHost(env.id, env.name, 'ssh', '', config);
}
