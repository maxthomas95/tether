import type { EnvironmentInfo, PricingHealth, SessionInfo, SessionUsage } from '../../shared/types';
import { describePricingHealth, type PricingHealthNotice } from './usage-explorer';

export type CodexActivityPhase =
  | 'running'
  | 'permission'
  | 'compacting'
  | 'complete'
  | 'interrupted';

export interface CodexSessionActivity {
  lastHookAt: string | null;
  phase: CodexActivityPhase;
  activeSubagentIds: string[];
  compactionCount: number;
  observedModel?: string;
  modelObservedAt?: string;
}

export type InspectableSession = SessionInfo & {
  launchProfileName?: string;
  codexLaunch?: {
    model?: string;
    reasoningEffort?: string;
    profile?: string;
  };
  activity?: CodexSessionActivity;
};

export type HookHealthStatus = 'estimated' | 'not-applicable' | 'disabled' | 'remote-unavailable' | 'no-events' | 'events';

export interface InspectorConfig {
  cliHooksEnabled: boolean;
  codexLifecycleHooksEnabled: boolean;
}

interface InspectorRow {
  label: string;
  value: string;
  muted?: boolean;
}

export interface InspectorViewModel {
  stripModel: string | null;
  costLabel: string;
  costSourceLabel: string;
  messageLabel: string;
  usageAvailable: boolean;
  collectionUnavailable: boolean;
  pricingNotice: PricingHealthNotice | null;
  sections: Array<{ title: string; rows: InspectorRow[] }>;
}

export function shortenModel(model: string): string {
  return model.startsWith('claude-') ? model.slice('claude-'.length) : model;
}

export function formatCost(cost: number | null | undefined): string {
  if (cost === null || cost === undefined || !Number.isFinite(cost) || cost < 0) return 'Unknown';
  if (cost === 0) return '$0.00';
  if (cost < 0.01) return '<$0.01';
  if (cost >= 1000) return `$${(cost / 1000).toFixed(1)}k`;
  return `$${cost.toFixed(2)}`;
}

export function formatTokens(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n) || n < 0) return 'Unknown';
  if (n === 0) return '0';
  if (n < 1000) return n.toString();
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

export function latestModel(usage: SessionUsage | null, session?: InspectableSession): string | null {
  const usageModel = usage?.currentModel ?? null;
  const activityModel = session?.activity?.observedModel ?? null;
  if (usageModel && activityModel && usage?.observedAt && session?.activity?.lastHookAt) {
    return timestampMs(session.activity.modelObservedAt ?? session.activity.lastHookAt) > timestampMs(usage.observedAt) ? activityModel : usageModel;
  }
  return usageModel ?? activityModel;
}

export function usageModel(usage: SessionUsage | null): string | null {
  if (!usage || usage.models.length === 0) return null;
  if (usage.models.length === 1) return usage.models[0].model;
  let best = usage.models[0];
  for (const model of usage.models) {
    if (model.cost > best.cost) best = model;
  }
  return best.model;
}

export function describeHookHealth(
  session: InspectableSession | undefined,
  environment: EnvironmentInfo | undefined,
  config: InspectorConfig,
): HookHealthStatus {
  const cliTool = session?.cliTool ?? 'claude';
  if (session?.state === 'dead' || session?.state === 'stopped') return 'not-applicable';
  if (session?.statusSource === 'reported') return 'events';
  if (cliTool === 'claude' && session?.statusSource) return session.statusSource === 'hook' ? 'events' : 'estimated';
  if (cliTool !== 'codex') return 'not-applicable';
  if (!config.cliHooksEnabled || !config.codexLifecycleHooksEnabled) return 'disabled';
  if (environment && environment.type !== 'local') return 'remote-unavailable';
  return session?.activity?.lastHookAt ? 'events' : 'no-events';
}

function resumeDescription(session?: InspectableSession): string {
  if (session?.resumeOutcome === 'requested') return 'Requested (remote history unverified)';
  if (session?.resumeOutcome === 'fresh') return 'Started fresh (history unavailable)';
  return session?.resumed ? 'Yes' : 'No';
}

function statusDescription(session?: InspectableSession): string {
  if (session?.state === 'dead' || session?.state === 'stopped') return 'Process exit';
  if (session?.statusSource === 'reported') return 'Reported by the CLI';
  return session?.statusSource === 'hook' ? 'CLI hook' : 'Estimated from terminal activity';
}

function tokenRow(label: string, count: number | null | undefined, unit = ''): InspectorRow {
  return { label, value: formatTokens(count) + unit, muted: count === null || count === undefined };
}

function messageCountLabel(count: number | null): string {
  if (count === null) return 'Unknown msgs';
  return `${count} ${count === 1 ? 'msg' : 'msgs'}`;
}

function costDescription(usage: SessionUsage | null, cliReported: boolean) {
  if (cliReported) {
    return { costSourceLabel: 'CLI reported', costBasis: 'CLI reported; not a subscription invoice' };
  }
  const approximate = usage?.models?.filter(model => model.pricingBasis === 'approximate' || model.pricingBasis === 'unpriced');
  if (approximate?.length) {
    return {
      costSourceLabel: 'API equivalent (approx. pricing)',
      costBasis: `API-equivalent estimate; approximate or unpriced models: ${approximate.map(model => model.model).join(', ')}; not a subscription invoice`,
    };
  }
  return { costSourceLabel: 'API equivalent', costBasis: 'API-equivalent estimate; not a subscription invoice' };
}

function pricingListRows(
  pricingNotice: PricingHealthNotice | null,
  pricingHealth: PricingHealth | undefined,
  cliReported: boolean,
): InspectorRow[] {
  if (pricingNotice) return [{ label: 'API Price List', value: pricingNotice.message }];
  if (!cliReported && pricingHealth?.checkedAt) {
    return [{ label: 'API Price List', value: `Current (checked ${pricingHealth.checkedAt.slice(0, 10)})` }];
  }
  return [];
}

function activityRows(activity: CodexSessionActivity | undefined, hookHealth: HookHealthStatus): InspectorRow[] {
  return [
    { label: 'Hook Health', value: hookHealthLabel(hookHealth) },
    { label: 'Activity Phase', value: activity?.phase ?? 'Unknown', muted: !activity?.phase },
    { label: 'Last Hook Event', value: formatTimestamp(activity?.lastHookAt), muted: !activity?.lastHookAt },
    { label: 'Active Subagents', value: activity ? String(activity.activeSubagentIds.length) : 'Unknown', muted: !activity },
    { label: 'Compactions', value: activity ? String(activity.compactionCount) : 'Unknown', muted: !activity },
    { label: 'Observed Activity Model', value: activity?.observedModel ? shortenModel(activity.observedModel) : 'Unknown', muted: !activity?.observedModel },
  ];
}

export function buildInspectorViewModel(args: {
  nativeSessionId?: string;
  tetherSessionId?: string | null;
  session?: InspectableSession;
  environment?: EnvironmentInfo;
  remoteStatus?: NonNullable<SessionInfo['remoteUsageStatus']>;
  usage: SessionUsage | null;
  pricingHealth?: PricingHealth;
  config: InspectorConfig;
}): InspectorViewModel {
  const { nativeSessionId, tetherSessionId, session, environment, pricingHealth, config } = args;
  const remoteStatus = args.remoteStatus ?? session?.remoteUsageStatus;
  const collectionUnavailable = args.usage?.collectionStatus === 'unavailable' || remoteStatus === 'unavailable';
  const usage = args.usage?.collectionStatus === 'unavailable' && !args.usage.observedAt ? null : args.usage;
  const usageAvailable = usage !== null;
  const messageCount = usage?.messageCount ?? null;
  const costLabel = usageAvailable ? formatCost(usage.totalCost) : 'Unknown';
  const cliReported = args.usage?.costSource === 'reported';
  const { costSourceLabel, costBasis } = costDescription(usage, cliReported);
  const pricingNotice = cliReported ? null : describePricingHealth(pricingHealth, pricingHealth?.checkedAt, Date.now());
  const cliTool = session?.cliTool ?? args.usage?.cliTool ?? 'claude';
  const isCodex = cliTool === 'codex';
  const launchProfile = session?.launchProfileName ?? 'Default';
  const model = isCodex ? latestModel(usage, session) : usageModel(usage);
  const stripModel = model ? shortenModel(model) : null;
  const fallbackEnvironment = session?.environmentId ? 'Unknown environment' : 'Local';
  const overview: InspectorRow[] = [
    { label: 'CLI', value: cliTool },
    { label: 'Project', value: session?.workingDir ?? 'Unknown', muted: !session?.workingDir },
    { label: 'Environment', value: environment ? `${environment.name} (${environment.type})` : fallbackEnvironment },
    { label: isCodex ? 'Latest Observed Model' : 'Usage Model', value: stripModel ?? 'Unknown', muted: !stripModel },
    { label: 'Resumed', value: resumeDescription(session) },
    { label: 'Tether Launch Profile', value: launchProfile },
    { label: 'Status source', value: statusDescription(session) },
    { label: 'Native ID', value: nativeSessionId ?? 'Unknown', muted: !nativeSessionId },
    { label: 'Tether ID', value: tetherSessionId ?? session?.id ?? 'Unknown', muted: !(tetherSessionId ?? session?.id) },
  ];

  const sections: InspectorViewModel['sections'] = [{ title: 'Overview', rows: overview }];
  if (isCodex) {
    const hookHealth = describeHookHealth(session, environment, config);
    const context: InspectorRow[] = [
      { label: 'Native Codex Profile', value: session?.codexLaunch?.profile ?? 'Unknown', muted: !session?.codexLaunch?.profile },
      { label: 'Requested Launch Model', value: session?.codexLaunch?.model ?? 'Unknown', muted: !session?.codexLaunch?.model },
      { label: 'Requested Launch Reasoning', value: session?.codexLaunch?.reasoningEffort ?? 'Unknown', muted: !session?.codexLaunch?.reasoningEffort },
      { label: 'Observed Reasoning Effort', value: usage?.currentReasoningEffort ?? 'Unknown', muted: !usage?.currentReasoningEffort },
      tokenRow('Last Request Size', usage?.contextUsedTokens, ' tokens'),
      { label: 'Context Note', value: 'Last reported request size; not live remaining context' },
      tokenRow('Context Window', usage?.contextWindowTokens, ' tokens'),
      { label: 'Metadata Observed', value: formatTimestamp(usage?.observedAt), muted: !usage?.observedAt },
    ];
    sections.push(
      { title: 'Model and context', rows: context },
      { title: 'Activity', rows: activityRows(session?.activity, hookHealth) },
    );
  }

  const totals: InspectorRow[] = [
    { label: 'Usage Tracking', value: usageTrackingLabel(collectionUnavailable, usageAvailable, remoteStatus, environment), muted: !usageAvailable || collectionUnavailable },
    ...pricingListRows(pricingNotice, pricingHealth, cliReported),
    { label: 'Cost', value: costLabel, muted: !usageAvailable },
    { label: 'Cost Basis', value: costBasis },
    { label: 'Messages', value: messageCount === null ? 'Unknown' : String(messageCount), muted: messageCount === null },
    tokenRow('Input Tokens', usage?.inputTokens),
    tokenRow('Output Tokens', usage?.outputTokens),
    tokenRow('Reasoning Tokens', usage?.reasoningTokens),
    tokenRow('Cache Created', usage?.cacheCreationTokens),
    tokenRow('Cache Read', usage?.cacheReadTokens),
  ];
  sections.push({ title: 'Usage', rows: totals });

  return {
    stripModel,
    costLabel,
    costSourceLabel,
    messageLabel: messageCountLabel(messageCount),
    usageAvailable,
    collectionUnavailable,
    pricingNotice,
    sections,
  };
}

export function hookHealthLabel(status: HookHealthStatus): string {
  switch (status) {
    case 'estimated':
      return 'Estimated status';
    case 'not-applicable':
      return 'Not applicable';
    case 'disabled':
      return 'Disabled by settings';
    case 'remote-unavailable':
      return 'Unavailable for remote sessions';
    case 'events':
      return 'Receiving events';
    case 'no-events':
      return 'No lifecycle events yet';
  }
}

function timestampMs(value: string): number {
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

function usageAvailabilityLabel(environment: EnvironmentInfo | undefined): string {
  if (environment && environment.type !== 'local') return 'Unavailable for remote metadata';
  return 'No local usage metadata yet';
}

function usageTrackingLabel(
  collectionUnavailable: boolean,
  usageAvailable: boolean,
  remoteStatus: SessionInfo['remoteUsageStatus'],
  environment: EnvironmentInfo | undefined,
): string {
  if (collectionUnavailable) {
    if (!usageAvailable) return 'Unavailable; retrying';
    if (remoteStatus === 'unavailable') return 'Last collected remote totals; retrying';
    return 'Last collected totals; retrying';
  }
  if (usageAvailable) return 'Available';
  if (remoteStatus === 'pending') return 'Waiting for remote usage';
  return usageAvailabilityLabel(environment);
}

function formatTimestamp(value: string | null | undefined): string {
  if (!value) return 'Unknown';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}
