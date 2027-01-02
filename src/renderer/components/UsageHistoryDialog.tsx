import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onKeyActivate, stopPropagationOnKey } from '../utils/a11y';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { formatCost, formatTokens } from '../utils/usage-format';
import {
  buildUsageExplorer,
  cacheReadRatio,
  createDefaultUsageExplorerFilters,
  describePricingHealth,
  projectDisplayName,
  type UsageDatePreset,
  type UsageExplorerFilters,
  type UsageExplorerModelRow,
  type UsageExplorerSessionRow,
  type UsageSortDirection,
  type UsageSortKey,
} from '../utils/usage-explorer';
import { CLI_TOOL_REGISTRY, type CliToolId } from '../../shared/cli-tools';
import type { EnvironmentInfo, SessionInfo, UsageInfo } from '../../shared/types';
import { Icon } from './Icon';
import '../styles/usage-explorer.css';

interface UsageHistoryDialogProps {
  isOpen: boolean;
  onClose: () => void;
}

const DATE_PRESETS: Array<{ value: UsageDatePreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
  { value: 'all', label: 'All time' },
  { value: 'custom', label: 'Custom' },
];

function cliToolName(id: CliToolId): string {
  return CLI_TOOL_REGISTRY[id]?.displayName ?? id;
}

function formatMessageCount(messages: number | null): string {
  return messages == null ? 'n/a' : messages.toString();
}

function percentDelta(current: number, previous: number): string {
  if (previous === 0) return current === 0 ? '0%' : 'new';
  const delta = ((current - previous) / previous) * 100;
  return `${delta > 0 ? '+' : ''}${delta.toFixed(0)}%`;
}

function toggleValue<T extends string>(values: T[], value: T): T[] {
  return values.includes(value) ? values.filter(item => item !== value) : [...values, value];
}

function cacheHitLabel(input: number, read: number, created: number): string {
  const ratio = cacheReadRatio(input, read, created);
  return ratio == null ? 'n/a' : `${Math.round(ratio * 100)}%`;
}

interface SummaryTileProps {
  label: string;
  value: string;
  meta: string;
}

function SummaryTile({ label, value, meta }: SummaryTileProps) {
  return (
    <div className="usage-explorer-tile">
      <div className="usage-explorer-tile__label">{label}</div>
      <div className="usage-explorer-tile__value">{value}</div>
      <div className="usage-explorer-tile__meta">{meta}</div>
    </div>
  );
}

interface FilterGroupProps {
  label: string;
  options: Array<{ value: string; label: string; title?: string }>;
  selected: string[];
  onToggle: (value: string) => void;
}

function FilterGroup({ label, options, selected, onToggle }: FilterGroupProps) {
  if (options.length === 0) return null;
  return (
    <fieldset className="usage-explorer-filter">
      <legend>{label}</legend>
      <div className="usage-explorer-filter__choices">
        {options.map(option => (
          <label key={option.value} className="usage-explorer-check" title={option.title ?? option.label}>
            <input
              type="checkbox"
              checked={selected.includes(option.value)}
              onChange={() => onToggle(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

interface SessionRowProps {
  row: UsageExplorerSessionRow;
  expanded: boolean;
  onToggle: () => void;
}

function SessionRow({ row, expanded, onToggle }: SessionRowProps) {
  const contextLabel = row.contextUsedTokens != null && row.contextWindowTokens != null
    ? `${formatTokens(row.contextUsedTokens)} / ${formatTokens(row.contextWindowTokens)}`
    : 'n/a';
  const contextTitle = row.currentModel || row.currentReasoningEffort
    ? `Latest observation${row.currentModel ? `: ${row.currentModel}` : ''}${row.currentReasoningEffort ? `, ${row.currentReasoningEffort}` : ''}`
    : 'Latest observation';
  const pricingLabel = (basis: UsageExplorerModelRow['pricingBasis']): string => {
    if (basis === 'approximate') return ' (approx.)';
    if (basis === 'unpriced') return ' (unpriced)';
    return '';
  };
  const pricingTitle = (basis: UsageExplorerModelRow['pricingBasis']): string | undefined => {
    if (basis === 'approximate') return 'Priced using an approximate API rate';
    if (basis === 'unpriced') return 'No API price was available for this model';
    return undefined;
  };
  return (
    <React.Fragment>
      <tr
        className="usage-explorer-ledger__row usage-explorer-ledger__row--expandable"
        onClick={onToggle}
        onKeyDown={onKeyActivate(onToggle)}
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
      >
        <td>
          <div className="usage-explorer-session">
            <Icon name="chevron" size={13} />
            <span title={row.label}>{row.label}</span>
            {row.approximate && <span className="usage-explorer-badge">approx</span>}
            {row.repeatedCounts && <span className="usage-explorer-badge" title="Saved by an older Tether version that counted some messages more than once. The real figure is lower.">too high</span>}
          </div>
        </td>
        <td>{cliToolName(row.cliTool)}</td>
        <td title={row.environmentLabel}>{row.environmentLabel}</td>
        <td title={row.project}>{projectDisplayName(row.project)}</td>
        <td>{row.lastDate ?? 'Unknown'}</td>
        <td className="usage-explorer-number">{formatTokens(row.tokens)}</td>
        <td className="usage-explorer-number">{formatCost(row.cost)}</td>
      </tr>
      {expanded && (
        <tr className="usage-explorer-ledger__detail">
          <td colSpan={7}>
            <div className="usage-explorer-detail-grid">
              <div>
                <span>Messages</span>
                <strong>{formatMessageCount(row.messages)}</strong>
              </div>
              <div>
                <span>Input</span>
                <strong>{formatTokens(row.inputTokens)}</strong>
              </div>
              <div>
                <span>Output</span>
                <strong>{formatTokens(row.outputTokens)}</strong>
              </div>
              <div>
                <span>Reasoning</span>
                <strong>{formatTokens(row.reasoningTokens)}</strong>
              </div>
              <div>
                <span>Cache hit</span>
                <strong>{cacheHitLabel(row.inputTokens, row.cacheReadTokens, row.cacheCreationTokens)}</strong>
              </div>
              <div>
                <span>Last request / capacity</span>
                <strong title={contextTitle}>{contextLabel}</strong>
              </div>
            </div>
            <table className="usage-explorer-model-table" aria-label="Model breakdown">
              <thead>
                <tr>
                  <th>Model</th>
                  <th>Input</th>
                  <th>Output</th>
                  <th>Cache create</th>
                  <th>Cache read</th>
                  <th>Reasoning</th>
                  <th>Cost</th>
                </tr>
              </thead>
              <tbody>
                {row.models.map(model => (
                  <tr key={model.model}>
                    <td title={pricingTitle(model.pricingBasis)}>
                      {model.model}{pricingLabel(model.pricingBasis)}
                    </td>
                    <td>{formatTokens(model.inputTokens)}</td>
                    <td>{formatTokens(model.outputTokens)}</td>
                    <td>{formatTokens(model.cacheCreationTokens)}</td>
                    <td>{formatTokens(model.cacheReadTokens)}</td>
                    <td title="Already included in output">{formatTokens(model.reasoningTokens)}</td>
                    <td>{formatCost(model.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </React.Fragment>
  );
}

export function UsageHistoryDialog({ isOpen, onClose }: UsageHistoryDialogProps) {
  useEscapeKey(onClose, isOpen);
  const dialogRef = useRef<HTMLDivElement>(null);
  const loadGeneration = useRef(0);
  useFocusTrap(dialogRef, isOpen);
  const [filters, setFilters] = useState<UsageExplorerFilters>(() => createDefaultUsageExplorerFilters());
  const [sortKey, setSortKey] = useState<UsageSortKey>('lastActivity');
  const [sortDirection, setSortDirection] = useState<UsageSortDirection>('desc');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [dialogUsage, setDialogUsage] = useState<UsageInfo | null>(null);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [environments, setEnvironments] = useState<EnvironmentInfo[]>([]);
  const [refreshingPrices, setRefreshingPrices] = useState(false);

  const handleRefreshPrices = useCallback(() => {
    if (refreshingPrices) return;
    setRefreshingPrices(true);
    void window.electronAPI.usage.refreshPrices?.()
      .then(info => { if (info) setDialogUsage(info); })
      .catch(() => {})
      .finally(() => setRefreshingPrices(false));
  }, [refreshingPrices]);

  useEffect(() => {
    const generation = ++loadGeneration.current;
    if (!isOpen) {
      setDialogUsage(null);
      setSessions([]);
      setEnvironments([]);
      return;
    }
    let active = true;
    const applyIfCurrent = <T,>(setter: (value: T) => void) => (value: T) => {
      if (active && loadGeneration.current === generation) setter(value);
    };
    window.electronAPI.environment.list().then(applyIfCurrent(setEnvironments)).catch(() => applyIfCurrent(setEnvironments)([]));
    window.electronAPI.session.list().then(applyIfCurrent(setSessions)).catch(() => applyIfCurrent(setSessions)([]));
    let streamed = false;
    const removeUsageUpdate = window.electronAPI.usage.onUpdate(info => {
      streamed = true;
      applyIfCurrent(setDialogUsage)(info);
    });
    window.electronAPI.usage.getAll().then(info => {
      if (!streamed) applyIfCurrent(setDialogUsage)(info);
    }).catch(() => null);
    return () => {
      active = false;
      removeUsageUpdate();
    };
  }, [isOpen]);

  const explorer = useMemo(() => buildUsageExplorer({
    usage: dialogUsage,
    sessions,
    environments,
    filters,
    sort: { key: sortKey, direction: sortDirection },
  }), [dialogUsage, sessions, environments, filters, sortKey, sortDirection]);

  const toggleExpanded = useCallback((key: string) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, []);

  const setDatePreset = useCallback((datePreset: UsageDatePreset) => {
    setFilters(prev => ({ ...prev, datePreset }));
  }, []);

  const setFilterList = useCallback(<T extends string,>(key: keyof Pick<UsageExplorerFilters, 'cliTools' | 'projects' | 'environments' | 'models'>, value: T) => {
    setFilters(prev => ({ ...prev, [key]: toggleValue(prev[key] as T[], value) }));
  }, []);

  const selectDay = useCallback((date: string) => {
    if (date === 'unknown') return;
    setFilters(prev => ({ ...prev, datePreset: 'custom', customStartDate: date, customEndDate: date }));
  }, []);

  const chooseSort = useCallback((key: UsageSortKey) => {
    if (sortKey === key) {
      setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
      return;
    }
    setSortKey(key);
    setSortDirection(key === 'session' ? 'asc' : 'desc');
  }, [sortKey]);

  if (!isOpen) return null;

  const maxDailyCost = Math.max(0, ...explorer.daily.map(day => day.cost));
  const tickInterval = Math.max(1, Math.ceil(explorer.daily.length / 8));
  const repeatedSessions = explorer.sessions.filter(row => row.repeatedCounts).length;
  const pricingNotice = describePricingHealth(dialogUsage?.pricingHealth, dialogUsage?.pricesCheckedAt, Date.now());
  const empty = !dialogUsage || explorer.sessions.length === 0;

  const sortHeader = (key: UsageSortKey, label: string) => {
    const active = sortKey === key;
    const direction = sortDirection === 'asc' ? 'ascending' : 'descending';
    return (
      <th aria-sort={active ? direction : undefined} className={key === 'cost' || key === 'tokens' ? 'usage-explorer-number' : undefined}>
        <button onClick={() => chooseSort(key)}>
          {label}
          {active && <Icon name="chevron" size={12} />}
        </button>
      </th>
    );
  };

  return (
    <div className="dialog-overlay" onClick={onClose} onKeyDown={onKeyActivate(onClose)} role="button" tabIndex={-1}>
      <div ref={dialogRef} className="dialog dialog--wide usage-explorer-dialog" onClick={e => e.stopPropagation()} onKeyDown={event => {
        stopPropagationOnKey(event);
        if (event.key === 'Escape') onClose();
      }} role="dialog" aria-modal="true" aria-label="Usage history" tabIndex={-1}>
        <div className="dialog-header">
          <h2 className="dialog-title">Usage history</h2>
          <div className="usage-explorer-presets" role="group" aria-label="Date range">
            {DATE_PRESETS.map(preset => (
              <button
                key={preset.value}
                className="usage-explorer-preset"
                onClick={() => setDatePreset(preset.value)}
                aria-pressed={filters.datePreset === preset.value}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <button className="dialog-close" aria-label="Close dialog" onClick={onClose}><Icon name="close" /></button>
        </div>
        <div className="dialog-body usage-explorer">
          {filters.datePreset === 'custom' && (
            <div className="usage-explorer-custom-range">
              <span>Date range (UTC)</span>
              <input
                type="date"
                value={filters.customStartDate}
                onChange={event => setFilters(prev => ({ ...prev, customStartDate: event.target.value }))}
                aria-label="Custom start date"
              />
              <span>to</span>
              <input
                type="date"
                value={filters.customEndDate}
                onChange={event => setFilters(prev => ({ ...prev, customEndDate: event.target.value }))}
                aria-label="Custom end date"
              />
            </div>
          )}

          <div className="usage-explorer-filters">
            <FilterGroup label="CLI" options={explorer.options.cliTools.map(option => ({ ...option, label: cliToolName(option.value) }))} selected={filters.cliTools} onToggle={value => setFilterList('cliTools', value as CliToolId)} />
            <FilterGroup label="Project" options={explorer.options.projects.map(option => ({ ...option, title: option.value }))} selected={filters.projects} onToggle={value => setFilterList('projects', value)} />
            <FilterGroup label="Environment" options={explorer.options.environments} selected={filters.environments} onToggle={value => setFilterList('environments', value)} />
            <FilterGroup label="Model" options={explorer.options.models} selected={filters.models} onToggle={value => setFilterList('models', value)} />
          </div>

          <div className="usage-explorer-tiles">
            <SummaryTile label={explorer.dateRange.label} value={formatCost(explorer.totals.cost)} meta={`${explorer.totals.sessions} ${explorer.totals.sessions === 1 ? 'session' : 'sessions'}, ${formatTokens(explorer.totals.tokens)} tokens`} />
            <SummaryTile label={explorer.comparison.label} value={explorer.comparison.available ? formatCost(explorer.comparison.totals.cost) : 'n/a'} meta={explorer.comparison.available ? `${percentDelta(explorer.totals.cost, explorer.comparison.totals.cost)} vs prior` : 'No finite comparison'} />
            <SummaryTile label="Messages" value={formatMessageCount(explorer.totals.messages)} meta={`${formatTokens(explorer.totals.inputTokens)} in, ${formatTokens(explorer.totals.outputTokens)} out`} />
            <SummaryTile label="Cache" value={cacheHitLabel(explorer.totals.inputTokens, explorer.totals.cacheReadTokens, explorer.totals.cacheCreationTokens)} meta={`${formatTokens(explorer.totals.cacheReadTokens)} read`} />
          </div>

          {explorer.dateRange.invalid && (
            <p className="form-hint usage-explorer-range-message">
              Enter valid custom dates as YYYY-MM-DD.
            </p>
          )}
          {explorer.dateRange.capped && (
            <p className="form-hint usage-explorer-range-message">
              Custom trend capped to 366 UTC days from the start date.
            </p>
          )}
          {explorer.includesUnknownDay && (
            <p className="form-hint usage-explorer-range-message">
              Usage with unknown dates is included in totals and omitted from the trend.
            </p>
          )}
          {repeatedSessions > 0 && (
            <p className="form-hint usage-explorer-range-message">
              {repeatedSessions} older Claude {repeatedSessions === 1 ? 'session is' : 'sessions are'} marked “too high”: an earlier Tether version counted some messages more than once. Tether recounts a session when its conversation file is available.
            </p>
          )}
          {pricingNotice && (
            <div className={`usage-explorer-health usage-explorer-health--${pricingNotice.severity}`}>
              <p className="form-hint usage-explorer-range-message">{pricingNotice.message}</p>
              <button
                type="button"
                className="form-btn"
                onClick={handleRefreshPrices}
                disabled={refreshingPrices}
              >
                {refreshingPrices ? 'Refreshing…' : 'Refresh prices'}
              </button>
            </div>
          )}

          <div className="usage-explorer-chart" role="group" aria-label="Daily usage trend">
            {explorer.daily.map((day, index) => (
              <button
                key={day.date}
                className={`usage-explorer-chart__bar ${day.approximate ? 'usage-explorer-chart__bar--approx' : ''} ${day.cost === 0 ? 'usage-explorer-chart__bar--zero' : ''}`}
                style={{ '--bar-height': `${maxDailyCost > 0 ? (day.cost / maxDailyCost) * 100 : 0}%` } as React.CSSProperties}
                onClick={() => selectDay(day.date)}
                title={`${day.date} UTC: ${formatCost(day.cost)}`}
                aria-label={`${day.date} UTC: ${formatCost(day.cost)}`}
              >
                <span />
                {index % tickInterval === 0 && <small>{day.date.slice(5)}</small>}
              </button>
            ))}
          </div>

          <div className="usage-explorer-ledger-toolbar">
            <span>{explorer.sessions.length} matching {explorer.sessions.length === 1 ? 'session' : 'sessions'}</span>
            <button className="form-btn" onClick={() => setFilters(createDefaultUsageExplorerFilters())}>Reset filters</button>
          </div>

          <div className="usage-explorer-table-wrap">
            {empty ? (
              <p className="form-hint usage-explorer-empty">
                No usage matches these filters. Start a Claude, Codex, Antigravity, or OpenCode session to populate this view.
              </p>
            ) : (
              <table className="usage-explorer-ledger">
                <thead>
                  <tr>
                    {sortHeader('session', 'Session')}
                    <th>CLI</th>
                    <th>Environment</th>
                    <th>Project</th>
                    {sortHeader('lastActivity', 'Last')}
                    {sortHeader('tokens', 'Tokens')}
                    {sortHeader('cost', 'Cost')}
                  </tr>
                </thead>
                <tbody>
                  {explorer.sessions.map(row => (
                    <SessionRow
                      key={row.sessionId}
                      row={row}
                      expanded={expanded.has(row.sessionId)}
                      onToggle={() => toggleExpanded(row.sessionId)}
                    />
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
        <div className="dialog-footer dialog-footer--hint">
          <p className="form-hint">
            Costs use API estimates or CLI reports and may differ from subscription bills. Output totals include reasoning tokens.
          </p>
          <button className="form-btn" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
