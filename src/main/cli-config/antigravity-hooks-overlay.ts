import fs from 'node:fs';
import path from 'node:path';
import { getAntigravityHome, getGeminiHome } from '../antigravity/transcripts';
import { createLogger } from '../logger';
import { quoteShellArg } from '../../shared/shell-quote';
import { SENTINEL_TOKEN, createOverlayMutex, localConfigFileStore } from './overlay-common';

const log = createLogger('antigravity-overlay');
const withMutex = createOverlayMutex();

/**
 * Tether's entry in Antigravity's `~/.gemini/config/hooks.json`.
 *
 * The file maps a name of the author's choosing to that author's hooks, so
 * Tether owns one key, `tether`, and leaves the rest of the file alone. The
 * Antigravity apps can read the same file; the helper exits at once unless a
 * Tether pane started the CLI.
 */
export interface AntigravityOverlayContext {
  /** Absolute path to `cli-tools/tether-cli-hook/index.js`. */
  helperPath: string;
  /** Preflighted local Node executable. */
  nodePath?: string;
  /** Override `~/.gemini` (tests only). */
  geminiHome?: string;
}

const HOOK_NAME = 'tether';

/**
 * Antigravity waits for each hook, so only the two that carry status are used:
 * `PreInvocation` runs before every model call and `Stop` when a turn ends.
 * `SessionStart` adds nothing, because it fires with the first prompt and not
 * at all for a resumed conversation.
 */
export const ANTIGRAVITY_HOOK_EVENTS = ['PreInvocation', 'Stop'] as const;

function hookFilePath(geminiHome = getGeminiHome()): string {
  return path.join(geminiHome, 'config', 'hooks.json');
}

/** The parsed file, `{}` when it is missing or empty, or null when it isn't a JSON object. */
function readHooks(filePath: string): Record<string, unknown> | null {
  const text = localConfigFileStore.read(filePath);
  if (!text?.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function isOurs(entry: unknown): boolean {
  return entry !== undefined && JSON.stringify(entry).includes(SENTINEL_TOKEN);
}

function writeHooks(filePath: string, hooks: Record<string, unknown>): void {
  localConfigFileStore.writeAtomic(filePath, JSON.stringify(hooks, null, 2) + '\n');
}

/** Returns false, writing nothing, when Antigravity CLI hasn't been run here or the file can't be merged. */
export async function installAntigravityHooks(ctx: AntigravityOverlayContext): Promise<boolean> {
  return withMutex(() => {
    if (!fs.existsSync(getAntigravityHome(ctx.geminiHome))) return false;
    const filePath = hookFilePath(ctx.geminiHome);
    const hooks = readHooks(filePath);
    if (!hooks || (HOOK_NAME in hooks && !isOurs(hooks[HOOK_NAME]))) {
      log.warn('hooks.json is invalid or has its own "tether" hooks; leaving it alone', { filePath });
      return false;
    }
    // Run through cmd.exe on Windows and sh elsewhere; there is no argv form.
    const command = [ctx.nodePath ?? 'node', ctx.helperPath, '--antigravity'].map(part => quoteShellArg(part)).join(' ');
    const handler = { type: 'command', command, timeout: 5 };
    hooks[HOOK_NAME] = Object.fromEntries(ANTIGRAVITY_HOOK_EVENTS.map(event => [event, [handler]]));
    writeHooks(filePath, hooks);
    log.info('Antigravity hooks installed', { filePath });
    return true;
  });
}

export async function uninstallAntigravityHooks(ctx: Pick<AntigravityOverlayContext, 'geminiHome'> = {}): Promise<void> {
  return withMutex(() => {
    const filePath = hookFilePath(ctx.geminiHome);
    const hooks = readHooks(filePath);
    if (!hooks || !isOurs(hooks[HOOK_NAME])) return;
    delete hooks[HOOK_NAME];
    if (Object.keys(hooks).length === 0) fs.rmSync(filePath, { force: true });
    else writeHooks(filePath, hooks);
  });
}
