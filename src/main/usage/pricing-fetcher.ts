import { app } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { createLogger } from '../logger';
import { reloadPrices } from './model-pricing';
import { slimPriceTable } from './price-table';
import type { PricingHealth } from '../../shared/types';

const log = createLogger('pricing-fetcher');

// LiteLLM publishes pricing as a single JSON file in their main branch. We
// hit the raw.githubusercontent.com endpoint to skip the GitHub API rate
// limit (the file is ~7 MB and growing). Hard-coded — never read from user config or
// IPC; the URL is part of the trust boundary.
const URL = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';

// Cache file names live alongside the bundled JSON; the actual cache lives
// in {userData} so it survives app updates.
const CACHE_FILE = 'litellm-prices.json';
const META_FILE = 'litellm-prices-meta.json';

// Skip the network entirely if the last successful fetch was within this
// window. Users still get fresh data on every app launch beyond a day old.
const THROTTLE_MS = 24 * 60 * 60 * 1000;

// Cap response size to defend against intermediary proxies returning HTML
// or otherwise pathological payloads. The LiteLLM file was 1.4 MB when this was
// written and 6.9 MB at the start of 2027. A cap it outgrows freezes every price
// without the user noticing, so leave it plenty of room.
const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;

// Network/parse timeout. Background work — never wait long.
const REQUEST_TIMEOUT_MS = 15_000;

// Sentinel keys we expect any valid LiteLLM dump to contain. If none match,
// we treat the response as corrupt and don't write it. Cheap defence
// against captive-portal HTML or proxies serving an empty JSON object.
const SENTINEL_KEYS = [
  'claude-sonnet-4-5',
  'claude-3-5-sonnet-20241022',
  'claude-opus-4-5',
  'gpt-4o',
];

interface PricingMeta {
  lastFetched: number;
  etag: string | null;
}

interface FetchResult {
  status: number;
  body: Buffer;
  etag: string | null;
}

function cachePath(name: string): string {
  return path.join(app.getPath('userData'), name);
}

async function readMeta(): Promise<PricingMeta | null> {
  try {
    const raw = await fs.readFile(cachePath(META_FILE), 'utf8');
    const parsed = JSON.parse(raw) as Partial<PricingMeta>;
    if (typeof parsed.lastFetched !== 'number') return null;
    return {
      lastFetched: parsed.lastFetched,
      etag: typeof parsed.etag === 'string' ? parsed.etag : null,
    };
  } catch {
    return null;
  }
}

async function writeMeta(meta: PricingMeta): Promise<void> {
  await fs.writeFile(cachePath(META_FILE), JSON.stringify(meta, null, 2), 'utf8');
}

function fetchOnce(etag: string | null): Promise<FetchResult> {
  return new Promise((resolvePromise, rejectPromise) => {
    const headers: Record<string, string> = {
      'User-Agent': 'tether-app',
      Accept: 'application/json',
    };
    if (etag) headers['If-None-Match'] = etag;

    const req = https.get(URL, { headers, timeout: REQUEST_TIMEOUT_MS }, (res) => {
      const status = res.statusCode ?? 0;
      const responseEtag = typeof res.headers.etag === 'string' ? res.headers.etag : null;

      // 304 Not Modified — no body, nothing to validate.
      if (status === 304) {
        res.resume();
        resolvePromise({ status, body: Buffer.alloc(0), etag: responseEtag });
        return;
      }

      const chunks: Buffer[] = [];
      let received = 0;
      let aborted = false;
      res.on('data', (chunk: Buffer) => {
        if (aborted) return;
        received += chunk.length;
        if (received > MAX_RESPONSE_BYTES) {
          aborted = true;
          req.destroy(new Error(`response exceeded ${MAX_RESPONSE_BYTES} bytes`));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        if (aborted) return;
        resolvePromise({ status, body: Buffer.concat(chunks), etag: responseEtag });
      });
      res.on('error', rejectPromise);
    });

    req.on('timeout', () => {
      req.destroy(new Error('request timed out'));
    });
    req.on('error', rejectPromise);
  });
}

function looksLikeLiteLLMTable(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return SENTINEL_KEYS.some((key) => key in obj);
}

let lastCheckedAt: number | null = null;
let lastErrorAt: number | null = null;
let lastError: string | null = null;
let inFlightRefresh: Promise<boolean> | null = null;

function recordPricingError(reason: string): void {
  lastError = reason.slice(0, 160);
  lastErrorAt = Date.now();
}

function clearPricingError(): void {
  lastError = null;
  lastErrorAt = null;
}

/** When the price list was last confirmed current, or null when it never has been. */
export function getPricesCheckedAt(): string | null {
  return lastCheckedAt === null ? null : new Date(lastCheckedAt).toISOString();
}

/** Health snapshot for the background LiteLLM pricing refresh. */
export function getPricingHealth(): PricingHealth {
  return {
    checkedAt: getPricesCheckedAt(),
    lastErrorAt: lastErrorAt === null ? null : new Date(lastErrorAt).toISOString(),
    lastError,
  };
}

export function resetPricingHealthForTests(): void {
  lastCheckedAt = null;
  lastErrorAt = null;
  lastError = null;
  inFlightRefresh = null;
}

async function runPricingRefresh(force: boolean): Promise<boolean> {
  try {
    const meta = await readMeta();
    const now = Date.now();
    lastCheckedAt = meta?.lastFetched ?? null;
    if (!force && meta && now - meta.lastFetched < THROTTLE_MS) {
      clearPricingError();
      log.debug('skipping refresh — within throttle window', {
        ageMs: now - meta.lastFetched,
      });
      return false;
    }

    log.info('checking LiteLLM for pricing updates', { force });
    const result = await fetchOnce(meta?.etag ?? null);

    if (result.status === 304) {
      log.info('pricing unchanged (304)');
      await writeMeta({ lastFetched: now, etag: meta?.etag ?? null });
      lastCheckedAt = now;
      clearPricingError();
      return false;
    }

    if (result.status !== 200) {
      log.warn('unexpected status from pricing source', { status: result.status });
      recordPricingError(`HTTP ${result.status}`);
      return false;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(result.body.toString('utf8'));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.warn('pricing response is not valid JSON', { error: message });
      recordPricingError('invalid JSON response');
      return false;
    }

    if (!looksLikeLiteLLMTable(parsed)) {
      log.warn('pricing response missing sentinel keys, ignoring');
      recordPricingError('unexpected price-table format');
      return false;
    }

    await fs.writeFile(cachePath(CACHE_FILE), JSON.stringify(slimPriceTable(parsed)), 'utf8');
    await writeMeta({ lastFetched: now, etag: result.etag });
    lastCheckedAt = now;
    clearPricingError();
    log.info('pricing updated', { bytes: result.body.length });

    reloadPrices();
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn('pricing refresh failed', { error: message });
    recordPricingError(message);
    return false;
  }
}

/**
 * Background pricing refresh. Never throws; logs warnings on failure and
 * leaves the cache untouched, so the bundled JSON keeps driving cost
 * calculations. Pass `{ force: true }` to bypass the 24-hour throttle on an
 * explicit user retry. Resolves true when new prices are in use.
 */
export function refreshPricesInBackground(opts?: { force?: boolean }): Promise<boolean> {
  if (inFlightRefresh) return inFlightRefresh;
  const run = runPricingRefresh(Boolean(opts?.force)).finally(() => {
    if (inFlightRefresh === run) inFlightRefresh = null;
  });
  inFlightRefresh = run;
  return run;
}

/** Path to the cached pricing JSON, for callers that want to read it. */
export function getCachedPricingPath(): string {
  return cachePath(CACHE_FILE);
}
