import { execFile } from 'node:child_process';
import type { AntigravityQuota, AntigravityQuotaBucket } from '../../shared/types';
import { resolveCliExecutable } from '../cli/executable-resolver';

const QUOTA_TIMEOUT_MS = 10_000;
const MAX_OUTPUT_BYTES = 1024 * 1024;

export type AntigravityQuotaRead =
  | { status: 'ready'; quota: AntigravityQuota }
  | { status: 'unavailable' }
  | { status: 'error'; error: string };

interface RawBucket {
  id?: unknown;
  name?: unknown;
  window?: unknown;
  remaining_fraction?: unknown;
  reset_time?: unknown;
}

interface RawGroup {
  name?: unknown;
  buckets?: unknown;
}

function formatWindow(windowRaw: unknown, nameRaw: unknown): string {
  const value = typeof windowRaw === 'string' ? windowRaw.trim().toLowerCase() : '';
  if (value === '5h') return '5h';
  if (value === 'weekly' || value === '7d') return '7d';
  if (value) return value;
  return typeof nameRaw === 'string' && nameRaw.trim() ? nameRaw.trim() : 'Limit';
}

function clampFraction(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function parseBucket(raw: RawBucket, groupName: string): AntigravityQuotaBucket | null {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.remaining_fraction !== 'number' || !Number.isFinite(raw.remaining_fraction)) return null;
  const remaining = clampFraction(raw.remaining_fraction);
  const usedPercent = Math.round((10_000 - Math.round(remaining * 10_000)) / 10) / 10;
  const window = formatWindow(raw.window, raw.name);
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `${groupName}:${window}`;
  const resetsAt = typeof raw.reset_time === 'string' && raw.reset_time.trim() ? raw.reset_time.trim() : null;
  return { id, group: groupName, window, usedPercent, resetsAt };
}

function parseGroupBuckets(group: RawGroup): AntigravityQuotaBucket[] {
  const groupName = typeof group.name === 'string' && group.name.trim() ? group.name.trim() : 'Antigravity';
  if (!Array.isArray(group.buckets)) return [];
  const buckets: AntigravityQuotaBucket[] = [];
  for (const raw of group.buckets as RawBucket[]) {
    const bucket = parseBucket(raw, groupName);
    if (bucket) buckets.push(bucket);
  }
  return buckets;
}

/** Parse the JSON printed by `agy usage --json`. */
export function parseAntigravityQuotaJson(stdout: string, nowIso = new Date().toISOString()): AntigravityQuota | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const root = parsed as { status?: unknown; command?: { data?: { groups?: unknown } } };
  if (root.status !== 'SUCCESS') return null;
  const groups = root.command?.data?.groups;
  if (!Array.isArray(groups)) return null;

  const buckets = (groups as RawGroup[]).flatMap(group => (group && typeof group === 'object' ? parseGroupBuckets(group) : []));
  if (buckets.length === 0) return null;
  return { buckets, lastUpdated: nowIso, error: null };
}

function isUnavailableError(error: { code?: string | number | null } | null, stderr: string, stdout: string): boolean {
  if (error?.code === 'ENOENT') return true;
  const combined = `${stderr}\n${stdout}`.toLowerCase();
  return combined.includes('not logged in')
    || combined.includes('not signed in')
    || combined.includes('login required')
    || combined.includes('no credentials')
    || combined.includes('unauthenticated');
}

/**
 * Query Antigravity CLI's official `agy usage --json` command without reading
 * credentials directly. Returns `unavailable` when `agy` is missing or not
 * signed in so non-users see no quota noise.
 */
export function readAntigravityQuota(): Promise<AntigravityQuotaRead> {
  return new Promise(resolve => {
    const launch = resolveCliExecutable('antigravity', { args: ['usage', '--json'] });
    if (!launch) {
      resolve({ status: 'unavailable' });
      return;
    }

    const child = execFile(
      launch.file,
      launch.args,
      {
        timeout: QUOTA_TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT_BYTES,
        windowsHide: true,
        windowsVerbatimArguments: launch.kind === 'cmd',
      },
      (error, stdout, stderr) => {
        if (error) {
          if (isUnavailableError(error, stderr, stdout)) {
            resolve({ status: 'unavailable' });
            return;
          }
          const detail = (stderr || error.message || 'Could not read Antigravity quota').trim().split('\n')[0];
          resolve({ status: 'error', error: detail.slice(0, 160) });
          return;
        }
        const quota = parseAntigravityQuotaJson(stdout);
        if (!quota) {
          if (isUnavailableError(null, stderr, stdout)) {
            resolve({ status: 'unavailable' });
            return;
          }
          resolve({ status: 'error', error: 'Unexpected response from `agy usage --json`.' });
          return;
        }
        resolve({ status: 'ready', quota });
      },
    );
    child.stdin?.end();
  });
}
