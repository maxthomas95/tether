import { describe, expect, it } from 'vitest';
import { parseGrokQuota } from './quota';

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
  });

  it('rejects malformed output', () => {
    expect(parseGrokQuota('not json')).toBeNull();
    expect(parseGrokQuota('{"plan":"Premium"}')).toBeNull();
  });
});
