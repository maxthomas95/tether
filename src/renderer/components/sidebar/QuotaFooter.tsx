import React, { useEffect, useRef, useState } from 'react';
import { useQuota } from '../../hooks/useQuota';
import { summarizeQuota, type QuotaSummary } from '../../utils/quota-summary';
import { codexQuotaWarnings, highestCodexUsedPercent, quotaWindowLabel } from '../../utils/codex-quota';
import type { ConfirmOptions } from '../ConfirmDialog';
import type { AntigravityQuota, AntigravityQuotaBucket, GrokQuota } from '../../../shared/types';
import type { CodexResetOutcome } from '../../../shared/codex-types';

/** Usage below this level makes the confirm dialog warn that a reset may be wasted. */
const RESET_WORTHWHILE_PERCENT = 80;

function formatExpiryDate(iso: string): string {
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatResetTime(iso: string | null): string {
  if (!iso) return '';
  const delta = new Date(iso).getTime() - Date.now();
  if (delta <= 0) return 'now';
  const minutes = Math.floor(delta / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainMin = minutes % 60;
  if (hours < 24) return `${hours}h ${remainMin}m`;
  const days = Math.floor(hours / 24);
  const remainHrs = hours % 24;
  return `${days}d ${remainHrs}h`;
}

/** Color class based on how much remains (high remaining = green). */
function remainingBarClass(remaining: number): string {
  if (remaining < 20) return 'quota-bar-fill--crit';
  if (remaining < 50) return 'quota-bar-fill--warn';
  return 'quota-bar-fill--ok';
}

interface QuotaBarProps {
  label: string;
  used: number | null;
  resetsAt: string | null;
}

function QuotaBar({ label, used, resetsAt }: Readonly<QuotaBarProps>) {
  if (used === null) return null;
  const remaining = Math.max(0, Math.round(100 - used));
  const reset = resetsAt ? formatResetTime(resetsAt) : '';
  const resetHint = reset ? ` · resets in ${reset}` : '';
  return (
    <div className="quota-row" title={`${Math.round(used)}% used · ${remaining}% left${resetHint}`}>
      <span className="quota-label" title={label}>{label}</span>
      <div className="quota-bar-track">
        <div
          className={`quota-bar-fill ${remainingBarClass(remaining)}`}
          style={{ width: `${remaining}%` }}
        />
      </div>
      <span className="quota-pct">{remaining}% left</span>
      {reset && <span className="quota-reset">{reset}</span>}
    </div>
  );
}

function SummaryRow({ summary }: Readonly<{ summary: QuotaSummary }>) {
  const { provider, used, resetsAt, window, error } = summary;
  if (used === null) {
    return (
      <span className="quota-summary-row" title={error ?? undefined}>
        <span className="quota-summary-provider">{provider}</span><span className="quota-summary-text">Unavailable</span>
      </span>
    );
  }
  const remaining = Math.max(0, Math.round(100 - used));
  const reset = resetsAt ? formatResetTime(resetsAt) : '';
  return (
    <span className="quota-summary-row" title={`${window}: ${remaining}% left${reset && `, resets in ${reset}`}${error ? `. ${error}` : ''}`}>
      <span className="quota-summary-provider">{provider}</span>
      <span className="quota-bar-track"><span className={`quota-bar-fill ${remainingBarClass(remaining)}`} style={{ width: `${remaining}%` }} /></span>
      <span className="quota-summary-text">{remaining}% left{reset && <span className="quota-summary-reset"> · {reset}</span>}</span>
    </span>
  );
}

function GrokQuotaSection({ quota }: Readonly<{ quota: GrokQuota }>) {
  return (
    <div className="quota-section">
      <div className="quota-section-header">
        <span className="quota-provider">Grok</span>
        {quota.plan && <span className="quota-plan">{quota.plan}</span>}
      </div>
      <QuotaBar
        label={quota.period === 'monthly' ? 'Month' : 'Week'}
        used={quota.usedPercent}
        resetsAt={quota.resetsAt}
      />
      {quota.lastUpdated && <div className="quota-plan">
        {quota.error ? 'Last known quota' : 'Updated'} {new Date(quota.lastUpdated).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
      </div>}
      {quota.error && <div className="quota-error">{quota.error}</div>}
    </div>
  );
}

function AntigravityQuotaSection({ quota }: Readonly<{ quota: AntigravityQuota }>) {
  const groups = new Map<string, AntigravityQuotaBucket[]>();
  for (const bucket of quota.buckets) {
    const list = groups.get(bucket.group);
    if (list) list.push(bucket);
    else groups.set(bucket.group, [bucket]);
  }
  const groupEntries = [...groups.entries()];
  return (
    <div className="quota-section">
      <div className="quota-section-header">
        <span className="quota-provider">Antigravity</span>
      </div>
      {groupEntries.map(([groupName, buckets]) => (
        <React.Fragment key={groupName}>
          {groupEntries.length > 1 && <span className="quota-plan">{groupName}</span>}
          {buckets.map(bucket => (
            <QuotaBar key={bucket.id} label={bucket.window} used={bucket.usedPercent} resetsAt={bucket.resetsAt} />
          ))}
        </React.Fragment>
      ))}
      {quota.lastUpdated && <div className="quota-plan">
        {quota.error ? 'Last known quota' : 'Updated'} {new Date(quota.lastUpdated).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
      </div>}
      {quota.error && <div className="quota-error">{quota.error}</div>}
    </div>
  );
}

interface QuotaFooterProps {
  /** Show every limit instead of one line per provider. */
  expanded?: boolean;
  onToggleExpanded?: () => void;
  onQuotaLow?: (message: string) => void;
  /** Enables the "Use reset" action; the redemption is always confirmed first. */
  confirm?: (options: ConfirmOptions) => Promise<{ confirmed: boolean }>;
  onCodexReset?: (outcome: CodexResetOutcome) => void;
}

export function QuotaFooter({ expanded = true, onToggleExpanded, onQuotaLow, confirm, onCodexReset }: QuotaFooterProps = {}) {
  const { quota, refresh, enabled } = useQuota();
  const [redeeming, setRedeeming] = useState(false);
  const [warningThreshold, setWarningThreshold] = useState(0);
  const warned = useRef(new Set<string>());

  useEffect(() => {
    let active = true;
    const readThreshold = () => {
      window.electronAPI.config.get('codexQuotaWarningPercent').then(value => {
        if (active) setWarningThreshold(Number(value) || 0);
      }).catch(() => {});
    };
    readThreshold();
    window.addEventListener('tether:settings-changed', readThreshold);
    return () => { active = false; window.removeEventListener('tether:settings-changed', readThreshold); };
  }, []);

  useEffect(() => {
    if (!enabled || !onQuotaLow) return;
    const due = codexQuotaWarnings(quota?.codex, warningThreshold).filter(row => !warned.current.has(row.key));
    if (!due.length) return;
    let active = true;
    window.electronAPI.config.get('codexQuotaLastWarnings').then(async raw => {
      if (!active) return;
      let previous: string[] = [];
      try {
        const parsed: unknown = JSON.parse(raw || '[]');
        if (Array.isArray(parsed)) previous = parsed.filter((key): key is string => typeof key === 'string').slice(-64);
      } catch { /* An invalid marker must not prevent future warnings. */ }
      const keys = new Set(previous);
      for (const warning of due) {
        if (keys.has(warning.key) || warned.current.has(warning.key)) continue;
        warned.current.add(warning.key);
        keys.add(warning.key);
        onQuotaLow(warning.message);
      }
      await window.electronAPI.config.set('codexQuotaLastWarnings', JSON.stringify([...keys].slice(-64)));
    }).catch(() => {});
    return () => { active = false; };
  }, [enabled, quota?.codex, warningThreshold, onQuotaLow]);

  if (!enabled || !quota) return null;

  const resetCredits = quota.codex?.resetCredits ?? null;

  const redeemCodexReset = async () => {
    if (!confirm || redeeming || !resetCredits?.availableCount) return;
    const count = resetCredits.availableCount;
    const highest = highestCodexUsedPercent(quota.codex);
    const parts = [`Use 1 of your ${count} free Codex reset${count === 1 ? '' : 's'} now? Codex restores your rate limits right away, and this cannot be undone.`];
    if (highest !== null && highest < RESET_WORTHWHILE_PERCENT) {
      parts.push(`Your Codex limits are only ${Math.round(highest)}% used, so you may be wasting it.`);
    }
    if (resetCredits.soonestExpiresAt) parts.push(`The soonest reset expires ${formatExpiryDate(resetCredits.soonestExpiresAt)}.`);
    const { confirmed } = await confirm({ title: 'Use a Codex reset?', message: parts.join(' '), confirmLabel: 'Use reset', danger: true });
    if (!confirmed) return;
    setRedeeming(true);
    try {
      const result = await window.electronAPI.quota.redeemCodexReset();
      onCodexReset?.(result.outcome);
    } catch {
      onCodexReset?.('unknown');
    } finally {
      setRedeeming(false);
    }
  };

  const hasClaudeData = quota.fiveHour.utilization !== null || quota.sevenDay.utilization !== null
    || !!quota.scoped?.some(window => window.utilization !== null);
  const hasCodexData = quota.codex != null && (quota.codex.primary.usedPercent !== null
    || quota.codex.secondary.usedPercent !== null
    || !!quota.codex.buckets?.some(bucket => bucket.primary?.usedPercent != null || bucket.secondary?.usedPercent != null));
  const hasAntigravityData = quota.antigravity != null
    && quota.antigravity.buckets.some(bucket => bucket.usedPercent !== null);

  // Show section when we have data OR an error (so errors aren't silently swallowed)
  const showClaude = hasClaudeData || quota.error !== null;
  const showCodex = quota.codex != null && (hasCodexData || quota.codex.error !== null);
  const showAntigravity = quota.antigravity != null && (hasAntigravityData || quota.antigravity.error !== null);
  const showGrok = quota.grok != null && (quota.grok.usedPercent !== null || quota.grok.error !== null);

  if (!showClaude && !showCodex && !showAntigravity && !showGrok) return null;

  return (
    <div className="quota-footer">
      {onToggleExpanded && (
        <button type="button" className="quota-summary" aria-expanded={expanded} aria-label={expanded ? 'Hide usage limits' : 'Show all usage limits'}
          onClick={() => { if (!expanded) refresh(); onToggleExpanded(); }}>
          {summarizeQuota(quota).map(summary => <SummaryRow key={summary.provider} summary={summary} />)}
        </button>
      )}
      {expanded && <div className="quota-details">
      {/* Claude quota */}
      {showClaude && (
        <div className="quota-section">
          <div className="quota-section-header">
            <span className="quota-provider">Claude</span>
            {quota.subscriptionType && (
              <span className="quota-plan">{quota.subscriptionType}</span>
            )}
          </div>
          <QuotaBar label="5h" used={quota.fiveHour.utilization} resetsAt={quota.fiveHour.resetsAt} />
          <QuotaBar label="7d" used={quota.sevenDay.utilization} resetsAt={quota.sevenDay.resetsAt} />
          {quota.scoped?.filter(window => window.utilization !== null).map(window => (
            <React.Fragment key={window.label}>
              <span className="quota-plan">{window.label}</span>
              <QuotaBar label="7d" used={window.utilization} resetsAt={window.resetsAt} />
            </React.Fragment>
          ))}
          {quota.error && <div className="quota-error">{quota.error}</div>}
        </div>
      )}

      {/* Codex quota */}
      {showCodex && quota.codex && (
        <div className="quota-section">
          <div className="quota-section-header">
            <span className="quota-provider">Codex</span>
            {quota.codex.planType && (
              <span className="quota-plan">{quota.codex.planType}</span>
            )}
          </div>
          {quota.codex.buckets?.length ? quota.codex.buckets.map(bucket => (
            <React.Fragment key={bucket.id}>
              {quota.codex!.buckets!.length > 1 && <span className="quota-plan">{bucket.name}</span>}
              {bucket.primary && <QuotaBar label={quotaWindowLabel(bucket.primary.windowMinutes, 'Primary')} used={bucket.primary.usedPercent} resetsAt={bucket.primary.resetsAt} />}
              {bucket.secondary && <QuotaBar label={quotaWindowLabel(bucket.secondary.windowMinutes, 'Secondary')} used={bucket.secondary.usedPercent} resetsAt={bucket.secondary.resetsAt} />}
            </React.Fragment>
          )) : <>
            <QuotaBar label="Primary" used={quota.codex.primary.usedPercent} resetsAt={quota.codex.primary.resetAt} />
            <QuotaBar label="Secondary" used={quota.codex.secondary.usedPercent} resetsAt={quota.codex.secondary.resetAt} />
          </>}
          {resetCredits && resetCredits.availableCount > 0 && (
            <div className="quota-reset-credits">
              <span
                className="quota-reset-credits-text"
                title={resetCredits.soonestExpiresAt
                  ? `Soonest expires ${new Date(resetCredits.soonestExpiresAt).toLocaleString()}`
                  : 'Free Codex rate-limit resets'}
              >
                {resetCredits.availableCount} free reset{resetCredits.availableCount === 1 ? '' : 's'}
                {resetCredits.soonestExpiresAt && ` · expires ${formatExpiryDate(resetCredits.soonestExpiresAt)}`}
              </span>
              {confirm && (
                <button
                  type="button"
                  className="quota-reset-btn"
                  disabled={redeeming}
                  onClick={redeemCodexReset}
                >
                  {redeeming ? 'Resetting…' : 'Use reset'}
                </button>
              )}
            </div>
          )}
          {quota.codex.lastUpdated && <div className="quota-plan">
            {quota.codex.error ? 'Last known quota' : 'Updated'} {new Date(quota.codex.lastUpdated).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </div>}
          {quota.codex.error && <div className="quota-error">{quota.codex.error}</div>}
        </div>
      )}

      {/* Antigravity quota */}
      {showAntigravity && quota.antigravity && <AntigravityQuotaSection quota={quota.antigravity} />}

      {showGrok && quota.grok && <GrokQuotaSection quota={quota.grok} />}
      <button type="button" className="quota-refresh" onClick={refresh}>Refresh</button>
      </div>}
    </div>
  );
}
