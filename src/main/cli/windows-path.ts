import { execFile } from 'node:child_process';
import path from 'node:path';
import { createLogger } from '../logger';
import { resolveWindowsSystemExecutable } from './executable-resolver';

const log = createLogger('windows-path');
const READ_TIMEOUT_MS = 3_000;

// reg.exe prints in the console's code page, which loses characters such as
// the Japanese in a user folder name. UTF-8 (65001) keeps them. The command is
// a constant; nothing from the app or the user is added to it.
const READ_ENVIRONMENT = '"chcp 65001>nul'
  + ' & reg query "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment"'
  + ' & reg query "HKCU\\Environment""';

/** Replace %NAME% references. Unknown names stay as written. */
function expand(value: string, lookup: (name: string) => string | undefined, depth = 0): string {
  return value.replace(/%([^%;]+)%/g, (reference: string, name: string) => {
    const found = depth < 5 ? lookup(name) : undefined;
    return found === undefined ? reference : expand(found, lookup, depth + 1);
  });
}

/** PATH folders in `reg query` output, in the order Windows joins them: system, then user. */
export function parseRegistryPath(output: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const variables = new Map<string, string>();
  const paths: string[] = [];
  for (const line of output.split(/\r?\n/)) {
    const match = /^ {4}(\S.*?) {4}REG_(?:EXPAND_)?SZ {4}(.*)$/.exec(line);
    if (!match) continue;
    const name = match[1].toLowerCase();
    if (name === 'path') paths.push(match[2]);
    else variables.set(name, match[2]);
  }
  // An installer can add its own variable and use it in PATH (pnpm and nvm do),
  // so names this process has never seen are looked up in the same output.
  const lookup = (name: string) => env[name] ?? variables.get(name.toLowerCase());
  return paths.flatMap(value => expand(value, lookup).split(';'));
}

/** One spelling per folder: normalize() also folds repeated separators, so every key ends in exactly one. */
function folderKey(entry: string): string {
  return path.win32.normalize(`${entry.trim().replace(/^"(.*)"$/, '$1')}\\`).toLowerCase();
}

/** Registered folders missing from `current`. Relative and unexpanded entries are skipped. */
export function missingPathEntries(current: string, registered: readonly string[]): string[] {
  const known = new Set(current.split(';').filter(entry => entry.trim()).map(folderKey));
  const missing: string[] = [];
  for (const entry of registered.map(value => value.trim())) {
    if (!/^"?(?:[a-z]:[\\/]|\\\\[^\\?.])/i.test(entry)) continue;
    const key = folderKey(entry);
    if (known.has(key)) continue;
    known.add(key);
    missing.push(entry);
  }
  return missing;
}

function readRegistryEnvironment(): Promise<string> {
  const cmd = resolveWindowsSystemExecutable('cmd.exe');
  if (!cmd) return Promise.resolve('');
  return new Promise(resolve => {
    execFile(cmd, ['/d', '/s', '/c', READ_ENVIRONMENT], {
      timeout: READ_TIMEOUT_MS, maxBuffer: 1024 * 1024, windowsHide: true, windowsVerbatimArguments: true,
    }, (error, stdout) => {
      if (error) log.warn('Could not read all of PATH from the registry', { code: error.code ?? null });
      resolve(stdout ?? '');
    });
  });
}

async function refresh(): Promise<void> {
  try {
    const current = process.env.PATH ?? '';
    const missing = missingPathEntries(current, parseRegistryPath(await readRegistryEnvironment()));
    if (missing.length === 0) return;
    const separator = current === '' || current.endsWith(';') ? '' : ';';
    process.env.PATH = `${current}${separator}${missing.join(';')}`;
    log.info('Added new folders to PATH', { count: missing.length });
  } catch (err) {
    log.warn('PATH refresh failed', { error: err instanceof Error ? err.message : String(err) });
  }
}

let pending: Promise<void> | null = null;

/**
 * Add folders that joined the Windows PATH after this process got its copy.
 *
 * A Windows process copies PATH from whatever started it, so Tether launched
 * by Setup from a long-open browser misses a CLI installed since then. Folders
 * are only ever added, at the end, so nothing that already resolves changes.
 * Never rejects. Does nothing on macOS and Linux, where PATH comes from shell
 * startup files and there is no system copy to read.
 */
export function refreshWindowsPath(): Promise<void> {
  if (process.platform !== 'win32') return Promise.resolve();
  pending ??= refresh().finally(() => { pending = null; });
  return pending;
}
