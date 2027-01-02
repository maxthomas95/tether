import type { GrokQuota } from '../../shared/types';
import { runCliMetadata } from '../cli/metadata-command';

/**
 * Grok's supported plan-usage command. `grok usage --json` talks to the local
 * background service and does not read session transcripts.
 */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function parseGrokQuota(raw: string, observedAt = new Date().toISOString()): GrokQuota | null {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  const record = asRecord(parsed);
  if (!record || typeof record.status !== 'string') return null;
  if (record.status !== 'ok') {
    return {
      plan: null,
      period: null,
      usedPercent: null,
      resetsAt: null,
      lastUpdated: observedAt,
      error: grokQuotaStatusMessage(record.status),
    };
  }
  const used = typeof record.usedPercent === 'number' && Number.isFinite(record.usedPercent) ? record.usedPercent : null;
  return {
    plan: typeof record.plan === 'string' ? record.plan : null,
    period: record.period === 'weekly' || record.period === 'monthly' ? record.period : null,
    usedPercent: used,
    resetsAt: typeof record.resetsAt === 'string' ? record.resetsAt : null,
    lastUpdated: observedAt,
    error: null,
  };
}

function grokQuotaStatusMessage(status: string): string {
  switch (status) {
    case 'managedByTeam': return 'Usage limits are managed by your team.';
    case 'apiKey': return 'API-key logins do not report a plan limit.';
    case 'modelEndpoint': return 'This Grok login uses a custom model endpoint.';
    case 'selfMetered': return 'Usage limits are managed by your team.';
    case 'noBillingData': return 'Grok has no plan usage to report.';
    default: return 'Grok quota is unavailable.';
  }
}

export async function readGrokQuota(): Promise<GrokQuota | null> {
  const result = await runCliMetadata('grok', ['usage', '--json'], { timeoutMs: 8_000, maxBytes: 64 * 1024 });
  if (!result.ok) {
    return result.reason === 'unavailable' ? null : {
      plan: null, period: null, usedPercent: null, resetsAt: null,
      lastUpdated: null, error: 'Grok quota is unavailable. Open Grok to check your sign-in.',
    };
  }
  return parseGrokQuota(result.stdout);
}
