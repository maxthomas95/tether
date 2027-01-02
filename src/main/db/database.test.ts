import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

let tempDirs: string[] = [];
const storage = {
  available: true,
  fail: false,
  isEncryptionAvailable: () => storage.available,
  encryptString: (value: string) => { if (storage.fail) throw new Error('Keychain failure'); return Buffer.from(`sealed:${value}`); },
  decryptString: (value: Buffer) => value.toString().slice(7),
};

async function loadDatabaseWithUserData(userData: string, version = '0.8.3') {
  vi.resetModules();
  vi.doMock('electron', () => ({
    safeStorage: storage,
    app: {
      getPath: () => userData,
      getVersion: () => version,
    },
  }));
  vi.doMock('../logger', () => ({
    createLogger: () => ({
      error: vi.fn(),
      warn: vi.fn(),
      info: vi.fn(),
      debug: vi.fn(),
    }),
  }));
  return import('./database');
}

describe('database', () => {
  afterEach(async () => {
    vi.useRealTimers();
    try {
      const { closeLogger } = await import('../logger');
      closeLogger();
    } catch {
      // Logger may not have been imported if setup failed early.
    }
    vi.resetModules();
    vi.doUnmock('electron');
    vi.doUnmock('../logger');
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tempDirs = [];
    storage.available = true; storage.fail = false;
  });

  it('keeps a copy of the profile from before each Next build first ran', async () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-db-'));
    tempDirs.push(userData);
    const file = path.join(userData, 'data.json');
    const copies = () => fs.readdirSync(userData).filter(name => name.startsWith('data.before-next-')).sort();
    fs.writeFileSync(file, JSON.stringify({ config: { theme: 'nord' }, defaultEnvVars: { SECRET: 'fixture' } }));

    (await loadDatabaseWithUserData(userData, '0.8.3')).getDb();
    expect(copies()).toEqual([]);

    const next = await loadDatabaseWithUserData(userData, '0.8.101');
    next.getDb().config.theme = 'mocha';
    next.saveDb();
    (await loadDatabaseWithUserData(userData, '0.8.101')).getDb();
    const copy = fs.readFileSync(path.join(userData, 'data.before-next-0.8.101.json'), 'utf8');
    expect(JSON.parse(copy).config.theme).toBe('nord');
    expect(copy).not.toContain('fixture');

    for (const patch of [102, 103, 104]) (await loadDatabaseWithUserData(userData, `0.8.${patch}`)).getDb();
    expect(copies()).toEqual([102, 103, 104].map(patch => `data.before-next-0.8.${patch}.json`));
  });

  it('migrates old credential locations once, preserves refs and decrypts every environment value', async () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-db-'));
    tempDirs.push(userData);
    const original = {
      config: { 'notifications.webhook.token': 'webhook-fixture', theme: 'mocha', vaultToken: 'already-encrypted', vaultTokenExpiresAt: '2026-10-02T18:00:00Z' },
      defaultEnvVars: { CONNECTION_STRING: 'Password=fixture', REF: 'vault://secret/x#k' },
      environments: [{ id: 'e', config: JSON.stringify({ host: 'host', password: 'ssh-fixture' }), env_vars: '{"REGION":"west"}' }],
      launchProfiles: [{ id: 'p', env_vars: '{"OPAQUE":"profile-fixture"}', cli_flags: '[]' }],
      gitProviders: [{ token: 'git-fixture' }],
    };
    fs.writeFileSync(path.join(userData, 'data.json'), JSON.stringify(original));
    const db = await loadDatabaseWithUserData(userData);
    const loaded = db.getDb();
    const stored = fs.readFileSync(path.join(userData, 'data.json'), 'utf8');
    for (const secret of ['webhook-fixture', 'Password=fixture', 'ssh-fixture', 'profile-fixture', 'git-fixture']) expect(stored).not.toContain(secret);
    const { decryptEnvVarsRecord } = await import('./secret-storage');
    expect(decryptEnvVarsRecord(loaded.defaultEnvVars)).toEqual(original.defaultEnvVars);
    expect(JSON.parse(loaded.environments[0].config).passwordEncrypted).toBe(true);
    expect(loaded.config.vaultToken).toBe('already-encrypted');
    expect(loaded.config.vaultTokenExpiresAt).toBe(original.config.vaultTokenExpiresAt);
    expect(loaded.config.theme).toBe('mocha');
    db.closeDb(); db.getDb();
    expect(fs.readFileSync(path.join(userData, 'data.json'), 'utf8')).toBe(stored);
  });

  it('drops settings of the removed J.O.B.S. integration on load', async () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-db-'));
    tempDirs.push(userData);
    fs.writeFileSync(path.join(userData, 'data.json'), JSON.stringify({
      config: { theme: 'mocha', jobsEnabled: 'auto', jobsUrl: 'http://localhost:8780', jobsToken: 'tether-safe:v1:blob', jobsPath: '/jobs' },
    }));
    const db = await loadDatabaseWithUserData(userData);
    expect(db.getDb().config).toEqual({ theme: 'mocha' });
  });

  it.each(['unavailable', 'failure'])('preserves a valid database without a plaintext backup if encryption is %s', async mode => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-db-'));
    tempDirs.push(userData);
    const file = path.join(userData, 'data.json');
    const original = JSON.stringify({ defaultEnvVars: { FIRST: 'one', SECOND: 'two' }, config: {} });
    fs.writeFileSync(file, original);
    storage.available = mode !== 'unavailable'; storage.fail = mode === 'failure';
    const db = await loadDatabaseWithUserData(userData);
    expect(() => db.getDb()).toThrow();
    expect(fs.readFileSync(file, 'utf8')).toBe(original);
    expect(fs.readdirSync(userData)).toEqual(['data.json']);
    storage.available = true; storage.fail = false;
    expect(db.getDb().defaultEnvVars.FIRST).toMatch(/^tether-safe:v1:/);
  });

  it('moves malformed data.json aside before starting from defaults', async () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-db-'));
    tempDirs.push(userData);
    const dbPath = path.join(userData, 'data.json');
    fs.writeFileSync(dbPath, '{bad json', 'utf-8');

    const db = await loadDatabaseWithUserData(userData);
    const loaded = db.getDb();

    expect(loaded.environments).toEqual([]);
    expect(fs.existsSync(dbPath)).toBe(false);
    const backups = fs.readdirSync(userData).filter(name => name.startsWith('data.json.corrupt-'));
    expect(backups).toHaveLength(1);
    expect(fs.readFileSync(path.join(userData, backups[0]), 'utf-8')).toBe('{bad json');

    loaded.config.theme = 'mocha';
    db.saveDb();

    expect(JSON.parse(fs.readFileSync(dbPath, 'utf-8')).config.theme).toBe('mocha');
    expect(fs.readFileSync(path.join(userData, backups[0]), 'utf-8')).toBe('{bad json');
  });

  it('drops retired session rows while preserving other loaded collections', async () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-db-'));
    tempDirs.push(userData);
    fs.writeFileSync(path.join(userData, 'data.json'), JSON.stringify({
      environments: [{ id: 'env-1', name: 'Local' }],
      sessions: [{ id: 'legacy-session', label: 'Old session', state: 'running' }],
      config: { theme: 'mocha' },
      savedWorkspace: { sessions: [{ workingDir: '/repo', label: 'Restored' }], activeIndex: 0 },
      usageSummaries: [{ sessionId: 'usage-1' }],
    }));

    const db = await loadDatabaseWithUserData(userData);
    expect(db.getDb()).toMatchObject({
      environments: [{ id: 'env-1', name: 'Local' }],
      sessions: [],
      config: { theme: 'mocha' },
      savedWorkspace: { sessions: [{ workingDir: '/repo', label: 'Restored' }], activeIndex: 0 },
      usageSummaries: [{ sessionId: 'usage-1' }],
    });
  });

  it('coalesces scheduled saves and lets immediate or flushed saves win', async () => {
    vi.useFakeTimers();
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-db-'));
    tempDirs.push(userData);
    const db = await loadDatabaseWithUserData(userData);
    const dbPath = path.join(userData, 'data.json');

    db.getDb().config.phase = 'first';
    db.scheduleSaveDb();
    db.getDb().config.phase = 'coalesced';
    db.scheduleSaveDb();
    vi.advanceTimersByTime(999);
    expect(fs.existsSync(dbPath)).toBe(false);
    vi.advanceTimersByTime(1);
    expect(JSON.parse(fs.readFileSync(dbPath, 'utf8')).config.phase).toBe('coalesced');

    db.getDb().config.phase = 'immediate';
    db.scheduleSaveDb();
    db.saveDb();
    db.getDb().config.phase = 'after-immediate';
    vi.advanceTimersByTime(1_000);
    expect(JSON.parse(fs.readFileSync(dbPath, 'utf8')).config.phase).toBe('immediate');

    db.getDb().config.phase = 'pending';
    db.scheduleSaveDb();
    db.getDb().config.phase = 'flushed';
    db.flushPendingSave();
    db.getDb().config.phase = 'after-flush';
    vi.advanceTimersByTime(1_000);
    expect(JSON.parse(fs.readFileSync(dbPath, 'utf8')).config.phase).toBe('flushed');
  });

  it('splits usageSummaries out of data.json into usage-cache.json', async () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-db-'));
    tempDirs.push(userData);
    const dbPath = path.join(userData, 'data.json');
    const cachePath = path.join(userData, 'usage-cache.json');
    fs.writeFileSync(dbPath, JSON.stringify({
      config: { theme: 'mocha' },
      usageSummaries: [{ sessionId: 'u-1', totalCost: 1.5 }],
    }));

    const db = await loadDatabaseWithUserData(userData);
    const loaded = db.getDb();
    expect(loaded.usageSummaries).toEqual([{ sessionId: 'u-1', totalCost: 1.5 }]);
    expect(JSON.parse(fs.readFileSync(dbPath, 'utf8')).usageSummaries).toEqual([]);
    expect(JSON.parse(fs.readFileSync(cachePath, 'utf8')).usageSummaries).toEqual([{ sessionId: 'u-1', totalCost: 1.5 }]);

    loaded.usageSummaries.push({ sessionId: 'u-2', totalCost: 2.0 } as never);
    db.saveUsageCache();
    expect(JSON.parse(fs.readFileSync(dbPath, 'utf8')).usageSummaries).toEqual([]);
    expect(JSON.parse(fs.readFileSync(cachePath, 'utf8')).usageSummaries).toHaveLength(2);
  });
});
