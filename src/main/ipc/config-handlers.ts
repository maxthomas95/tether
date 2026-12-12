import { createTrustedIpc } from './trusted-ipc';
import { IPC } from '../../shared/constants';
import type { HandlerContext } from './helpers';
import { cancelPipComments } from '../pip/comment-service';
import { PIP_SETTINGS_KEY } from '../../shared/pip';
import { decryptSecretFromStorage, encryptSecretForStorage } from '../db/secret-storage';
import { getTheme } from '../../shared/themes';
import { getLocalThemeCatalog } from '../themes/local-themes';

export { SECRET_CONFIG_KEYS, isSecretConfigValue } from '../db/secret-storage';
import { isSecretConfigValue } from '../db/secret-storage';

const VAULT_CONFIG_KEY = /^vault(?:Enabled|Addr|Role|Mount|Namespace|Token|Identity)/;
type ConfigEntry = readonly [key: string, value: string];

export function encryptConfigValue(key: string, value: string): string {
  return isSecretConfigValue(key, value)
    ? encryptSecretForStorage(value, `setting ${key}`)
    : value;
}

export function decryptConfigValue(key: string, value: string): string {
  return isSecretConfigValue(key, value)
    ? decryptSecretFromStorage(value, `setting ${key}`)
    : value;
}

function validateConfigEntry(key: unknown, value: unknown): ConfigEntry {
  if (typeof key !== 'string' || key.length === 0 || typeof value !== 'string') {
    throw new Error('Config keys must be non-empty strings and values must be strings');
  }
  if (VAULT_CONFIG_KEY.test(key)) throw new Error('Use Vault settings to change Vault configuration');
  return [key, value];
}

function validateConfigEntries(values: unknown): ConfigEntry[] {
  if (typeof values !== 'object' || values === null || Array.isArray(values)) {
    throw new Error('Config batch must be a record of string values');
  }
  return Object.entries(values).map(([key, value]) => validateConfigEntry(key, value));
}

async function runConfigSideEffects(entries: ConfigEntry[]): Promise<void> {
  if (entries.some(([key]) => key === PIP_SETTINGS_KEY)) cancelPipComments();

  const themeEntry = entries.find(([key]) => key === 'theme');
  if (!themeEntry) return;

  // Forward theme changes to the docs window so it stays in sync.
  const { getDocsWindow } = await import('../index');
  const dw = getDocsWindow();
  if (dw && !dw.isDestroyed()) {
    const theme = getTheme(themeEntry[1]);
    dw.setTitleBarOverlay({ ...theme.titlebar, height: 36 });
    dw.webContents.send(IPC.DOCS_THEME_CHANGED, theme.name, getLocalThemeCatalog().themes);
  }
}

async function saveConfigEntries(entries: ConfigEntry[]): Promise<void> {
  // Encrypt every value before changing the database so encryption failures leave it untouched.
  const encryptedEntries = entries.map(([key, value]) => [key, encryptConfigValue(key, value)] as const);
  const { getDb, saveDb } = await import('../db/database');
  const config = getDb().config;
  for (const [key, value] of encryptedEntries) config[key] = value;
  saveDb();
  await runConfigSideEffects(entries);
}

export function registerConfigHandlers(ctx: HandlerContext): void {
  const ipc = createTrustedIpc(ctx.mainWindow);
  const { mainWindow } = ctx;

  // === Generic config get/set ===

  ipc.handle(IPC.CONFIG_GET, async (_event, key: string) => {
    if (key === 'vaultToken') throw new Error('Vault tokens are private to the main process');
    const { getDb } = await import('../db/database');
    const value = getDb().config[key];
    return value === undefined ? null : decryptConfigValue(key, value);
  });

  ipc.handle(IPC.CONFIG_SET, async (_event, key: string, value: string) => {
    await saveConfigEntries([validateConfigEntry(key, value)]);
  });

  ipc.handle(IPC.CONFIG_SET_MANY, async (_event, values: Record<string, string>) => {
    const entries = validateConfigEntries(values);
    await saveConfigEntries(entries);
  });

  // === Default CLI flags (legacy flat + per-tool) ===

  ipc.handle(IPC.CONFIG_GET_DEFAULT_CLI_FLAGS, async () => {
    const { getDb } = await import('../db/database');
    return getDb().defaultCliFlags;
  });

  ipc.handle(IPC.CONFIG_SET_DEFAULT_CLI_FLAGS, async (_event, flags: string[]) => {
    const { getDb, saveDb } = await import('../db/database');
    getDb().defaultCliFlags = flags;
    saveDb();
  });

  ipc.handle(IPC.CONFIG_GET_DEFAULT_CLI_FLAGS_PER_TOOL, async () => {
    const { getDb } = await import('../db/database');
    return getDb().defaultCliFlagsPerTool;
  });

  ipc.handle(IPC.CONFIG_SET_DEFAULT_CLI_FLAGS_FOR_TOOL, async (_event, toolId: string, flags: string[]) => {
    const { getDb, saveDb } = await import('../db/database');
    const db = getDb();
    if (!db.defaultCliFlagsPerTool) db.defaultCliFlagsPerTool = {};
    if (flags.length > 0) {
      (db.defaultCliFlagsPerTool as Record<string, string[]>)[toolId] = flags;
    } else {
      delete (db.defaultCliFlagsPerTool as Record<string, string[]>)[toolId];
    }
    saveDb();
  });

  // === Default env vars ===

  ipc.handle(IPC.CONFIG_GET_DEFAULT_ENV_VARS, async () => {
    const { getDb } = await import('../db/database');
    const { decryptEnvVarsRecord } = await import('../db/secret-storage');
    return decryptEnvVarsRecord(getDb().defaultEnvVars);
  });

  ipc.handle(IPC.CONFIG_SET_DEFAULT_ENV_VARS, async (_event, vars: Record<string, string>) => {
    const { getDb, saveDb } = await import('../db/database');
    const { encryptEnvVarsRecord } = await import('../db/secret-storage');
    getDb().defaultEnvVars = encryptEnvVarsRecord(vars);
    saveDb();
  });

  // === Repo group preferences ===

  ipc.handle(IPC.REPOGROUP_GET_PREFS, async () => {
    const { getDb } = await import('../db/database');
    return getDb().repoGroupPrefs;
  });

  ipc.handle(IPC.REPOGROUP_SET_PREFS, async (_event, environmentId: string, prefs: import('../../shared/types').RepoGroupPref[]) => {
    const { getDb, saveDb } = await import('../db/database');
    const db = getDb();
    const previous = db.repoGroupPrefs;
    db.repoGroupPrefs = [
      ...previous.filter(p => p.environmentId !== environmentId),
      ...prefs.map(({ workingDir, pinned, sortOrder, displayName }) => ({
        environmentId, workingDir, pinned, sortOrder,
        ...(typeof displayName === 'string' && displayName.trim() ? { displayName: displayName.trim().slice(0, 80) } : {}),
      })),
    ];
    try { saveDb(); } catch (error) {
      db.repoGroupPrefs = previous;
      throw error;
    }
  });

  // === Session order preferences (within a repo group) ===

  ipc.handle(IPC.SESSIONORDER_GET_PREFS, async () => {
    const { getDb } = await import('../db/database');
    return getDb().sessionOrderPrefs;
  });

  ipc.handle(IPC.SESSIONORDER_SET_PREF, async (_event, environmentId: string, workingDir: string, orderedIds: string[]) => {
    const { getDb, saveDb } = await import('../db/database');
    const db = getDb();
    db.sessionOrderPrefs = [
      ...db.sessionOrderPrefs.filter(p => !(p.environmentId === environmentId && p.workingDir === workingDir)),
      { environmentId, workingDir, orderedIds },
    ];
    saveDb();
  });

  // === Titlebar overlay ===

  ipc.handle(IPC.TITLEBAR_UPDATE, async (_event, color: string, symbolColor: string) => {
    if (!mainWindow.isDestroyed()) {
      mainWindow.setTitleBarOverlay({ color, symbolColor, height: 36 });
    }
  });
}
