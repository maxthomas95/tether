import { describe, expect, it } from 'vitest';
import { parseAntigravityQuotaJson } from './quota';

const SAMPLE = JSON.stringify({
  conversation_id: '',
  status: 'SUCCESS',
  command: {
    name: 'usage',
    data: {
      groups: [
        {
          name: 'Gemini Models',
          buckets: [
            { id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.9816, reset_time: '2027-01-09T05:24:23Z' },
            { id: 'gemini-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 0.9465, reset_time: '2027-01-02T10:24:23Z' },
          ],
        },
        {
          name: 'Claude and GPT models',
          buckets: [
            { id: '3p-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 1 },
            { id: '3p-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 0.5, reset_time: '2027-01-02T09:00:00Z' },
          ],
        },
      ],
    },
  },
});

describe('parseAntigravityQuotaJson', () => {
  it('parses remaining fractions into used percentages per group and window', () => {
    const quota = parseAntigravityQuotaJson(SAMPLE, '2027-01-02T05:30:00.000Z');
    expect(quota).toEqual({
      lastUpdated: '2027-01-02T05:30:00.000Z',
      error: null,
      buckets: [
        { id: 'gemini-weekly', group: 'Gemini Models', window: '7d', usedPercent: 1.8, resetsAt: '2027-01-09T05:24:23Z' },
        { id: 'gemini-5h', group: 'Gemini Models', window: '5h', usedPercent: 5.4, resetsAt: '2027-01-02T10:24:23Z' },
        { id: '3p-weekly', group: 'Claude and GPT models', window: '7d', usedPercent: 0, resetsAt: null },
        { id: '3p-5h', group: 'Claude and GPT models', window: '5h', usedPercent: 50, resetsAt: '2027-01-02T09:00:00Z' },
      ],
    });
  });

  it('returns null for malformed JSON, failed status, or empty buckets', () => {
    expect(parseAntigravityQuotaJson('not json')).toBeNull();
    expect(parseAntigravityQuotaJson(JSON.stringify({ status: 'ERROR' }))).toBeNull();
    expect(parseAntigravityQuotaJson(JSON.stringify({ status: 'SUCCESS', command: { data: { groups: [] } } }))).toBeNull();
  });
});
