import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const safeStorageMock = vi.hoisted(() => ({
  isEncryptionAvailable: vi.fn(() => true),
  encryptString: vi.fn((value: string) => Buffer.from(`enc:${value}`)),
  decryptString: vi.fn((value: Buffer) => value.toString('utf8').replace(/^enc:/, '')),
}));

vi.mock('electron', () => ({ safeStorage: safeStorageMock }));

// Mock the database module so we don't need Electron
vi.mock('./database');

import {
  listEnvironments,
  getEnvironment,
  createEnvironment,
  updateEnvironment,
  deleteEnvironment,
  ensureDefaultLocalEnvironment,
  reorderEnvironments,
  ensureEnvironmentColors,
} from './environment-repo';
import { __resetDb, getDb } from './__mocks__/database';

describe('environment-repo', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __resetDb();
    safeStorageMock.isEncryptionAvailable.mockReturnValue(true);
    safeStorageMock.encryptString.mockClear();
    safeStorageMock.decryptString.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts with no environments', () => {
    expect(listEnvironments()).toHaveLength(0);
  });

  it('creates an environment with correct defaults', () => {
    const env = createEnvironment({ name: 'Test', type: 'local' });
    expect(env.name).toBe('Test');
    expect(env.type).toBe('local');
    expect(env.config).toBe('{}');
    expect(env.env_vars).toBe('{}');
    expect(env.sort_order).toBe(0);
    expect(env.id).toBeTruthy();
    expect(env.created_at).toBeTruthy();
  });

  it('lists created environments', () => {
    createEnvironment({ name: 'Local', type: 'local' });
    createEnvironment({ name: 'SSH Box', type: 'ssh', config: { host: '10.0.0.1' } });
    const list = listEnvironments();
    expect(list).toHaveLength(2);
    expect(list.map(e => e.name)).toContain('Local');
    expect(list.map(e => e.name)).toContain('SSH Box');
  });

  it('stores config as JSON', () => {
    const env = createEnvironment({
      name: 'SSH',
      type: 'ssh',
      config: { host: '10.0.0.1', port: 22 },
    });
    const parsed = JSON.parse(env.config);
    expect(parsed.host).toBe('10.0.0.1');
    expect(parsed.port).toBe(22);
  });

  it('gives each environment its own color and keeps a chosen one', () => {
    const local = createEnvironment({ name: 'PC', type: 'local' });
    const vm = createEnvironment({ name: 'VM', type: 'ssh' });
    const chosen = createEnvironment({ name: 'Other', type: 'ssh', color: 'teal' });
    expect([local.color, vm.color, chosen.color]).toEqual(['accent', 'sand', 'teal']);
    updateEnvironment(vm.id, { color: 'pink' });
    updateEnvironment(local.id, { name: 'This PC', color: 'nonsense' as never });
    expect(listEnvironments().map(row => row.color)).toEqual(['accent', 'pink', 'teal']);
  });

  it('colors environments saved by an older version, without changing the others', () => {
    for (const name of ['PC', 'VM', 'Box']) createEnvironment({ name, type: name === 'PC' ? 'local' : 'ssh' });
    const stored = getDb().environments;
    stored[0].color = undefined;
    stored[1].color = 'violet';
    stored[2].color = 'nonsense' as never;
    ensureEnvironmentColors();
    expect(stored.map(row => row.color)).toEqual(['accent', 'violet', 'sand']);
  });

  it('sorts by display order and creation time without reordering stored rows', () => {
    createEnvironment({ name: 'Last', type: 'local' });
    createEnvironment({ name: 'Second', type: 'local' });
    createEnvironment({ name: 'First', type: 'local' });
    const stored = getDb().environments;
    stored[0].sort_order = 1;
    stored[1].sort_order = 0;
    stored[2].sort_order = 0;
    stored[1].created_at = '2026-02-01T00:00:00.000Z';
    stored[2].created_at = '2026-01-01T00:00:00.000Z';
    Object.freeze(stored);

    expect(listEnvironments().map(row => row.name)).toEqual(['First', 'Second', 'Last']);
    expect(getDb().environments).toBe(stored);
    expect(stored.map(row => row.name)).toEqual(['Last', 'Second', 'First']);
  });

  it('adds new environments after every existing one, including a saved order', () => {
    const local = createEnvironment({ name: 'Local', type: 'local' });
    const vm = createEnvironment({ name: 'VM', type: 'ssh' });
    reorderEnvironments([vm.id, local.id]);
    const coder = createEnvironment({ name: 'Coder', type: 'coder' });
    expect(coder.sort_order).toBe(2);
    expect(listEnvironments().map(row => row.name)).toEqual(['VM', 'Local', 'Coder']);
  });

  it('saves a new display order without touching updated_at', () => {
    const local = createEnvironment({ name: 'Local', type: 'local' });
    const vm = createEnvironment({ name: 'VM', type: 'ssh' });
    const coder = createEnvironment({ name: 'Coder', type: 'coder' });
    vi.advanceTimersByTime(100);
    reorderEnvironments([coder.id, local.id, vm.id]);
    expect(listEnvironments().map(row => row.name)).toEqual(['Coder', 'Local', 'VM']);
    expect(getEnvironment(coder.id)!.updated_at).toBe(coder.updated_at);
  });

  it('keeps environments the order omits after it, and ignores unknown ids', () => {
    const local = createEnvironment({ name: 'Local', type: 'local' });
    createEnvironment({ name: 'VM', type: 'ssh' });
    const coder = createEnvironment({ name: 'Coder', type: 'coder' });
    reorderEnvironments(['missing', coder.id]);
    expect(listEnvironments().map(row => row.name)).toEqual(['Coder', 'Local', 'VM']);
    reorderEnvironments([local.id]);
    expect(listEnvironments().map(row => row.name)).toEqual(['Local', 'Coder', 'VM']);
    expect(getDb().environments.map(row => row.sort_order).toSorted((a, b) => a - b)).toEqual([0, 1, 2]);
  });

  it('stores envVars as JSON', () => {
    const env = createEnvironment({
      name: 'WithVars',
      type: 'local',
      envVars: { ANTHROPIC_API_KEY: 'sk-test' },
    });
    const parsed = JSON.parse(env.env_vars);
    expect(parsed.ANTHROPIC_API_KEY).toBe('sk-test');
    const raw = JSON.parse(getDb().environments[0].env_vars);
    expect(raw.ANTHROPIC_API_KEY).not.toBe('sk-test');
  });

  it('gets an environment by id', () => {
    const created = createEnvironment({ name: 'FindMe', type: 'local' });
    const found = getEnvironment(created.id);
    expect(found).toBeDefined();
    expect(found!.name).toBe('FindMe');
  });

  it('returns undefined for unknown id', () => {
    expect(getEnvironment('nonexistent')).toBeUndefined();
  });

  it('updates environment fields', () => {
    const env = createEnvironment({ name: 'Old', type: 'local' });
    vi.advanceTimersByTime(100); // ensure updated_at differs from created_at
    updateEnvironment(env.id, { name: 'New', type: 'ssh', config: { host: 'box' } });

    const updated = getEnvironment(env.id)!;
    expect(updated.name).toBe('New');
    expect(updated.type).toBe('ssh');
    expect(JSON.parse(updated.config).host).toBe('box');
    expect(updated.updated_at).not.toBe(env.created_at);
  });

  it('update is no-op for unknown id', () => {
    expect(() => updateEnvironment('nonexistent', { name: 'whatever' })).not.toThrow();
    expect(listEnvironments()).toHaveLength(0);
  });

  it('deletes an environment', () => {
    const env = createEnvironment({ name: 'DeleteMe', type: 'local' });
    expect(listEnvironments()).toHaveLength(1);
    deleteEnvironment(env.id);
    expect(listEnvironments()).toHaveLength(0);
  });

  it('delete is no-op for unknown id', () => {
    createEnvironment({ name: 'Keep', type: 'local' });
    deleteEnvironment('nonexistent');
    expect(listEnvironments()).toHaveLength(1);
  });

  describe('ensureDefaultLocalEnvironment', () => {
    it('creates a Local environment if none exists', () => {
      const env = ensureDefaultLocalEnvironment();
      expect(env.name).toBe('Local');
      expect(env.type).toBe('local');
      expect(listEnvironments()).toHaveLength(1);
    });

    it('returns existing local environment if one exists', () => {
      const first = createEnvironment({ name: 'My Local', type: 'local' });
      const result = ensureDefaultLocalEnvironment();
      expect(result.id).toBe(first.id);
      expect(listEnvironments()).toHaveLength(1);
    });

    it('does not create a duplicate even when SSH environments exist', () => {
      createEnvironment({ name: 'SSH', type: 'ssh' });
      const local = ensureDefaultLocalEnvironment();
      expect(local.type).toBe('local');
      expect(listEnvironments()).toHaveLength(2);
    });
  });
});
