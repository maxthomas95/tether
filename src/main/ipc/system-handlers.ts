import { createTrustedIpc } from './trusted-ipc';
import { execFile } from 'node:child_process';
import { app, dialog, shell } from 'electron';
import { IPC } from '../../shared/constants';
import { CLI_TOOL_REGISTRY } from '../../shared/cli-tools';
import { createLogger } from '../logger';
import type { HandlerContext } from './helpers';
import { repairDisplay } from '../display/display-repair';
import { refreshWindowsPath } from '../cli/windows-path';
import { parseUpdateChannel } from '../../shared/update-channel';

const log = createLogger('ipc:system');
const COMMAND_LOOKUP_TIMEOUT_MS = 3_000;

async function commandExists(command: string): Promise<boolean> {
  // Setup only probes registered CLI binaries. Never pass renderer input to a
  // command lookup: where.exe accepts options and sh is an execution boundary.
  const binary = Object.values(CLI_TOOL_REGISTRY)
    .find(tool => tool.binaryName !== '' && tool.binaryName === command.trim())?.binaryName;
  if (!binary) return false;
  await refreshWindowsPath();

  return new Promise((resolve) => {
    const executable = process.platform === 'win32' ? 'where.exe' : 'sh';
    const args = process.platform === 'win32'
      ? [binary]
      : ['-lc', 'command -v "$1" >/dev/null 2>&1', 'sh', binary];

    execFile(executable, args, { timeout: COMMAND_LOOKUP_TIMEOUT_MS }, (err) => {
      resolve(!err);
    });
  });
}

export function registerSystemHandlers(ctx: HandlerContext): void {
  const ipc = createTrustedIpc(ctx.mainWindow);
  const { mainWindow } = ctx;

  ipc.handle(IPC.UPDATE_CHECK, async () => {
    const { getDb } = await import('../db/database');
    const { checkForUpdates } = await import('../update/update-checker');
    const channel = parseUpdateChannel(getDb().config.updateChannel);
    return checkForUpdates(channel);
  });

  ipc.handle(IPC.UPDATE_OPEN_RELEASE_PAGE, async (_event, url: string) => {
    if (typeof url !== 'string' || url.length > 2048) return;
    let releaseUrl: URL;
    try {
      releaseUrl = new URL(url);
      if (releaseUrl.protocol !== 'https:' || releaseUrl.host !== 'github.com' ||
          releaseUrl.username || releaseUrl.password ||
          (releaseUrl.pathname !== '/maxthomas95/tether/releases' &&
           !releaseUrl.pathname.startsWith('/maxthomas95/tether/releases/'))) {
        log.warn('Refusing to open non-release URL');
        return;
      }
    } catch {
      log.warn('Refusing to open malformed release URL');
      return;
    }
    // Reviewed S5144: exact HTTPS GitHub host/releases route allowlist above;
    // opens the browser, without an app HTTP request or response-data access.
    await shell.openExternal(releaseUrl.href); // NOSONAR
  });

  ipc.handle(IPC.SHELL_OPEN_EXTERNAL, async (_event, url: string) => {
    if (typeof url !== 'string' || url.length > 2048) {
      log.warn('Refusing to open URL: invalid or too long', { length: typeof url === 'string' ? url.length : -1 });
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      log.warn('Refusing to open malformed URL');
      return;
    }
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
      log.warn('Refusing to open URL with disallowed protocol or credentials');
      return;
    }
    // HTTP(S) destinations, including local development servers, are deliberate
    // browser links. Open the parsed URL so validation and use agree.
    // Reviewed S5144: this browser capability permits any HTTP(S) host. Other
    // protocols/credentials are rejected above and covered by handler tests.
    await shell.openExternal(parsed.href); // NOSONAR
  });

  ipc.handle(IPC.SHELL_COMMAND_EXISTS, async (_event, command: string) => {
    if (typeof command !== 'string' || command.length > 512) return false;
    return commandExists(command);
  });

  // === Diagnostics export ===

  ipc.handle(IPC.DIAGNOSTICS_EXPORT, async () => {
    const { exportDiagnostics, defaultExportFilename } = await import('../diagnostics/diagnostics-service');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Export diagnostics',
      defaultPath: defaultExportFilename(),
      filters: [{ name: 'Zip', extensions: ['zip'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, error: 'cancelled' };
    return exportDiagnostics(result.filePath);
  });

  ipc.handle(IPC.DIAGNOSTICS_OPEN_USER_DATA_FOLDER, async () => {
    const target = app.getPath('userData');
    const err = await shell.openPath(target);
    if (err) {
      log.warn('Failed to open user data folder', { target, error: err });
      return { ok: false, error: err };
    }
    return { ok: true, path: target };
  });

  ipc.handle(IPC.DISPLAY_REPAIR, () => repairDisplay('menu'));

  ipc.handle(IPC.DIAGNOSTICS_OPEN_LOGS_FOLDER, async () => {
    const target = app.getPath('logs');
    const err = await shell.openPath(target);
    if (err) {
      log.warn('Failed to open logs folder', { target, error: err });
      return { ok: false, error: err };
    }
    return { ok: true, path: target };
  });
}
