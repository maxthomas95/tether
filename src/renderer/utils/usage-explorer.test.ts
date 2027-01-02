import { describe, expect, it } from 'vitest';
import type { CliToolId, SessionUsage, UsageInfo } from '../../shared/types';
import { buildUsageExplorer, cacheReadRatio, createDefaultUsageExplorerFilters, describePricingHealth, projectDisplayName, stalePricesDate, type UsageExplorerFilters } from './usage-explorer';

function model(model: string, inputTokens: number, outputTokens: number, cost: number, cacheReadTokens = 0, reasoningTokens = 0, cacheCreationTokens = 0) {
  return {
    model,
    inputTokens,
    outputTokens,
    reasoningTokens,
    cacheCreationTokens,
    cacheReadTokens,
    cost,
  };
}

function session(overrides: Partial<SessionUsage> & { sessionId: string }): SessionUsage {
  return {
    sessionId: overrides.sessionId,
    cliTool: overrides.cliTool ?? 'codex',
    environmentId: overrides.environmentId,
    inputTokens: overrides.inputTokens ?? 0,
    outputTokens: overrides.outputTokens ?? 0,
    reasoningTokens: overrides.reasoningTokens ?? 0,
    cacheCreationTokens: overrides.cacheCreationTokens ?? 0,
    cacheReadTokens: overrides.cacheReadTokens ?? 0,
    totalCost: overrides.totalCost ?? 0,
    models: overrides.models ?? [],
    daily: overrides.daily,
    dayTiming: overrides.dayTiming,
    repeatedCounts: overrides.repeatedCounts,
    workingDir: overrides.workingDir,
    contextUsedTokens: overrides.contextUsedTokens,
    contextWindowTokens: overrides.contextWindowTokens,
    currentModel: overrides.currentModel,
    currentReasoningEffort: overrides.currentReasoningEffort,
    observedAt: overrides.observedAt,
    messageCount: overrides.messageCount ?? 0,
    firstMessageAt: overrides.firstMessageAt ?? null,
    lastMessageAt: overrides.lastMessageAt ?? null,
    parsedByteOffset: overrides.parsedByteOffset ?? 0,
  };
}

function usage(sessions: SessionUsage[]): UsageInfo {
  return {
    sessions: Object.fromEntries(sessions.map(value => [value.sessionId, value])),
    daily: [],
    byEnvironment: [],
    byCliTool: [],
    totalCost: sessions.reduce((sum, value) => sum + value.totalCost, 0),
    lastUpdated: null,
  };
}

function filters(overrides: Partial<UsageExplorerFilters> = {}): UsageExplorerFilters {
  return {
    ...createDefaultUsageExplorerFilters(new Date('2026-09-07T15:00:00.000Z')),
    ...overrides,
  };
}

function build(input: UsageInfo, filterOverrides: Partial<UsageExplorerFilters> = {}) {
  return buildUsageExplorer({
    usage: input,
    filters: filters(filterOverrides),
    sort: { key: 'lastActivity', direction: 'desc' },
    today: new Date('2026-09-07T15:00:00.000Z'),
  });
}

describe('stalePricesDate', () => {
  const now = Date.parse('2027-01-01T12:00:00Z');

  it('names the day only once the price list is a week old', () => {
    expect(stalePricesDate('2026-11-30T23:12:00.000Z', now)).toBe('2026-11-30');
    expect(stalePricesDate('2026-12-31T00:00:00.000Z', now)).toBeNull();
    expect(stalePricesDate(null, now)).toBeNull();
  });
});

describe('describePricingHealth', () => {
  const now = Date.parse('2027-01-01T12:00:00Z');

  it('surfaces fetch errors even when prices were never checked before', () => {
    expect(describePricingHealth(
      { checkedAt: null, lastErrorAt: '2027-01-01T11:00:00Z', lastError: 'request timed out' },
      null,
      now,
    )).toEqual({
      severity: 'error',
      shortLabel: 'Price check failed',
      message: 'API price refresh failed (request timed out). Using bundled API prices — newer models may use approximate rates.',
    });
  });

  it('surfaces stale dates when no error occurred and stays quiet when fresh', () => {
    expect(describePricingHealth(
      { checkedAt: '2026-11-30T23:12:00.000Z', lastErrorAt: null, lastError: null },
      null,
      now,
    )).toEqual({
      severity: 'stale',
      shortLabel: 'Prices stale',
      message: 'API prices were last updated on 2026-11-30, so costs for newer models may be approximate.',
    });

    expect(describePricingHealth(
      { checkedAt: '2027-01-01T00:00:00.000Z', lastErrorAt: null, lastError: null },
      null,
      now,
    )).toBeNull();
  });
});

describe('buildUsageExplorer', () => {
  it('marks sessions whose saved totals were counted more than once', () => {
    const result = build(usage([
      session({ sessionId: 'old', repeatedCounts: true, dayTiming: 'legacy' }),
      session({ sessionId: 'new', dayTiming: 'legacy' }),
    ]), { datePreset: 'all' });

    expect(Object.fromEntries(result.sessions.map(row => [row.sessionId, row.repeatedCounts]))).toEqual({ old: true, new: false });
  });

  it('names projects by folder and adds the parent only where two folders share a name', () => {
    const result = build(usage([
      session({ sessionId: 'a', workingDir: 'C:\\repo\\tether' }),
      session({ sessionId: 'b', workingDir: '/home/max/work/api' }),
      session({ sessionId: 'c', workingDir: '/home/max/play/api/' }),
      session({ sessionId: 'd', workingDir: 'C--repo-legacy' }),
      session({ sessionId: 'e' }),
    ]), { datePreset: 'all' });

    expect(result.options.projects).toEqual([
      { value: 'C--repo-legacy', label: 'C--repo-legacy' },
      { value: '/home/max/play/api/', label: 'play/api' },
      { value: 'C:\\repo\\tether', label: 'tether' },
      { value: 'Unknown project', label: 'Unknown project' },
      { value: '/home/max/work/api', label: 'work/api' },
    ]);
    expect(projectDisplayName('C:\\repo\\tether')).toBe('tether');
    // The filter value is still the whole path.
    expect(build(usage([session({ sessionId: 'a', workingDir: 'C:\\repo\\tether' })]), { datePreset: 'all', projects: ['C:\\repo\\tether'] }).sessions).toHaveLength(1);
  });

  it('uses UTC date boundaries for today', () => {
    const result = build(usage([
      session({
        sessionId: 'utc',
        daily: [
          { date: '2026-09-07', inputTokens: 10, outputTokens: 20, cacheCreationTokens: 0, cacheReadTokens: 0, totalCost: 0.03, messageCount: 1, models: [model('gpt-5', 10, 20, 0.03)] },
          { date: '2026-09-06', inputTokens: 100, outputTokens: 200, cacheCreationTokens: 0, cacheReadTokens: 0, totalCost: 0.3, messageCount: 1, models: [model('gpt-5', 100, 200, 0.3)] },
        ],
      }),
    ]), { datePreset: 'today' });

    expect(result.dateRange).toMatchObject({ startDate: '2026-09-07', endDate: '2026-09-07' });
    expect(result.totals.cost).toBeCloseTo(0.03);
    expect(result.totals.tokens).toBe(30);
  });

  it('counts a resumed session once across two days', () => {
    const result = build(usage([
      session({
        sessionId: 'resumed',
        daily: [
          { date: '2026-09-06', inputTokens: 10, outputTokens: 20, cacheCreationTokens: 0, cacheReadTokens: 0, totalCost: 0.1, messageCount: 1, models: [model('gpt-5', 10, 20, 0.1)] },
          { date: '2026-09-07', inputTokens: 30, outputTokens: 40, cacheCreationTokens: 0, cacheReadTokens: 0, totalCost: 0.2, messageCount: 2, models: [model('gpt-5', 30, 40, 0.2)] },
        ],
      }),
    ]), { datePreset: '7d' });

    expect(result.totals.sessions).toBe(1);
    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0].cost).toBeCloseTo(0.3);
  });

  it('filters by per-day model counters instead of lifetime totals', () => {
    const result = build(usage([
      session({
        sessionId: 'mixed',
        models: [model('gpt-5', 999, 999, 9.99), model('gpt-4.1', 999, 999, 9.99)],
        daily: [
          {
            date: '2026-09-07',
            inputTokens: 110,
            outputTokens: 220,
            cacheCreationTokens: 0,
            cacheReadTokens: 0,
            totalCost: 0.33,
            messageCount: 2,
            models: [model('gpt-5', 10, 20, 0.03), model('gpt-4.1', 100, 200, 0.3)],
          },
        ],
      }),
    ]), { datePreset: 'today', models: ['gpt-5'] });

    expect(result.totals.cost).toBeCloseTo(0.03);
    expect(result.totals.tokens).toBe(30);
    expect(result.totals.messages).toBeNull();
    expect(result.sessions[0].messages).toBeNull();
    expect(result.sessions[0].models).toMatchObject([{ model: 'gpt-5', cost: 0.03 }]);
  });

  it('uses the same filters for the previous equal period', () => {
    const result = build(usage([
      session({
        sessionId: 'codex-now',
        cliTool: 'codex',
        daily: [{ date: '2026-09-07', inputTokens: 10, outputTokens: 10, cacheCreationTokens: 0, cacheReadTokens: 0, totalCost: 0.02, messageCount: 1, models: [model('gpt-5', 10, 10, 0.02)] }],
      }),
      session({
        sessionId: 'codex-prev',
        cliTool: 'codex',
        daily: [{ date: '2026-09-06', inputTokens: 50, outputTokens: 50, cacheCreationTokens: 0, cacheReadTokens: 0, totalCost: 0.1, messageCount: 1, models: [model('gpt-5', 50, 50, 0.1)] }],
      }),
      session({
        sessionId: 'claude-prev',
        cliTool: 'claude' as CliToolId,
        daily: [{ date: '2026-09-06', inputTokens: 500, outputTokens: 500, cacheCreationTokens: 0, cacheReadTokens: 0, totalCost: 1, messageCount: 1, models: [model('opus', 500, 500, 1)] }],
      }),
    ]), { datePreset: 'today', cliTools: ['codex'] });

    expect(result.totals.cost).toBeCloseTo(0.02);
    expect(result.comparison.available).toBe(true);
    expect(result.comparison.totals.cost).toBeCloseTo(0.1);
  });

  it('excludes legacy unknown-day sessions from finite charts but includes them for all time', () => {
    const input = usage([
      session({ sessionId: 'legacy', totalCost: 0.5, inputTokens: 100, outputTokens: 100, messageCount: 1, models: [model('gpt-5', 100, 100, 0.5)], dayTiming: 'legacy' }),
    ]);

    const finite = build(input, { datePreset: '30d' });
    const all = build(input, { datePreset: 'all' });

    expect(finite.totals.cost).toBe(0);
    expect(finite.daily).toHaveLength(30);
    expect(finite.daily.every(day => day.cost === 0)).toBe(true);
    expect(all.totals.cost).toBeCloseTo(0.5);
    expect(all.includesUnknownDay).toBe(true);
    expect(all.daily).toHaveLength(30);
    expect(all.daily.some(day => day.date === 'unknown')).toBe(false);
  });

  it('labels snapshot days as approximate', () => {
    const result = build(usage([
      session({
        sessionId: 'snapshot',
        totalCost: 0.25,
        inputTokens: 20,
        outputTokens: 30,
        messageCount: 1,
        models: [model('gpt-5', 20, 30, 0.25)],
        dayTiming: 'snapshot',
        lastMessageAt: '2026-09-07T23:30:00.000Z',
      }),
    ]), { datePreset: 'today' });

    expect(result.totals.cost).toBeCloseTo(0.25);
    expect(result.daily).toMatchObject([{ date: '2026-09-07', approximate: true }]);
    expect(result.sessions[0].approximate).toBe(true);
  });

  it('keeps reasoning as an output subset and reports cache ratio inputs separately', () => {
    const result = build(usage([
      session({
        sessionId: 'reasoning',
        daily: [
          {
            date: '2026-09-07',
            inputTokens: 100,
            outputTokens: 200,
            reasoningTokens: 75,
            cacheCreationTokens: 30,
            cacheReadTokens: 70,
            totalCost: 0.4,
            messageCount: 1,
            models: [model('gpt-5', 100, 200, 0.4, 70, 75)],
          },
        ],
      }),
    ]), { datePreset: 'today' });

    expect(result.totals.tokens).toBe(400);
    expect(result.totals.reasoningTokens).toBe(75);
    expect(result.totals.cacheReadTokens).toBe(70);
  });

  it('computes cache read ratio from uncached input plus cache buckets', () => {
    expect(cacheReadRatio(100, 100, 0)).toBeCloseTo(0.5);
    expect(cacheReadRatio(0, 100, 0)).toBeCloseTo(1);
    expect(cacheReadRatio(0, 0, 0)).toBeNull();
  });

  it('keeps invalid custom ranges empty instead of broadening to all time', () => {
    const result = build(usage([
      session({ sessionId: 'legacy', totalCost: 1, inputTokens: 10, outputTokens: 10, messageCount: 1, models: [model('gpt-5', 10, 10, 1)], dayTiming: 'legacy' }),
    ]), { datePreset: 'custom', customStartDate: '2026-02-31', customEndDate: '' });

    expect(result.dateRange.invalid).toBe(true);
    expect(result.totals.cost).toBe(0);
    expect(result.daily).toHaveLength(0);
    expect(result.sessions).toHaveLength(0);
  });

  it('fills inactive UTC calendar days for finite trend ranges', () => {
    const result = build(usage([
      session({
        sessionId: 'active',
        daily: [{ date: '2026-09-05', inputTokens: 10, outputTokens: 10, cacheCreationTokens: 0, cacheReadTokens: 0, totalCost: 0.2, messageCount: 1, models: [model('gpt-5', 10, 10, 0.2)] }],
      }),
    ]), { datePreset: 'custom', customStartDate: '2026-09-05', customEndDate: '2026-09-07' });

    expect(result.daily.map(day => day.date)).toEqual(['2026-09-05', '2026-09-06', '2026-09-07']);
    expect(result.daily.map(day => day.cost)).toEqual([0.2, 0, 0]);
  });

  it('caps long custom ranges at 366 calendar points', () => {
    const result = build(usage([]), { datePreset: 'custom', customStartDate: '2025-01-01', customEndDate: '2026-09-07' });

    expect(result.dateRange.capped).toBe(true);
    expect(result.daily).toHaveLength(366);
    expect(result.dateRange.endDate).toBe('2026-01-01');
  });
});
