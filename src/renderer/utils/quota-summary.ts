import type { QuotaInfo } from '../../shared/types';
import { quotaWindowLabel } from './codex-quota';

/** One provider in the collapsed usage block: the limit that runs out first. */
export interface QuotaSummary {
  provider: string;
  /** Percent of the tightest limit already used, or null when nothing is known. */
  used: number | null;
  resetsAt: string | null;
  window: string;
  error: string | null;
}

interface Limit { window: string; used: number | null | undefined; resetsAt: string | null }

function summarize(provider: string, limits: Limit[], error: string | null): QuotaSummary[] {
  const known = limits.filter((limit): limit is Limit & { used: number } => typeof limit.used === 'number');
  if (known.length === 0) return error ? [{ provider, used: null, resetsAt: null, window: '', error }] : [];
  const tightest = known.reduce((a, b) => b.used > a.used ? b : a);
  return [{ provider, error, ...tightest }];
}

export function summarizeQuota(quota: QuotaInfo): QuotaSummary[] {
  const claude = summarize('Claude', [
    { window: '5 hours', used: quota.fiveHour.utilization, resetsAt: quota.fiveHour.resetsAt },
    { window: '7 days', used: quota.sevenDay.utilization, resetsAt: quota.sevenDay.resetsAt },
    ...(quota.scoped ?? []).map(scope => ({ window: `${scope.label}, 7 days`, used: scope.utilization, resetsAt: scope.resetsAt })),
  ], quota.error);
  const out = [...claude];
  const { codex, antigravity } = quota;
  if (codex) {
    const limits: Limit[] = codex.buckets?.length
      ? codex.buckets.flatMap(bucket => [[bucket.primary, 'Primary'], [bucket.secondary, 'Secondary']] as const)
        .flatMap(([limit, name]) => limit ? [{ window: quotaWindowLabel(limit.windowMinutes, name), used: limit.usedPercent, resetsAt: limit.resetsAt }] : [])
      : [
        { window: 'Primary', used: codex.primary.usedPercent, resetsAt: codex.primary.resetAt },
        { window: 'Secondary', used: codex.secondary.usedPercent, resetsAt: codex.secondary.resetAt },
      ];
    out.push(...summarize('Codex', limits, codex.error));
  }
  if (antigravity) {
    const limits: Limit[] = antigravity.buckets.map(bucket => ({
      window: `${bucket.group}, ${bucket.window}`,
      used: bucket.usedPercent,
      resetsAt: bucket.resetsAt,
    }));
    out.push(...summarize('Antigravity', limits, antigravity.error));
  }
  out.push(...summarizeGrok(quota));
  return out;
}

function grokPeriodLabel(period: 'weekly' | 'monthly' | null): string {
  if (period === 'monthly') return 'Monthly';
  if (period === 'weekly') return 'Weekly';
  return '';
}

function summarizeGrok(quota: QuotaInfo): QuotaSummary[] {
  const grok = quota.grok;
  if (!grok) return [];
  const window = grokPeriodLabel(grok.period);
  return summarize('Grok', [{ window, used: grok.usedPercent, resetsAt: grok.resetsAt }], grok.error);
}
