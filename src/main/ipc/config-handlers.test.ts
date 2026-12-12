import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createHarness, makeElectronMockBase, type IpcRegistry } from './ipc-test-harness.test-helper';

const registry = vi.hoisted<IpcRegistry>(() => ({ handlers: new Map(), listeners: new Map() }));
const safeStorageMock = vi.hoisted(() => ({
  isEncryptionAvailable: vi.fn(() => true),
  encryptString: vi.fn((value: string) => Buffer.from(`enc:${value}`)),
  decryptString: vi.fn((value: Buffer) => value.toString('utf8').replace(/^enc:/, '')),
}));
const docsWindowMock = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('electron', () => ({
  ...makeElectronMockBase(registry),
  safeStorage: safeStorageMock,
}));

const dbState = vi.hoisted(() => ({
  config: {} as Record<string, string>,
  defaultEnvVars: {} as Record<string, string>,
  defaultCliFlags: [] as string[],
  defaultCliFlagsPerTool: {} as Record<string, string[]>,
  repoGroupPrefs: [] as Array<{ environmentId: string; workingDir: string; pinned: boolean; sortOrder: number }>,
  sessionOrderPrefs: [] as Array<{ environmentId: string; workingDir: string; orderedIds: string[] }>,
  saveCount: 0,
}));

vi.mock('../db/database', () => ({
  getDb: () => dbState,
  saveDb: () => { dbState.saveCount += 1; },
}));

// CONFIG_SET on key='theme' tries to import ../index for the docs window.
vi.mock('../index', () => ({ getDocsWindow: docsWindowMock.get }));

import { IPC } from '../../shared/constants';
import { registerConfigHandlers } from './config-handlers';

const harness = createHarness(registry);

function resetDb() {
  dbState.config = {};
  dbState.defaultEnvVars = {};
  dbState.defaultCliFlags = [];
  dbState.defaultCliFlagsPerTool = {};
  dbState.repoGroupPrefs = [];
  dbState.sessionOrderPrefs = [];
  dbState.saveCount = 0;
}

describe('config-handlers', () => {
  beforeEach(() => {
    harness.reset();
    resetDb();
    docsWindowMock.get.mockReset();
    docsWindowMock.get.mockReturnValue(null);
    registerConfigHandlers(harness.ctx);
  });

  describe('CONFIG_GET / CONFIG_SET', () => {
    it('CONFIG_GET returns the stored value, or null when missing', async () => {
      dbState.config.theme = 'mocha';
      expect(await harness.invoke(IPC.CONFIG_GET, 'theme')).toBe('mocha');
      expect(await harness.invoke(IPC.CONFIG_GET, 'unknown')).toBeNull();
    });

    it('CONFIG_SET writes to db.config and persists', async () => {
      await harness.invoke(IPC.CONFIG_SET, 'theme', 'latte');
      expect(dbState.config.theme).toBe('latte');
      expect(dbState.saveCount).toBe(1);
    });

    it('CONFIG_SET_MANY writes every entry with one save', async () => {
      await harness.invoke(IPC.CONFIG_SET_MANY, { theme: 'latte', uiDensity: 'compact' });
      expect(dbState.config).toMatchObject({ theme: 'latte', uiDensity: 'compact' });
      expect(dbState.saveCount).toBe(1);
    });

    it('CONFIG_SET_MANY rejects invalid entries without writing anything', async () => {
      dbState.config = { existing: 'value' };
      await expect(harness.invoke(IPC.CONFIG_SET_MANY, { valid: 'value', invalid: 1 } as unknown as Record<string, string>))
        .rejects.toThrow('Config keys must be non-empty strings and values must be strings');
      expect(dbState.config).toEqual({ existing: 'value' });
      expect(dbState.saveCount).toBe(0);
    });

    it('CONFIG_SET_MANY rejects Vault configuration keys', async () => {
      await expect(harness.invoke(IPC.CONFIG_SET_MANY, { theme: 'latte', vaultAddr: 'https://other.example.test' }))
        .rejects.toThrow('Vault settings');
      expect(dbState.config).toEqual({});
      expect(dbState.saveCount).toBe(0);
    });

    it('CONFIG_SET_MANY forwards a theme change to the docs window', async () => {
      const docsWindow = {
        isDestroyed: vi.fn(() => false),
        setTitleBarOverlay: vi.fn(),
        webContents: { send: vi.fn() },
      };
      docsWindowMock.get.mockReturnValue(docsWindow);

      await harness.invoke(IPC.CONFIG_SET_MANY, { theme: 'latte' });

      expect(docsWindow.setTitleBarOverlay).toHaveBeenCalledOnce();
      expect(docsWindow.webContents.send).toHaveBeenCalledWith(IPC.DOCS_THEME_CHANGED, 'latte', expect.any(Array));
    });
  });

    it('encrypts secret config values at rest and decrypts them on read', async () => {
      await harness.invoke(IPC.CONFIG_SET, 'jobsToken', 'jobs-secret');
      expect(dbState.config.jobsToken).toBe('tether-safe:v1:ZW5jOmpvYnMtc2VjcmV0');
      await expect(harness.invoke(IPC.CONFIG_GET, 'jobsToken')).resolves.toBe('jobs-secret');
    });

    it('rejects secret writes when the OS keychain is unavailable', async () => {
      safeStorageMock.isEncryptionAvailable.mockReturnValueOnce(false);
      await expect(harness.invoke(IPC.CONFIG_SET, 'notifications.webhook.token', 'secret'))
        .rejects.toThrow('OS keychain is not available; cannot persist setting notifications.webhook.token');
      expect(dbState.config['notifications.webhook.token']).toBeUndefined();
    });

    it('does not treat boolean preference values as secrets', async () => {
      await harness.invoke(IPC.CONFIG_SET, 'notifications.tokenEnabled', 'true');
      expect(dbState.config['notifications.tokenEnabled']).toBe('true');
    });

  describe('default CLI flags', () => {
    it('GET returns the stored array', async () => {
      dbState.defaultCliFlags = ['--model', 'sonnet'];
      expect(await harness.invoke(IPC.CONFIG_GET_DEFAULT_CLI_FLAGS)).toEqual(['--model', 'sonnet']);
    });

    it('SET overwrites and saves', async () => {
      await harness.invoke(IPC.CONFIG_SET_DEFAULT_CLI_FLAGS, ['--x']);
      expect(dbState.defaultCliFlags).toEqual(['--x']);
      expect(dbState.saveCount).toBe(1);
    });

    it('GET_PER_TOOL returns the stored map', async () => {
      dbState.defaultCliFlagsPerTool = { claude: ['--a'], codex: ['--b'] };
      expect(await harness.invoke(IPC.CONFIG_GET_DEFAULT_CLI_FLAGS_PER_TOOL)).toEqual({ claude: ['--a'], codex: ['--b'] });
    });

    it('SET_FOR_TOOL adds when flags non-empty', async () => {
      await harness.invoke(IPC.CONFIG_SET_DEFAULT_CLI_FLAGS_FOR_TOOL, 'claude', ['--a']);
      expect(dbState.defaultCliFlagsPerTool).toEqual({ claude: ['--a'] });
      expect(dbState.saveCount).toBe(1);
    });

    it('SET_FOR_TOOL deletes the entry when flags is empty', async () => {
      dbState.defaultCliFlagsPerTool = { claude: ['--a'], codex: ['--b'] };
      await harness.invoke(IPC.CONFIG_SET_DEFAULT_CLI_FLAGS_FOR_TOOL, 'claude', []);
      expect(dbState.defaultCliFlagsPerTool).toEqual({ codex: ['--b'] });
    });
  });

  describe('default env vars', () => {
    it('blocks untrusted reads before retrieving a plaintext setting', async () => {
      dbState.config.jobsToken = 'fixture-token';
      const handler = registry.handlers.get(IPC.CONFIG_GET)!;
      expect(() => handler({ sender: {}, senderFrame: {} }, 'jobsToken')).toThrow('Tether window');
    });

    it('requires Vault configuration changes to use the credential-aware settings handler', async () => {
      await expect(harness.invoke(IPC.CONFIG_SET, 'vaultAddr', 'https://other.example.test')).rejects.toThrow('Vault settings');
      await expect(harness.invoke(IPC.CONFIG_GET, 'vaultToken')).rejects.toThrow('private');
    });
    it('round-trips through GET / SET', async () => {
      await harness.invoke(IPC.CONFIG_SET_DEFAULT_ENV_VARS, { K: 'v', X: 'y' });
      expect(Object.values(dbState.defaultEnvVars).every(v => v.startsWith('tether-safe:v1:'))).toBe(true);
      expect(await harness.invoke(IPC.CONFIG_GET_DEFAULT_ENV_VARS)).toEqual({ K: 'v', X: 'y' });
    });

    it('encrypts sensitive values at rest and decrypts them for reads', async () => {
      await harness.invoke(IPC.CONFIG_SET_DEFAULT_ENV_VARS, { OPENAI_API_KEY: 'sk-secret', NORMAL: 'v' });
      expect(dbState.defaultEnvVars.OPENAI_API_KEY).not.toBe('sk-secret');
      expect(dbState.defaultEnvVars.NORMAL).toMatch(/^tether-safe:v1:/);
      expect(await harness.invoke(IPC.CONFIG_GET_DEFAULT_ENV_VARS)).toEqual({
        OPENAI_API_KEY: 'sk-secret',
        NORMAL: 'v',
      });
    });
  });

  describe('repo group prefs', () => {
    it('SET replaces only entries for the given environmentId', async () => {
      dbState.repoGroupPrefs = [
        { environmentId: 'e1', workingDir: '/a', pinned: false, sortOrder: 0 },
        { environmentId: 'e2', workingDir: '/b', pinned: false, sortOrder: 0 },
      ];
      const newPrefs = [{ environmentId: 'e1', workingDir: '/c', pinned: true, sortOrder: 1, displayName: 'My group' }];
      await harness.invoke(IPC.REPOGROUP_SET_PREFS, 'e1', newPrefs);
      expect(dbState.repoGroupPrefs).toEqual([
        { environmentId: 'e2', workingDir: '/b', pinned: false, sortOrder: 0 },
        { environmentId: 'e1', workingDir: '/c', pinned: true, sortOrder: 1, displayName: 'My group' },
      ]);
    });

    it('GET returns the stored array', async () => {
      dbState.repoGroupPrefs = [{ environmentId: 'e1', workingDir: '/x', pinned: true, sortOrder: 0 }];
      expect(await harness.invoke(IPC.REPOGROUP_GET_PREFS)).toEqual(dbState.repoGroupPrefs);
    });
  });

  describe('session order prefs', () => {
    it('SET replaces only the matching (environmentId, workingDir) entry', async () => {
      dbState.sessionOrderPrefs = [
        { environmentId: 'e1', workingDir: '/a', orderedIds: ['x'] },
        { environmentId: 'e1', workingDir: '/b', orderedIds: ['y'] },
      ];
      await harness.invoke(IPC.SESSIONORDER_SET_PREF, 'e1', '/a', ['z']);
      expect(dbState.sessionOrderPrefs).toEqual([
        { environmentId: 'e1', workingDir: '/b', orderedIds: ['y'] },
        { environmentId: 'e1', workingDir: '/a', orderedIds: ['z'] },
      ]);
    });
  });

  describe('TITLEBAR_UPDATE', () => {
    it('calls setTitleBarOverlay on the live window', async () => {
      await harness.invoke(IPC.TITLEBAR_UPDATE, '#000', '#fff');
      const setOverlay = harness.ctx.mainWindow.setTitleBarOverlay as unknown as ReturnType<typeof vi.fn>;
      expect(setOverlay).toHaveBeenCalledWith({ color: '#000', symbolColor: '#fff', height: 36 });
    });
  });
});
