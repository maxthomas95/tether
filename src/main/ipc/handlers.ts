import { BrowserWindow } from 'electron';
import type { HandlerContext } from './helpers';
import { registerSessionHandlers } from './session-handlers';
import { registerEnvHandlers } from './env-handlers';
import { registerCoderHandlers } from './coder-handlers';
import { registerProfileHandlers } from './profile-handlers';
import { registerConfigHandlers } from './config-handlers';
import { registerDialogHandlers } from './dialog-handlers';
import { registerGitHandlers } from './git-handlers';
import { registerVaultHandlers } from './vault-handlers';
import { registerSystemHandlers } from './system-handlers';
import { registerUsageHandlers } from './usage-handlers';
import { registerSshHandlers } from './ssh-handlers';
import { registerKeybindingsHandlers } from './keybindings-handlers';
import { registerNotificationsHandlers } from './notifications-handlers';
import { registerCodexHandlers } from './codex-handlers';
import { registerPipHandlers } from './pip-handlers';
import { registerGifPanelHandlers } from './gif-panel-handlers';
import { registerClipboardHandlers } from './clipboard-handlers';
import { registerRemoteFilesHandlers } from './remote-files-handlers';
import { registerProjectHandlers } from './project-handlers';
import { registerCliMaintenanceHandlers } from './cli-maintenance-handlers';
import { registerWorkspaceRecipesHandlers } from './workspace-recipes-handlers';
import { registerSubagentHandlers } from './subagent-handlers';
import { registerThemeHandlers } from './theme-handlers';
import { registerAlwaysOnHandlers } from './always-on-handlers';
import { registerWorkflowHandlers } from './workflow-handlers';

/**
 * Wire up every IPC handler against the renderer window. The actual handler
 * bodies live in domain modules — this file is a dispatcher.
 */
export function registerIpcHandlers(mainWindow: BrowserWindow, getDocsWindow: () => BrowserWindow | null): void {
  const ctx: HandlerContext = {
    mainWindow,
    send(channel: string, ...args: unknown[]) {
      if (!mainWindow.isDestroyed()) {
        mainWindow.webContents.send(channel, ...args);
      }
    },
  };

  registerSshHandlers(ctx);
  registerAlwaysOnHandlers(ctx, registerSessionHandlers(ctx));
  registerEnvHandlers(ctx);
  registerCoderHandlers(ctx);
  registerProfileHandlers(ctx);
  registerDialogHandlers(ctx);
  registerConfigHandlers(ctx);
  registerGitHandlers(ctx);
  registerVaultHandlers(ctx);
  registerSystemHandlers(ctx);
  registerUsageHandlers(ctx);
  registerKeybindingsHandlers(ctx);
  registerNotificationsHandlers(ctx);
  registerCodexHandlers(ctx);
  registerPipHandlers(ctx);
  registerGifPanelHandlers(ctx);
  registerClipboardHandlers(ctx);
  registerRemoteFilesHandlers(ctx);
  registerProjectHandlers(ctx);
  registerCliMaintenanceHandlers(ctx);
  registerWorkspaceRecipesHandlers(ctx);
  registerSubagentHandlers(ctx);
  registerWorkflowHandlers(ctx);
  registerThemeHandlers(ctx, getDocsWindow);
}
