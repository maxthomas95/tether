import { app, BrowserWindow, dialog, shell } from 'electron';
import path from 'node:path';
import { createTrustedIpc } from './ipc/trusted-ipc';
import { hardenNavigation } from './window-security';
import { loadPty } from './transport/pty-loader';
import { installProcessGuards } from './process-guards';
import { registerIpcHandlers } from './ipc/handlers';
import { disposeAlwaysOn } from './ipc/always-on-handlers';
import { sessionManager } from './session/session-manager';
import { companionShellManager } from './session/companion-shell-manager';
import { quotaService } from './quota/quota-service';
import { usageService } from './usage/usage-service';
import { loadPrices } from './usage/model-pricing';
import { refreshPricesInBackground } from './usage/pricing-fetcher';
import { getDb, closeDb, saveDb } from './db/database';
import { ensureDefaultLocalEnvironment, ensureEnvironmentColors } from './db/environment-repo';
import { startHookService, stopHookService } from './cli-config/hook-service';
import { stopRemoteHookService, hasLiveRemoteAgents } from './cli-config/remote/remote-hook-service';
import { createNotificationService, readPrefsFromConfig } from './notifications/notification-service';
import { createOutboundWebhookService } from './notifications/outbound-webhook-service';
import { getLoaderTheme, DEFAULT_LOADER_THEME } from '../shared/loader-themes';
import { buildThemeQuery, getTheme } from '../shared/themes';
import { loadLocalThemes } from './themes/local-themes';
import { IPC } from '../shared/constants';
import { createLogger, closeLogger } from './logger';
import { countSessionsInFlight, shouldConfirmQuit } from './quit-guard';
import { pruneLaunchSnapshots } from './session/launch-snapshots';
import { parseUpdateChannel } from '../shared/update-channel';
import {
  REPAIR_DISPLAY_SWITCH,
  isRepairDisplayRequest,
  isRepairDisplayShortcut,
  registerRepairDisplayTask,
  repairDisplay,
} from './display/display-repair';

// Install global error handlers before anything else so that errors thrown
// during startup (vault resolution, SSH init, etc.) are captured and logged
// rather than silently crashing the process and killing every PTY session.
installProcessGuards();

const log = createLogger('app');

// Preserve the existing Windows notification and taskbar identity after migration.
if (process.platform === 'win32' && app.isPackaged) {
  app.setAppUserModelId('com.squirrel.tether.Tether');
}

let mainWindow: BrowserWindow | null = null;
let docsWindow: BrowserWindow | null = null;
let hookShutdownDone = false;
let quitConfirmed = false;
let quitConfirmationPromise: Promise<boolean> | null = null;
const outboundWebhookService = createOutboundWebhookService({
  getPrefs: () => readPrefsFromConfig(getDb().config),
});

/** Returns the docs BrowserWindow if open, for theme-change forwarding. */
export function getDocsWindow(): BrowserWindow | null {
  return docsWindow;
}

interface DocsOpenTarget {
  page?: string;
  anchor?: string;
}

function buildDocsQuery(themeName: string, target?: DocsOpenTarget): string {
  const parts = [buildThemeQuery(themeName)];
  if (target?.page) parts.push(`page=${encodeURIComponent(target.page)}`);
  if (target?.anchor) parts.push(`anchor=${encodeURIComponent(target.anchor)}`);
  return parts.join('&');
}

function hardenWindow(win: BrowserWindow, htmlFile: string, devServerUrl?: string): void {
  hardenNavigation(win.webContents, htmlFile, devServerUrl, url => shell.openExternal(url));
}

function needsQuitConfirmation(): boolean {
  return shouldConfirmQuit({
    configValue: getDb().config.confirmQuitWithActiveSessions,
    inFlight: countSessionsInFlight(sessionManager.listSessions()),
    alreadyConfirmed: quitConfirmed,
  });
}

async function confirmQuitIfNeeded(): Promise<boolean> {
  if (!needsQuitConfirmation()) return true;
  if (quitConfirmationPromise) return quitConfirmationPromise;

  // With no window there is nothing to ask on. Refusing here would leave a
  // windowless app that can never quit.
  const window = mainWindow;
  if (!window || window.isDestroyed()) return true;

  const inFlight = countSessionsInFlight(sessionManager.listSessions());
  const confirmation = dialog.showMessageBox(window, {
    type: 'warning',
    buttons: ['Quit', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Quit Tether?',
    message: inFlight === 1 ? '1 session is still working' : `${inFlight} sessions are still working`,
    detail: 'Quitting stops them. Conversations can be resumed on the next launch, but work in progress is interrupted.',
    checkboxLabel: "Don't ask again",
  }).then(({ response, checkboxChecked }) => {
    if (response !== 0) return false;

    quitConfirmed = true;
    if (checkboxChecked) {
      getDb().config.confirmQuitWithActiveSessions = 'false';
      saveDb();
    }
    return true;
  });
  quitConfirmationPromise = confirmation;
  try {
    return await confirmation;
  } finally {
    if (quitConfirmationPromise === confirmation) quitConfirmationPromise = null;
  }
}

function createDocsWindow(target?: DocsOpenTarget): void {
  if (docsWindow && !docsWindow.isDestroyed()) {
    docsWindow.focus();
    if (target?.page || target?.anchor) {
      docsWindow.webContents.send(IPC.DOCS_NAVIGATE, target);
    }
    return;
  }

  const db = getDb();
  const savedThemeName = db.config.theme || DEFAULT_LOADER_THEME;
  const loaderTheme = getLoaderTheme(savedThemeName);

  // Center the docs window on the same monitor as the main window so it
  // doesn't get dropped on an unrelated display in multi-monitor setups.
  const DOCS_W = 900;
  const DOCS_H = 700;
  const mainBounds = mainWindow?.getBounds();
  const position = mainBounds
    ? {
        x: Math.round(mainBounds.x + (mainBounds.width - DOCS_W) / 2),
        y: Math.round(mainBounds.y + (mainBounds.height - DOCS_H) / 2),
      }
    : {};

  docsWindow = new BrowserWindow({
    width: DOCS_W,
    height: DOCS_H,
    ...position,
    parent: mainWindow ?? undefined,
    minWidth: 500,
    minHeight: 400,
    title: 'Tether Documentation',
    icon: path.join(__dirname, '../../assets/icon.ico'),
    backgroundColor: loaderTheme.bg,
    show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      ...getTheme(savedThemeName).titlebar,
      height: 36,
    },
    webPreferences: {
      preload: path.join(__dirname, 'docs-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  hardenWindow(docsWindow, path.join(__dirname, `../renderer/${DOCS_WINDOW_VITE_NAME}/docs-window.html`), DOCS_WINDOW_VITE_DEV_SERVER_URL ? new URL('docs-window.html', DOCS_WINDOW_VITE_DEV_SERVER_URL + '/').href : undefined);

  docsWindow.once('ready-to-show', () => {
    docsWindow?.show();
  });

  const docsQuery = buildDocsQuery(savedThemeName, target);
  if (DOCS_WINDOW_VITE_DEV_SERVER_URL) {
    const sep = DOCS_WINDOW_VITE_DEV_SERVER_URL.includes('?') ? '&' : '?';
    docsWindow.loadURL(`${DOCS_WINDOW_VITE_DEV_SERVER_URL}/docs-window.html${sep}${docsQuery}`);
  } else {
    docsWindow.loadFile(
      path.join(__dirname, `../renderer/${DOCS_WINDOW_VITE_NAME}/docs-window.html`),
      { search: docsQuery },
    );
  }

  docsWindow.on('closed', () => {
    docsWindow = null;
  });
}

const createWindow = () => {
  loadLocalThemes();
  // Initialize persistence
  const db = getDb();
  const prunedLaunchSnapshots = pruneLaunchSnapshots();
  if (prunedLaunchSnapshots > 0) {
    log.info('Pruned unreferenced launch snapshots', { count: prunedLaunchSnapshots });
  }
  ensureDefaultLocalEnvironment();
  ensureEnvironmentColors();

  // Read the saved theme synchronously so we can paint the window chrome
  // and the inline boot loader in the right palette before the renderer
  // mounts. Falls back to the default theme on first launch.
  const savedThemeName = db.config.theme || DEFAULT_LOADER_THEME;
  const loaderTheme = getLoaderTheme(savedThemeName);

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 600,
    minHeight: 400,
    title: 'Tether',
    icon: path.join(__dirname, '../../assets/icon.ico'),
    backgroundColor: loaderTheme.bg,
    show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      ...getTheme(savedThemeName).titlebar,
      height: 36,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      // Note: preload.cjs is built from src/preload/preload.ts
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  hardenWindow(mainWindow, path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`), MAIN_WINDOW_VITE_DEV_SERVER_URL);

  let revealed = false;
  let revealFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  const clearRevealFallbackTimer = () => {
    if (revealFallbackTimer) clearTimeout(revealFallbackTimer);
    revealFallbackTimer = null;
  };
  const revealMainWindow = (reason: 'ready-to-show' | 'fallback') => {
    if (revealed || !mainWindow || mainWindow.isDestroyed()) return;
    revealed = true;
    clearRevealFallbackTimer();
    log.info('Showing main window', { reason });
    mainWindow.show();

    // Background update check — non-blocking, 15s after window shows.
    // TODO: Replace with electron-updater auto-update when code signing is implemented.
    setTimeout(async () => {
      try {
        const db = getDb();
        if (db.config.updateCheckEnabled === 'false') return;

        const { checkForUpdates } = await import('./update/update-checker');
        const channel = parseUpdateChannel(db.config.updateChannel);
        const result = await checkForUpdates(channel);
        if (!result.updateAvailable) return;

        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC.UPDATE_AVAILABLE, result);
        }
      } catch {
        // Silent fail — don't annoy user on network/parse errors
      }
    }, 15_000);

    // Start usage tracking
    setTimeout(() => usageService.start(), 3_000);

    // Start quota polling after a short delay to avoid blocking startup
    setTimeout(() => {
      const db = getDb();
      if (db.config.quotaEnabled === 'false') {
        quotaService.setEnabled(false);
      } else {
        quotaService.start();
      }
    }, 5_000);
  };

  // Block browser-style refresh shortcuts (Ctrl+R, Ctrl+Shift+R, F5).
  // Tether isn't a website — an accidental refresh disconnects the renderer
  // from live PTY sessions. Ctrl+Shift+F5 repairs the display instead: it is
  // handled here, ahead of the renderer, because it is needed exactly when
  // the window has stopped repainting.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (isRepairDisplayShortcut(input)) repairDisplay('shortcut');
    const ctrl = input.control || input.meta;
    if (ctrl && input.key.toLowerCase() === 'r') {
      event.preventDefault();
    }
    if (input.key === 'F5') {
      event.preventDefault();
    }
  });

  // Wait until the renderer has painted its first frame (which includes
  // the inline boot loader in index.html) before showing the window.
  // This avoids a blank/white flash on launch.
  mainWindow.once('ready-to-show', () => {
    clearRevealFallbackTimer();
    revealMainWindow('ready-to-show');
  });

  // Renderer deaths and hangs go to the log, so a frozen or blank window can
  // be diagnosed from Tether's own log.
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    log.error('Main window renderer process gone', { reason: details.reason, exitCode: details.exitCode });
  });
  mainWindow.on('unresponsive', () => log.warn('Main window renderer stopped responding'));
  mainWindow.on('responsive', () => log.info('Main window renderer is responding again'));

  registerIpcHandlers(mainWindow, getDocsWindow);

  // Wire desktop notifications. Lives next to the IPC layer because the
  // click handler needs to push back to the renderer via webContents.send.
  // Re-reads prefs from the JSON config on every fire so changes from the
  // Settings dialog take effect without a restart.
  const notifier = createNotificationService({
    getWindow: () => mainWindow,
    getPrefs: () => readPrefsFromConfig(getDb().config),
    onSessionSelect: (sessionId: string) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC.NOTIFICATION_SESSION_SELECT, sessionId);
      }
    },
  });
  sessionManager.setNotifier(notifier);
  outboundWebhookService.start();

  createTrustedIpc(mainWindow).handle(IPC.DOCS_OPEN, (_e, target?: DocsOpenTarget) => createDocsWindow(target));

  // Include the validated palette so local themes paint before React mounts.
  const themeQuery = buildThemeQuery(savedThemeName);
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    const sep = MAIN_WINDOW_VITE_DEV_SERVER_URL.includes('?') ? '&' : '?';
    mainWindow.loadURL(`${MAIN_WINDOW_VITE_DEV_SERVER_URL}${sep}${themeQuery}`);
  } else {
    mainWindow.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
      { search: themeQuery },
    );
  }

  revealFallbackTimer = setTimeout(() => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isVisible()) return;
    log.warn('ready-to-show did not fire; showing window anyway');
    revealMainWindow('fallback');
  }, 4_000);

  mainWindow.on('close', (event) => {
    if (!needsQuitConfirmation()) return;
    event.preventDefault();
    void confirmQuitIfNeeded().then(confirmed => {
      if (confirmed && mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
    });
  });

  mainWindow.on('closed', () => {
    clearRevealFallbackTimer();
    mainWindow = null;
  });
};

// In dev mode, use a separate single-instance lock so the dev server
// can run alongside a packaged exe without being blocked.
if (!app.isPackaged) {
  app.setName(app.getName() + '-dev');
}

// Setup supplies a disposable --user-data-dir. Never forward this launch to
// an existing window, start services, write hooks or restore a workspace.
if (app.isPackaged && process.platform === 'win32' && process.argv.includes('--tether-setup-check')) {
  void app.whenReady().then(() => {
    loadPty();
    app.exit(42); // Distinguish a successful probe from an ordinary early exit.
  }).catch(() => app.exit(1));
} else if (!app.requestSingleInstanceLock({ repairDisplay: process.argv.includes(REPAIR_DISPLAY_SWITCH) })) {
  app.quit();
} else {
  // Child process deaths (GPU, utility, ...) go to the log, including the GPU
  // process a display repair ends on purpose.
  app.on('child-process-gone', (_event, details) => {
    log.warn('Child process gone', {
      type: details.type, reason: details.reason, exitCode: details.exitCode, name: details.name,
    });
  });

  app.on('second-instance', (_event, argv, _workingDirectory, additionalData) => {
    if (isRepairDisplayRequest(argv, additionalData)) repairDisplay('jump-list');
    if (mainWindow) {
      if (!mainWindow.isVisible()) mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.on('ready', () => {
    log.info('App ready, creating window');
    // Pick up the latest cached pricing JSON (or fall back to bundled)
    // before the renderer can request any cost calculations.
    loadPrices(app.getPath('userData'));
    // Background refresh — never awaited, never blocks startup. Failures
    // are logged inside the fetcher and leave the cache untouched.
    const refreshPrices = () => {
      void refreshPricesInBackground().then((updated) => {
        if (updated) usageService.repriceApproximate();
        else usageService.notifyPricingStatus();
      });
    };
    refreshPrices();
    // Tether can stay open for weeks. The fetcher itself limits this to once a day.
    setInterval(refreshPrices, 6 * 60 * 60 * 1_000).unref();
    // Boot CLI hook bridge + install settings overlays. Never awaited —
    // session creation degrades to byte-level if this hasn't completed
    // yet (envForSession returns {} until the bridge is up).
    startHookService().catch((err) => {
      log.warn('startHookService threw', { error: err instanceof Error ? err.message : String(err) });
    });
    // Dev runs start Electron itself, which this task could not relaunch.
    if (process.platform === 'win32' && app.isPackaged) registerRepairDisplayTask(app, process.execPath);
    createWindow();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });

  app.on('before-quit', (event) => {
    // Only ask while the window still exists. Once it has closed, a session
    // that flips to running between `closed` and here must not block the quit.
    if (mainWindow && !mainWindow.isDestroyed() && needsQuitConfirmation()) {
      event.preventDefault();
      void confirmQuitIfNeeded().then(confirmed => {
        if (confirmed) app.quit();
      });
      return;
    }
    log.info('App shutting down');
    // Hook teardown is async (uninstall settings.json mutation) but
    // before-quit is synchronous. Best-effort: preventDefault long enough
    // for the uninstall + bridge dispose, then re-quit. Capped so a hung
    // file write doesn't trap the user in the app. Remote hook agents need
    // SFTP round-trips to scrub overlays on their hosts, so they get a
    // longer — still bounded — window; anything they miss is scrubbed at
    // the next connect to that host.
    //
    // Sessions are torn down in the same window: PTYs are killed and their
    // exits awaited (bounded) so native ConPTY teardown does not race the
    // process exit, and no PTY output arrives while the app is going away.
    if (!hookShutdownDone) {
      event.preventDefault();
      disposeAlwaysOn();
      const capMs = hasLiveRemoteAgents() ? 5000 : 2000;
      const timer = setTimeout(() => {
        log.warn(`Shutdown exceeded ${capMs}ms — proceeding with quit anyway`);
        hookShutdownDone = true;
        app.quit();
      }, capMs);
      void Promise.allSettled([stopHookService(), stopRemoteHookService(), sessionManager.shutdown(1500)]).then(() => {
        clearTimeout(timer);
        hookShutdownDone = true;
        app.quit();
      });
      return;
    }
    outboundWebhookService.dispose();
    usageService.dispose();
    quotaService.dispose();
    companionShellManager.dispose();
    sessionManager.dispose();
    closeDb();
    closeLogger();
  });
}
