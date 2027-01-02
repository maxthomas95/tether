import { expect, it } from 'vitest';
import type { QuotaInfo } from '../../shared/types';
import { summarizeQuota } from './quota-summary';

const quota = (over: Partial<QuotaInfo> = {}): QuotaInfo => ({
  fiveHour: { utilization: 10, resetsAt: 'five' }, sevenDay: { utilization: 20, resetsAt: 'seven' }, scoped: [],
  subscriptionType: 'max', rateLimitTier: null, lastUpdated: '', error: null, codex: null, ...over,
} as QuotaInfo);

it('shows the limit that runs out first', () => {
  expect(summarizeQuota(quota())).toEqual([{ provider: 'Claude', used: 20, resetsAt: 'seven', window: '7 days', error: null }]);
  expect(summarizeQuota(quota({ scoped: [{ label: 'Fable', utilization: 61, resetsAt: 'scoped' }] }))[0])
    .toMatchObject({ used: 61, resetsAt: 'scoped', window: 'Fable, 7 days' });
});

it('keeps a known reading next to an error, and says when there is none', () => {
  const unknown = { utilization: null, resetsAt: null };
  expect(summarizeQuota(quota({ error: 'offline' }))[0]).toMatchObject({ used: 20, error: 'offline' });
  expect(summarizeQuota(quota({ fiveHour: unknown, sevenDay: unknown, error: 'offline' }))).toEqual([
    { provider: 'Claude', used: null, resetsAt: null, window: '', error: 'offline' },
  ]);
  expect(summarizeQuota(quota({ fiveHour: unknown, sevenDay: unknown }))).toEqual([]);
});

it('adds Codex from its legacy windows', () => {
  const codex = { primary: { usedPercent: 5, resetAt: 'p' }, secondary: { usedPercent: 70, resetAt: 's' }, error: null } as unknown as QuotaInfo['codex'];
  expect(summarizeQuota(quota({ codex }))[1]).toEqual({ provider: 'Codex', used: 70, resetsAt: 's', window: 'Secondary', error: null });
});
