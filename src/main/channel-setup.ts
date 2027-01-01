import { app, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { APP_IDENTITY, IS_NEXT } from '../shared/app-channel';

/**
 * Give Tether Next its own profile folder. Imported first by the main entry:
 * the single-instance lock, logs and data.json all follow `userData`, so this
 * has to happen before anything reads that path.
 */
const hasExplicitProfile = app.commandLine.hasSwitch('user-data-dir');

if (IS_NEXT) {
  app.setName(APP_IDENTITY.appName);
  if (!hasExplicitProfile) {
    app.setPath('userData', path.join(app.getPath('appData'), APP_IDENTITY.appName));
  }
}

/**
 * Tether Next has no installer. Windows only shows notifications for an app
 * with a Start menu shortcut carrying its id, so the app keeps its own.
 */
export function ensureNextShortcut(iconPath: string): void {
  if (!IS_NEXT || !app.isPackaged || process.platform !== 'win32' || hasExplicitProfile) return;
  const programs = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  const link = path.join(programs, `${APP_IDENTITY.appName}.lnk`);
  shell.writeShortcutLink(link, fs.existsSync(link) ? 'replace' : 'create', {
    target: process.execPath,
    cwd: path.dirname(process.execPath),
    appUserModelId: APP_IDENTITY.appUserModelId,
    icon: iconPath,
    iconIndex: 0,
  });
}
