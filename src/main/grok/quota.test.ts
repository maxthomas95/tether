import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../cli/metadata-command', () => ({ runCliMetadata: vi.fn() }));

import { runCliMetadata } from '../cli/metadata-command';
import { parseGrokQuota, readGrokQuota } from './quota';

beforeEach(() => {
  vi.mocked(runCliMetadata).mockReset();
});

describe('parseGrokQuota', () => {
  it('reads a successful plan snapshot', () => {
    expect(parseGrokQuota(JSON.stringify({
      status: 'ok', plan: 'Premium', period: 'weekly', usedPercent: 2.3,
      resetsAt: '2027-01-08T20:28:18Z', payAsYouGo: { mode: 'unlimited' }, partialFailure: null,
    }), 'now')).toEqual({
      plan: 'Premium', period: 'weekly', usedPercent: 2.3,
      resetsAt: '2027-01-08T20:28:18Z', lastUpdated: 'now', error: null,
    });
  });

  it('keeps a non-ok status as an error with no invented percent', () => {
    expect(parseGrokQuota('{"status":"apiKey"}', 'now')).toMatchObject({
      usedPercent: null, error: 'API-key logins do not report a plan limit.',
    });
    expect(parseGrokQuota('{"status":"managedByTeam"}', 'now')?.error).toBe('Usage limits are managed by your team.');
    expect(parseGrokQuota('{"status":"selfMetered"}', 'now')?.error).toBe('Usage limits are managed by your team.');
    expect(parseGrokQuota('{"status":"modelEndpoint"}', 'now')?.error).toBe('This Grok login uses a custom model endpoint.');
    expect(parseGrokQuota('{"status":"noBillingData"}', 'now')?.error).toBe('Grok has no plan usage to report.');
    expect(parseGrokQuota('{"status":"mystery"}', 'now')?.error).toBe('Grok quota is unavailable.');
  });

  it('drops incomplete successful fields instead of inventing them', () => {
    expect(parseGrokQuota(JSON.stringify({
      status: 'ok', plan: 12, period: 'daily', usedPercent: Number.NaN, resetsAt: 1,
    }), 'now')).toEqual({
      plan: null, period: null, usedPercent: null, resetsAt: null, lastUpdated: 'now', error: null,
    });
    expect(parseGrokQuota(JSON.stringify({ status: 'ok', period: 'monthly', usedPercent: 40 }), 'now')).toMatchObject({
      period: 'monthly', usedPercent: 40,
    });
  });

  it('rejects malformed output', () => {
    expect(parseGrokQuota('not json')).toBeNull();
    expect(parseGrokQuota('{"plan":"Premium"}')).toBeNull();
    expect(parseGrokQuota('[]')).toBeNull();
  });
});

describe('readGrokQuota', () => {
  it('parses grok usage --json when the CLI is available', async () => {
    vi.mocked(runCliMetadata).mockResolvedValue({
      ok: true,
      stdout: JSON.stringify({ status: 'ok', plan: 'Premium', period: 'weekly', usedPercent: 8, resetsAt: '2027-01-08T20:28:18Z' }),
    });
    await expect(readGrokQuota()).resolves.toMatchObject({ plan: 'Premium', usedPercent: 8, error: null });
    expect(runCliMetadata).toHaveBeenCalledWith('grok', ['usage', '--json'], { timeoutMs: 8_000, maxBytes: 64 * 1024 });
  });

  it('returns null when Grok is not installed and an error when the command fails', async () => {
    vi.mocked(runCliMetadata).mockResolvedValueOnce({ ok: false, reason: 'unavailable' });
    await expect(readGrokQuota()).resolves.toBeNull();

    vi.mocked(runCliMetadata).mockResolvedValueOnce({ ok: false, reason: 'timeout' });
    await expect(readGrokQuota()).resolves.toMatchObject({
      usedPercent: null, error: 'Grok quota is unavailable. Open Grok to check your sign-in.',
    });
  });
});
