import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersistedSessionUsage } from './database';

vi.mock('../logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

import {
  getUsageCachePath,
  loadAndMigrateUsageCache,
  writeUsageCacheFile,
} from './usage-cache';

const sample = (sessionId: string, totalCost = 0.25): PersistedSessionUsage => ({
  sessionId,
  cliTool: 'claude',
  workingDir: '/repo/app',
  inputTokens: 100,
  outputTokens: 50,
  cacheCreationTokens: 0,
  cacheReadTokens: 0,
  totalCost,
  models: [],
  messageCount: 2,
  firstMessageAt: '2027-01-01T00:00:00.000Z',
  lastMessageAt: '2027-01-01T00:01:00.000Z',
  parsedByteOffset: 120,
});

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-usage-cache-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('usage-cache', () => {
  it('migrates legacy data.json usageSummaries into usage-cache.json on first load', () => {
    const res = loadAndMigrateUsageCache(tmpDir, [sample('s-1', 0.5)]);
    expect(res.migratedFromDataJson).toBe(true);
    expect(res.usageSummaries).toHaveLength(1);
    const cachePath = getUsageCachePath(tmpDir);
    expect(fs.existsSync(cachePath)).toBe(true);
    expect(JSON.parse(fs.readFileSync(cachePath, 'utf-8'))).toMatchObject({
      version: 1,
      usageSummaries: [{ sessionId: 's-1', totalCost: 0.5 }],
    });
  });

  it('merges missing legacy entries without overwriting existing cache entries', () => {
    const cachePath = getUsageCachePath(tmpDir);
    writeUsageCacheFile(cachePath, [sample('s-1', 1.25)]);

    const res = loadAndMigrateUsageCache(tmpDir, [sample('s-1', 0.1), sample('s-2', 0.3)]);
    expect(res.migratedFromDataJson).toBe(true);
    expect(res.usageSummaries.map(s => [s.sessionId, s.totalCost])).toEqual([
      ['s-1', 1.25],
      ['s-2', 0.3],
    ]);
  });

  it('moves corrupt usage-cache.json aside without throwing', () => {
    const cachePath = getUsageCachePath(tmpDir);
    fs.writeFileSync(cachePath, '{corrupt', 'utf-8');

    const res = loadAndMigrateUsageCache(tmpDir, []);
    expect(res.usageSummaries).toEqual([]);
    expect(fs.existsSync(cachePath)).toBe(false);
    expect(fs.readdirSync(tmpDir).some(f => f.startsWith('usage-cache.json.corrupt-'))).toBe(true);
  });
});
