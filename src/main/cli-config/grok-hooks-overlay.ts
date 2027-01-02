import fs from 'node:fs';
import path from 'node:path';
import { getGrokHome } from '../grok/transcripts';
import { createLogger } from '../logger';
import { SENTINEL_TOKEN, createOverlayMutex, localConfigFileStore } from './overlay-common';

const log = createLogger('grok-overlay');

/**
 * Tether's own hook file for Grok Build: `<grok home>/hooks/tether.json`.
 *
 * Grok merges every `hooks/*.json`, so this is a whole file Tether owns rather
 * than entries merged into one of the user's. Lifetime matches the other
 * overlays: written on launch, deleted on shutdown, and an orphan left by a
 * crash is replaced at the next launch.
 *
 * Grok also reads Claude Code's settings.json, where Tether's Claude entries
 * live. The helper ignores those when Grok runs them: this file adds
 * `StopCancelled`, the only report of an interrupted turn.
 */
export interface GrokOverlayContext {
  /** Absolute path to `cli-tools/tether-cli-hook/index.js`. */
  helperPath: string;
  /** Preflighted local Node executable. */
  nodePath?: string;
  /** Override Grok's home directory (tests only). */
  grokHome?: string;
}

/**
 * `PreToolUse` is left out on purpose: Grok waits for it before every tool
 * call, and it says nothing a turn start has not already said.
 */
export const GROK_HOOK_EVENTS = [
  'SessionStart', 'UserPromptSubmit', 'PostToolUse', 'PostToolUseFailure', 'PermissionDenied',
  'Stop', 'StopFailure', 'StopCancelled', 'Notification',
] as const;

const withMutex = createOverlayMutex();

function hookFilePath(ctx: GrokOverlayContext): string {
  return path.join(ctx.grokHome ?? getGrokHome(), 'hooks', 'tether.json');
}

/** Only ever replace or delete a file that holds our own command. */
function isOurs(text: string | null): boolean {
  return text !== null && text.includes(SENTINEL_TOKEN);
}

/**
 * `args` makes Grok start the program itself. On Windows its hook shell can be
 * PowerShell or Git Bash, and a quoted Node path followed by arguments did not
 * run there (2.0.31).
 */
export function renderGrokHooks(helperPath: string, nodePath = 'node'): string {
  // `Stop` and `PostToolUse` default to 600 seconds and hold up the turn while
  // they run. The helper gives up after one second by itself.
  const entry = [{ hooks: [{ type: 'command', command: nodePath, args: [helperPath, '--grok'], timeout: 5 }] }];
  return JSON.stringify({ hooks: Object.fromEntries(GROK_HOOK_EVENTS.map(event => [event, entry])) }, null, 2) + '\n';
}

/** Returns false, writing nothing, when Grok isn't installed or the file isn't ours. */
export async function installGrokHooks(ctx: GrokOverlayContext): Promise<boolean> {
  return withMutex(() => {
    if (!fs.existsSync(ctx.grokHome ?? getGrokHome())) return false;
    const filePath = hookFilePath(ctx);
    const existing = localConfigFileStore.read(filePath);
    if (existing !== null && existing.trim() && !isOurs(existing)) {
      log.warn('hooks/tether.json is not managed by Tether; leaving it alone', { filePath });
      return false;
    }
    localConfigFileStore.writeAtomic(filePath, renderGrokHooks(ctx.helperPath, ctx.nodePath));
    log.info('Grok hooks installed', { filePath });
    return true;
  });
}

export async function uninstallGrokHooks(ctx: Pick<GrokOverlayContext, 'grokHome'> = {}): Promise<void> {
  return withMutex(() => {
    const filePath = hookFilePath({ helperPath: '', ...ctx });
    if (isOurs(localConfigFileStore.read(filePath))) fs.rmSync(filePath, { force: true });
  });
}
