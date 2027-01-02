import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fsMocks = vi.hoisted(() => ({
  readFileSync: vi.fn(),
  writeFileSync: vi.fn(),
  renameSync: vi.fn(),
}));

vi.mock('node:fs', () => fsMocks);
vi.mock('../logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn() }) }));
vi.mock('../codex/integration-service', () => ({ readCodexQuota: vi.fn(), consumeCodexResetCredit: vi.fn() }));
vi.mock('../antigravity/quota', () => ({ readAntigravityQuota: vi.fn() }));
vi.mock('../grok/quota', () => ({ readGrokQuota: vi.fn(async () => null) }));

import { consumeCodexResetCredit, readCodexQuota } from '../codex/integration-service';
import { readAntigravityQuota } from '../antigravity/quota';
import { readGrokQuota } from '../grok/quota';
import { normalizeCodexResetAt, parseScopedClaudeLimits, QuotaService } from './quota-service';

beforeEach(() => {
  fsMocks.readFileSync.mockReset().mockImplementation(() => { throw new Error('No local credentials'); });
  fsMocks.writeFileSync.mockReset();
  fsMocks.renameSync.mockReset();
  vi.mocked(readCodexQuota).mockReset().mockResolvedValue(null as never);
  vi.mocked(readAntigravityQuota).mockReset().mockResolvedValue({ status: 'unavailable' });
  vi.mocked(readGrokQuota).mockReset().mockResolvedValue(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function claudeCredentials(accessToken: string, expiresAt: number): string {
  return JSON.stringify({
    claudeAiOauth: {
      accessToken,
      refreshToken: 'must-not-be-read',
      expiresAt,
      subscriptionType: 'max',
      rateLimitTier: 'default',
    },
  });
}

function usageResponse(): Response {
  return new Response(JSON.stringify({
    five_hour: { utilization: 25, resets_at: '2026-11-10T01:00:00.000Z' },
    seven_day: { utilization: 50, resets_at: '2026-11-16T01:00:00.000Z' },
    limits: [
      { kind: 'session', group: 'session', percent: 25, resets_at: '2026-11-10T01:00:00.000Z', scope: null },
      { kind: 'weekly_all', group: 'weekly', percent: 50, resets_at: '2026-11-16T01:00:00.000Z', scope: null },
      {
        kind: 'weekly_scoped',
        group: 'weekly',
        percent: 26,
        resets_at: '2026-11-16T01:00:00.000Z',
        scope: { model: { id: null, display_name: 'Fable' }, surface: null },
      },
    ],
  }), { status: 200 });
}

it('continues background polling after a failed refresh and stops cleanly', async () => {
  vi.useFakeTimers();
  const service = new QuotaService();
  const refresh = vi.spyOn(service, 'fetchQuota').mockRejectedValue(new Error('refresh failed'));
  try {
    service.start();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(refresh).toHaveBeenCalledTimes(2);
    service.stop();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(refresh).toHaveBeenCalledTimes(2);
  } finally {
    service.stop();
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});

describe('normalizeCodexResetAt', () => {
  it('converts Unix seconds to an ISO timestamp', () => {
    const seconds = 1_764_608_400;

    expect(normalizeCodexResetAt(seconds)).toBe(new Date(seconds * 1000).toISOString());
  });

  it('keeps millisecond epoch values as milliseconds', () => {
    const millis = 1_764_608_400_000;

    expect(normalizeCodexResetAt(millis)).toBe(new Date(millis).toISOString());
  });

  it('normalizes numeric strings and ISO strings', () => {
    const seconds = '1764608400';
    const iso = '2025-12-01T13:00:00.000Z';

    expect(normalizeCodexResetAt(seconds)).toBe(new Date(1_764_608_400 * 1000).toISOString());
    expect(normalizeCodexResetAt(iso)).toBe(iso);
  });

  it('returns null for missing or invalid values', () => {
    expect(normalizeCodexResetAt(null)).toBeNull();
    expect(normalizeCodexResetAt(undefined)).toBeNull();
    expect(normalizeCodexResetAt('')).toBeNull();
    expect(normalizeCodexResetAt('not a date')).toBeNull();
  });
});

describe('Claude quota polling', () => {
  it('pauses expired credentials without fetching and retains the previous observation', async () => {
    let credentials = claudeCredentials('valid-token', Date.now() + 60 * 60_000);
    fsMocks.readFileSync.mockImplementation(() => credentials);
    const fetchMock = vi.fn().mockResolvedValue(usageResponse());
    vi.stubGlobal('fetch', fetchMock);
    const service = new QuotaService();

    const first = await service.fetchQuota();
    credentials = claudeCredentials('expired-token', Date.now() - 1);
    const expired = await service.fetchQuota();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(expired.error).toContain('paused');
    expect(expired.fiveHour).toEqual(first.fiveHour);
    expect(expired.sevenDay).toEqual(first.sevenDay);
    expect(expired.lastUpdated).toBe(first.lastUpdated);
  });

  it('uses a valid token to request the Claude usage endpoint and maps its windows', async () => {
    fsMocks.readFileSync.mockReturnValue(claudeCredentials('valid-token', Date.now() + 60 * 60_000));
    const fetchMock = vi.fn().mockResolvedValue(usageResponse());
    vi.stubGlobal('fetch', fetchMock);

    const result = await new QuotaService().fetchQuota();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.anthropic.com/api/oauth/usage',
      expect.any(Object),
    );
    expect(result.fiveHour.utilization).toBe(25);
    expect(result.sevenDay.utilization).toBe(50);
    expect(result.scoped).toEqual([
      { label: 'Fable', utilization: 26, resetsAt: '2026-11-16T01:00:00.000Z' },
    ]);
  });

  it('keeps the last scoped limits when a later request fails', async () => {
    fsMocks.readFileSync.mockReturnValue(claudeCredentials('valid-token', Date.now() + 60 * 60_000));
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(usageResponse())
      .mockResolvedValueOnce(new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    const service = new QuotaService();

    const first = await service.fetchQuota();
    const failed = await service.fetchQuota();

    expect(failed.error).toContain('500');
    expect(failed.scoped).toEqual(first.scoped);
  });

  it('never refreshes credentials or writes Claude Code sign-in data', async () => {
    const fetchMock = vi.fn().mockResolvedValue(usageResponse());
    vi.stubGlobal('fetch', fetchMock);

    fsMocks.readFileSync.mockReturnValue(claudeCredentials('expired-token', Date.now() - 1));
    await new QuotaService().fetchQuota();

    fsMocks.readFileSync.mockReturnValue(claudeCredentials('near-expiry-token', Date.now() + 1));
    await new QuotaService().fetchQuota();

    fsMocks.readFileSync.mockReturnValue(claudeCredentials('rejected-token', Date.now() + 60 * 60_000));
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await new QuotaService().fetchQuota();

    expect(fetchMock.mock.calls.every(([url]) => url === 'https://api.anthropic.com/api/oauth/usage')).toBe(true);
    expect(fsMocks.writeFileSync).not.toHaveBeenCalled();
    expect(fsMocks.renameSync).not.toHaveBeenCalled();
  });

  it('backs off rejected tokens and immediately retries when the saved token changes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-09T12:00:00.000Z'));
    let credentials = claudeCredentials('rejected-token', Date.now() + 60 * 60_000);
    fsMocks.readFileSync.mockImplementation(() => credentials);
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    const service = new QuotaService();

    await service.fetchQuota();
    await service.fetchQuota();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(300_001);
    await service.fetchQuota();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    credentials = claudeCredentials('replacement-token', Date.now() + 60 * 60_000);
    await service.fetchQuota();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('parseScopedClaudeLimits', () => {
  it('returns only model-scoped weekly limits with a name and percentage', () => {
    expect(parseScopedClaudeLimits([
      { kind: 'weekly_all', percent: 10, resets_at: null, scope: null },
      { kind: 'weekly_scoped', percent: 40, resets_at: null, scope: { model: { display_name: ' Fable ' } } },
      { kind: 'weekly_scoped', percent: 5, scope: { model: { display_name: '' } } },
      { kind: 'weekly_scoped', percent: 'high', scope: { model: { display_name: 'Opus' } } },
      { kind: 'weekly_scoped', percent: 12, scope: { surface: 'chat' } },
      null,
    ])).toEqual([{ label: 'Fable', utilization: 40, resetsAt: null }]);
  });

  it('returns an empty list when the endpoint omits limits', () => {
    expect(parseScopedClaudeLimits(undefined)).toEqual([]);
    expect(parseScopedClaudeLimits({})).toEqual([]);
  });
});

describe('Codex reset credits', () => {
  function readySnapshot(availableCount: number) {
    return {
      status: 'ready' as const, lastUpdated: '2026-11-10T12:00:00.000Z', error: null, authMode: 'chatgpt', planType: 'plus',
      summary: null, dailyUsage: [], warnings: [],
      rateLimits: [{ id: 'codex', name: 'Codex', primary: { usedPercent: 95, windowMinutes: 300, resetsAt: null }, secondary: null }],
      resetCredits: { availableCount, soonestExpiresAt: '2026-11-30T20:04:46.000Z' },
    };
  }

  it('retains the last reset count when a Codex refresh fails', async () => {
    vi.mocked(readCodexQuota)
      .mockResolvedValueOnce(readySnapshot(2))
      .mockResolvedValueOnce({ ...readySnapshot(0), status: 'error', error: 'Codex quota could not be read', resetCredits: null });
    const service = new QuotaService();

    await service.fetchQuota();
    const failed = await service.fetchQuota();

    expect(failed.codex?.error).toBeTruthy();
    expect(failed.codex?.resetCredits?.availableCount).toBe(2);
  });

  it('shares one redemption across concurrent requests and refreshes quota afterwards', async () => {
    vi.mocked(readCodexQuota).mockResolvedValueOnce(readySnapshot(2)).mockResolvedValue(readySnapshot(1));
    let finish: (value: { outcome: 'reset' }) => void = () => undefined;
    vi.mocked(consumeCodexResetCredit).mockReset().mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const service = new QuotaService();
    await service.fetchQuota();

    const first = service.redeemCodexResetCredit();
    const second = service.redeemCodexResetCredit();
    finish({ outcome: 'reset' });

    expect(await first).toEqual({ outcome: 'reset' });
    expect(await second).toEqual({ outcome: 'reset' });
    expect(consumeCodexResetCredit).toHaveBeenCalledTimes(1);
    expect(service.getQuota().codex?.resetCredits?.availableCount).toBe(1);
  });
});

describe('Antigravity quota polling', () => {
  const readyQuota = {
    lastUpdated: '2026-11-10T12:00:00.000Z',
    error: null,
    buckets: [
      { id: 'gemini-weekly', group: 'Gemini Models', window: '7d' as const, usedPercent: 18, resetsAt: '2026-11-16T00:00:00Z' },
      { id: 'gemini-5h', group: 'Gemini Models', window: '5h' as const, usedPercent: 4, resetsAt: '2026-11-10T17:00:00Z' },
    ],
  };

  it('publishes Antigravity quota buckets and retains them when a later read fails', async () => {
    vi.mocked(readAntigravityQuota)
      .mockResolvedValueOnce({ status: 'ready', quota: readyQuota })
      .mockResolvedValueOnce({ status: 'error', error: 'agy usage failed' });
    const service = new QuotaService();

    const first = await service.fetchQuota();
    expect(first.antigravity).toEqual(readyQuota);

    const failed = await service.fetchQuota();
    expect(failed.antigravity?.error).toBe('agy usage failed');
    expect(failed.antigravity?.buckets).toEqual(readyQuota.buckets);
    expect(failed.antigravity?.lastUpdated).toBe('2026-11-10T12:00:00.000Z');
  });

  it('reports null when Antigravity CLI is unavailable', async () => {
    vi.mocked(readAntigravityQuota).mockResolvedValueOnce({ status: 'unavailable' });
    const result = await new QuotaService().fetchQuota();
    expect(result.antigravity).toBeNull();
  });
});

describe('Grok quota polling', () => {
  const readyQuota = {
    plan: 'Premium', period: 'weekly' as const, usedPercent: 12,
    resetsAt: '2027-01-08T20:28:18Z', lastUpdated: '2027-01-02T05:30:00.000Z', error: null,
  };

  it('publishes Grok quota and retains the last reading when a later refresh fails', async () => {
    vi.mocked(readGrokQuota)
      .mockResolvedValueOnce(readyQuota)
      .mockResolvedValueOnce({
        plan: null, period: null, usedPercent: null, resetsAt: null,
        lastUpdated: '2027-01-02T05:35:00.000Z', error: 'Grok quota is unavailable. Open Grok to check your sign-in.',
      });
    const service = new QuotaService();

    const first = await service.fetchQuota();
    expect(first.grok).toEqual(readyQuota);

    const failed = await service.fetchQuota();
    expect(failed.grok).toEqual({
      ...readyQuota,
      error: 'Grok quota is unavailable. Open Grok to check your sign-in.',
    });
  });

  it('reports null when Grok CLI is unavailable', async () => {
    vi.mocked(readGrokQuota).mockResolvedValueOnce(null);
    const result = await new QuotaService().fetchQuota();
    expect(result.grok).toBeNull();
  });
});
