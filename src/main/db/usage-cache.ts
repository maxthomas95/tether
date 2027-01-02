import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFileSync, cleanupOrphanTmp } from './atomic-write';
import type { PersistedSessionUsage } from './database';
import { createLogger } from '../logger';

const log = createLogger('usage-cache');

export const USAGE_CACHE_FILENAME = 'usage-cache.json';

interface UsageCacheFile {
  version: 1;
  usageSummaries: PersistedSessionUsage[];
}

export function getUsageCachePath(userDataDir: string): string {
  return path.join(userDataDir, USAGE_CACHE_FILENAME);
}

function moveCorruptCacheAside(filePath: string, err: unknown): void {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let backupPath = path.join(path.dirname(filePath), `${USAGE_CACHE_FILENAME}.corrupt-${stamp}`);
  let suffix = 1;
  while (fs.existsSync(backupPath)) {
    backupPath = path.join(path.dirname(filePath), `${USAGE_CACHE_FILENAME}.corrupt-${stamp}-${suffix}`);
    suffix += 1;
  }
  try {
    fs.renameSync(filePath, backupPath);
    log.error('Failed to load usage-cache.json; moved corrupt file aside', {
      filePath,
      backupPath,
      error: err instanceof Error ? err.message : String(err),
    });
  } catch (renameErr) {
    log.error('Failed to move corrupt usage-cache.json aside', {
      filePath,
      error: renameErr instanceof Error ? renameErr.message : String(renameErr),
    });
  }
}

function extractSummaries(parsed: unknown): PersistedSessionUsage[] | null {
  if (Array.isArray(parsed)) return parsed as PersistedSessionUsage[];
  if (parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).usageSummaries)) {
    return (parsed as UsageCacheFile).usageSummaries;
  }
  return null;
}

function mergeSummaries(
  primary: readonly PersistedSessionUsage[],
  legacy: readonly PersistedSessionUsage[],
): { merged: PersistedSessionUsage[]; addedFromLegacy: boolean } {
  if (legacy.length === 0) return { merged: [...primary], addedFromLegacy: false };
  const seen = new Set(primary.map(item => item.sessionId));
  const merged = [...primary];
  let addedFromLegacy = false;
  for (const item of legacy) {
    if (!item || typeof item.sessionId !== 'string' || seen.has(item.sessionId)) continue;
    seen.add(item.sessionId);
    merged.push(item);
    addedFromLegacy = true;
  }
  return { merged, addedFromLegacy };
}

export function writeUsageCacheFile(filePath: string, usageSummaries: readonly PersistedSessionUsage[]): void {
  const payload: UsageCacheFile = {
    version: 1,
    usageSummaries: [...usageSummaries],
  };
  atomicWriteFileSync(filePath, JSON.stringify(payload, null, 2));
}

/**
 * Load `usage-cache.json` and transparently migrate any legacy `usageSummaries`
 * that were still embedded inside `data.json`. Returns the live array and
 * whether `data.json` had embedded rows that can now be stripped.
 */
export function loadAndMigrateUsageCache(
  userDataDir: string,
  legacyFromDataJson: readonly PersistedSessionUsage[],
): { usageSummaries: PersistedSessionUsage[]; migratedFromDataJson: boolean } {
  const cachePath = getUsageCachePath(userDataDir);
  const orphanState = cleanupOrphanTmp(cachePath);
  if (orphanState === 'orphan-only') {
    log.warn('Found orphan usage-cache.json.tmp with no usage-cache.json — leaving in place');
  }

  if (!fs.existsSync(cachePath)) {
    if (legacyFromDataJson.length === 0) {
      return { usageSummaries: [], migratedFromDataJson: false };
    }
    writeUsageCacheFile(cachePath, legacyFromDataJson);
    log.info('Migrated usageSummaries from data.json into usage-cache.json', {
      count: legacyFromDataJson.length,
    });
    return { usageSummaries: [...legacyFromDataJson], migratedFromDataJson: true };
  }

  let cacheEntries: PersistedSessionUsage[] = [];
  try {
    const raw = JSON.parse(fs.readFileSync(cachePath, 'utf-8')) as unknown;
    const extracted = extractSummaries(raw);
    if (!extracted) {
      throw new Error('Invalid usage-cache.json format');
    }
    cacheEntries = extracted;
  } catch (err) {
    moveCorruptCacheAside(cachePath, err);
    cacheEntries = [];
  }

  const { merged, addedFromLegacy } = mergeSummaries(cacheEntries, legacyFromDataJson);
  if (addedFromLegacy) {
    writeUsageCacheFile(cachePath, merged);
  }
  return {
    usageSummaries: merged,
    migratedFromDataJson: legacyFromDataJson.length > 0,
  };
}
