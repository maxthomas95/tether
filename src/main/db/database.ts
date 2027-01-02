import { app } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { atomicWriteFileSync, cleanupOrphanTmp } from './atomic-write';
import { getUsageCachePath, loadAndMigrateUsageCache, writeUsageCacheFile } from './usage-cache';
import { migrateStoredCredentials } from './credential-migration';
import { createLogger } from '../logger';
import type { CliToolId } from '../../shared/cli-tools';
import type { RepoGroupPref, SessionOrderPref, SavedWorkspace } from '../../shared/types';
import type { KeybindingAction, Chord } from '../../shared/keybindings';
import type { WorkspaceRecipe } from '../../shared/workspace-recipes';
import { normalizeWorkspaceRecipes } from '../workspace-recipes/normalize';
import type { ProjectLaunch } from '../../shared/project-launches';
import type { EnvironmentColor } from '../../shared/environment-colors';
import { normalizeProjectLaunches } from '../session/project-launches-normalize';
import type { AlwaysOnSession } from '../../shared/always-on';
import { normalizeAlwaysOnSessions } from '../always-on/normalize';
import { isNextVersion } from '../../shared/update-channel';

const log = createLogger('database');

export type { SavedSession, SavedWorkspace } from '../../shared/types';

export interface GitProviderRow {
  id: string;
  name: string;
  type: 'gitea' | 'ado' | 'github';
  baseUrl: string;
  organization: string | null;
  /** ADO only: pre-fills the project picker when creating a new repo. */
  defaultProject?: string | null;
  token: string;
  created_at: string;
  updated_at: string;
}

export interface LaunchProfileRow {
  id: string;
  name: string;
  env_vars: string;       // JSON-encoded Record<string, string>
  cli_flags: string;      // JSON-encoded string[]
  cli_flags_per_tool: string; // JSON-encoded Partial<Record<CliToolId, string[]>>
  is_default: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface KnownHostEntry {
  id: string;
  hostKey: string;        // "host:port"
  keyHash: string;        // OpenSSH SHA256 fingerprint body; legacy rows may be lowercase SHA256 hex
  keyType: string;        // best-effort; 'unknown' from hostVerifier alone
  trustedAt: string;      // ISO timestamp
  firstSeen: string;      // ISO timestamp (same as trustedAt for TOFU)
}

export interface LaunchSnapshotRow {
  id: string;
  version: 1;
  encryptedIntent: string;
  createdAt: string;
  updatedAt: string;
}

export interface DbData {
  environments: EnvironmentRow[];
  // Retired table, kept empty for downgrade compatibility.
  sessions: unknown[];
  launchProfiles: LaunchProfileRow[];
  config: Record<string, string>;
  defaultEnvVars: Record<string, string>;
  defaultCliFlags: string[];
  defaultCliFlagsPerTool: Partial<Record<CliToolId, string[]>>;
  savedWorkspace: SavedWorkspace | null;
  gitProviders: GitProviderRow[];
  repoGroupPrefs: RepoGroupPref[];
  sessionOrderPrefs: SessionOrderPref[];
  usageSummaries: PersistedSessionUsage[];
  knownHosts: KnownHostEntry[];
  launchSnapshots: Record<string, LaunchSnapshotRow>;
  workspaceRecipes: WorkspaceRecipe[];
  alwaysOnSessions: AlwaysOnSession[];
  /** How each recent folder was last started. Most recent first. */
  projectLaunches: ProjectLaunch[];
  keybindings?: Partial<Record<KeybindingAction, Chord | null>>;
}

export interface PersistedSessionUsage {
  costSource?: 'estimated' | 'reported';
  usageSource?: 'native-opencode' | 'crush' | 'grok';
  /** Remote summaries never refer to a file on the Electron host. */
  remote?: import('../usage/remote-protocol').RemoteUsageSource;
  lastSeenModel?: string | null;
  /** Session identifier — Claude UUID or Crush id. */
  sessionId: string;
  /** Which CLI tool produced this usage data. */
  cliTool: string;
  workingDir: string;
  /**
   * Tether environment id this session ran under, when known. Sessions
   * discovered via disk backfill (Claude's `~/.claude/projects/`, Codex's
   * `~/.codex/sessions/`) have no environment context, so this stays
   * undefined and the renderer surfaces them as "Unattributed".
   */
  environmentId?: string;
  /**
   * Full path to the JSONL transcript (Claude/Codex only). Set when the
   * session was discovered via directory scan (where `workingDir` is the
   * encoded Claude project dir name, which is lossy to decode). When absent,
   * the path is derived from `workingDir` via `transcriptPath()` — the older
   * flow for sessions launched by Tether itself.
   */
  filePath?: string;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens?: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  totalCost: number;
  models: Array<{
    model: string;
    pricingBasis?: import('../../shared/types').UsagePricingBasis;
    inputTokens: number;
    outputTokens: number;
    reasoningTokens?: number;
    cacheCreationTokens: number;
    cacheReadTokens: number;
    cost: number;
  }>;
  daily?: Array<{
    date: string;
    inputTokens: number;
    outputTokens: number;
    reasoningTokens?: number;
    cacheCreationTokens: number;
    cacheReadTokens: number;
    totalCost: number;
    messageCount: number;
    models: Array<{
      model: string;
      pricingBasis?: import('../../shared/types').UsagePricingBasis;
      inputTokens: number;
      outputTokens: number;
      reasoningTokens?: number;
      cacheCreationTokens: number;
      cacheReadTokens: number;
      cost: number;
    }>;
  }>;
  usageSchemaVersion?: number;
  /** See SessionUsage.repeatedCounts. */
  repeatedCounts?: boolean;
  /** Last Claude message counted, so its remaining transcript lines are not counted again. */
  claudeLastMessage?: import('../usage/jsonl-parser').ClaudeMessageCheckpoint | null;
  /** How far each local subagent transcript of this Claude session has been counted. */
  claudeSubagents?: import('../claude/subagent-usage').SubagentUsageCursors;
  /** Last Antigravity response/step counted to avoid double-counting on incremental reads. */
  antigravityLastResponseKey?: string | null;
  /** How far each local Antigravity child conversation has been counted. */
  antigravitySubagents?: import('../antigravity/usage-reader').AntigravitySubagentCursors;
  /** How far each remote Claude or Antigravity subagent transcript has been counted. */
  remoteSubagents?: Record<string, {
    offset: number;
    identity: string;
    lastMessage?: import('../usage/jsonl-parser').ClaudeMessageCheckpoint | null;
    lastResponseKey?: string | null;
  }>;
  dayTiming?: 'event' | 'snapshot' | 'legacy';
  contextUsedTokens?: number | null;
  observedAt?: string | null;
  currentModel?: string | null;
  currentReasoningEffort?: string | null;
  contextWindowTokens?: number | null;
  codexTokenUsage?: {
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
    reasoningOutputTokens: number;
    totalTokens: number;
    cacheWriteInputTokens?: number;
  } | null;
  codexRequestUsage?: {
    nativeSessionId: string;
    tokenUsage: NonNullable<PersistedSessionUsage['codexTokenUsage']>;
  } | null;
  messageCount: number;
  firstMessageAt: string | null;
  lastMessageAt: string | null;
  parsedByteOffset: number;
}

export interface EnvironmentRow {
  id: string;
  name: string;
  type: 'local' | 'ssh' | 'coder';
  config: string;
  env_vars: string; // JSON-encoded Record<string, string>
  /** Absent in rows saved before colors existed; filled in at startup. */
  color?: EnvironmentColor;
  auth_mode: string | null;
  model: string | null;
  small_model: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

let data: DbData | null = null;
let pendingSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingUsageSaveTimer: ReturnType<typeof setTimeout> | null = null;
let dbPath: string | null = null;
const CLI_TOOL_IDS: CliToolId[] = ['claude', 'codex', 'grok', 'antigravity', 'opencode', 'copilot', 'custom'];

function getDbPath(): string {
  if (!dbPath) {
    const dataDir = app.getPath('userData');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    dbPath = path.join(dataDir, 'data.json');
  }
  return dbPath;
}

function moveCorruptDbAside(filePath: string, err: unknown): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let backupPath = path.join(path.dirname(filePath), `data.json.corrupt-${stamp}`);
  let suffix = 1;
  while (fs.existsSync(backupPath)) {
    backupPath = path.join(path.dirname(filePath), `data.json.corrupt-${stamp}-${suffix}`);
    suffix += 1;
  }
  fs.renameSync(filePath, backupPath);
  log.error('Failed to load data.json; moved corrupt file aside', {
    filePath,
    backupPath,
    error: err instanceof Error ? err.message : String(err),
  });
  return backupPath;
}

function parseStringArrayJson(value: unknown): string[] {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function normalizeFlagsPerTool(
  value: unknown,
  legacyFlags: string[],
): Partial<Record<CliToolId, string[]>> {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const result: Partial<Record<CliToolId, string[]>> = {};
      const record = parsed as Record<string, unknown>;
      for (const toolId of CLI_TOOL_IDS) {
        const flags = record[toolId];
        if (Array.isArray(flags)) {
          result[toolId] = flags.filter((item): item is string => typeof item === 'string');
        }
      }
      if (Object.keys(result).length > 0) {
        return result;
      }
    }
  } catch {
    // Fall back to legacy Claude flags below.
  }

  return legacyFlags.length > 0 ? { claude: legacyFlags } : {};
}

function normalizeLaunchProfiles(profiles: unknown): LaunchProfileRow[] {
  if (!Array.isArray(profiles)) {
    return [];
  }
  return profiles.map((profile) => {
    const record = profile as Record<string, unknown>;
    const legacyFlags = parseStringArrayJson(record.cli_flags);
    const flagsPerTool = normalizeFlagsPerTool(record.cli_flags_per_tool, legacyFlags);
    return {
      ...record,
      env_vars: typeof record.env_vars === 'string' ? record.env_vars : '{}',
      cli_flags: JSON.stringify(legacyFlags),
      cli_flags_per_tool: JSON.stringify(flagsPerTool),
    } as LaunchProfileRow;
  });
}

function normalizeLaunchSnapshots(value: unknown): Record<string, LaunchSnapshotRow> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, LaunchSnapshotRow> = {};
  for (const [id, row] of Object.entries(value as Record<string, unknown>)) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const record = row as Record<string, unknown>;
    if (
      record.id === id &&
      record.version === 1 &&
      typeof record.encryptedIntent === 'string' &&
      typeof record.createdAt === 'string' &&
      typeof record.updatedAt === 'string'
    ) {
      out[id] = {
        id: record.id,
        version: 1,
        encryptedIntent: record.encryptedIntent,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      };
    }
  }
  return out;
}

function emptyDbData(): DbData {
  return {
    environments: [],
    sessions: [],
    launchProfiles: [],
    config: {},
    defaultEnvVars: {},
    defaultCliFlags: [],
    defaultCliFlagsPerTool: {},
    savedWorkspace: null,
    gitProviders: [],
    repoGroupPrefs: [],
    sessionOrderPrefs: [],
    usageSummaries: [],
    knownHosts: [],
    launchSnapshots: {},
    workspaceRecipes: [],
    alwaysOnSessions: [],
    projectLaunches: [],
    keybindings: {},
  };
}

/** Config keys of removed integrations (J.O.B.S.), dropped on load so stale settings and tokens don't linger. */
const RETIRED_CONFIG_KEYS = ['jobsEnabled', 'jobsUrl', 'jobsToken', 'jobsPath', 'jobsShareRemoteSessions', 'jobsAutoLaunch'];

function withoutRetiredConfig(config: unknown): Record<string, string> {
  const out = { ...((config as Record<string, string>) || {}) };
  for (const key of RETIRED_CONFIG_KEYS) delete out[key];
  return out;
}

function migrateLoadedDb(loaded: Record<string, unknown>): DbData {
  const envs = ((loaded.environments as Record<string, unknown>[]) || []).map((e) => ({
    ...e,
    env_vars: e.env_vars || '{}',
  })) as EnvironmentRow[];

  // Migrate flat defaultCliFlags -> per-tool storage (all old flags were Claude flags)
  let perTool: Partial<Record<CliToolId, string[]>> = (loaded.defaultCliFlagsPerTool as Partial<Record<CliToolId, string[]>>) || {};
  let flatFlags: string[] = (loaded.defaultCliFlags as string[]) || [];
  if (!loaded.defaultCliFlagsPerTool && flatFlags.length > 0) {
    perTool = { claude: [...flatFlags] };
    flatFlags = [];
  }

  const rawBindings = loaded.keybindings;
  const keybindings = rawBindings && typeof rawBindings === 'object' && !Array.isArray(rawBindings)
    ? (rawBindings as DbData['keybindings'])
    : {};

  return {
    environments: envs,
    sessions: [],
    launchProfiles: normalizeLaunchProfiles(loaded.launchProfiles),
    config: withoutRetiredConfig(loaded.config),
    defaultEnvVars: (loaded.defaultEnvVars as Record<string, string>) || {},
    defaultCliFlags: flatFlags,
    defaultCliFlagsPerTool: perTool,
    savedWorkspace: (loaded.savedWorkspace as SavedWorkspace | null) || null,
    gitProviders: (loaded.gitProviders as GitProviderRow[]) || [],
    repoGroupPrefs: (loaded.repoGroupPrefs as RepoGroupPref[]) || [],
    sessionOrderPrefs: (loaded.sessionOrderPrefs as SessionOrderPref[]) || [],
    usageSummaries: (loaded.usageSummaries as PersistedSessionUsage[]) || [],
    knownHosts: (loaded.knownHosts as KnownHostEntry[]) || [],
    launchSnapshots: normalizeLaunchSnapshots(loaded.launchSnapshots),
    workspaceRecipes: normalizeWorkspaceRecipes(loaded.workspaceRecipes),
    alwaysOnSessions: normalizeAlwaysOnSessions(loaded.alwaysOnSessions),
    projectLaunches: normalizeProjectLaunches(loaded.projectLaunches),
    keybindings,
  };
}

/**
 * A Next build shares this profile with the other channels, so keep a copy from
 * before each one first ran. Written after credential migration, never raw.
 */
function backUpBeforeNext(filePath: string, loaded: DbData): void {
  try {
    const version = app.getVersion();
    if (!isNextVersion(version)) return;
    const dir = path.dirname(filePath);
    const backup = path.join(dir, `data.before-next-${version}.json`);
    if (fs.existsSync(backup)) return;
    atomicWriteFileSync(backup, JSON.stringify(loaded, null, 2));
    const older = fs.readdirSync(dir)
      .filter(name => /^data\.before-next-\d+\.\d+\.\d+\.json$/.test(name))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
      .slice(3);
    for (const name of older) fs.unlinkSync(path.join(dir, name));
  } catch (err) {
    log.warn('Could not back up the profile before running a Next build', { error: err instanceof Error ? err.message : String(err) });
  }
}

export function getDb(): DbData {
  if (data) return data;

  const filePath = getDbPath();
  const orphanState = cleanupOrphanTmp(filePath);
  if (orphanState === 'orphan-only') {
    log.warn('Found orphan data.json.tmp with no data.json — leaving in place; starting from defaults');
  }
  if (!fs.existsSync(filePath)) {
    const empty = emptyDbData();
    const { usageSummaries } = loadAndMigrateUsageCache(path.dirname(filePath), []);
    empty.usageSummaries = usageSummaries;
    data = empty;
    return data;
  }
  let loadedData: DbData;
  try {
    const loaded = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Record<string, unknown>;
    loadedData = migrateLoadedDb(loaded);
  } catch (err) {
    try {
      moveCorruptDbAside(filePath, err);
    } catch (backupErr) {
      log.error('Failed to load data.json and could not preserve corrupt file', {
        filePath,
        loadError: err instanceof Error ? err.message : String(err),
        backupError: backupErr instanceof Error ? backupErr.message : String(backupErr),
      });
      throw err;
    }
    loadedData = emptyDbData();
  }
  // Keychain or write failures are not corruption: preserve the original and
  // fail visibly without caching a partially migrated database or a plaintext backup.
  const migrated = migrateStoredCredentials(loadedData);
  const credentialsChanged = JSON.stringify(migrated) !== JSON.stringify(loadedData);
  if (credentialsChanged) {
    atomicWriteFileSync(filePath, JSON.stringify(migrated, null, 2));
  }
  backUpBeforeNext(filePath, migrated);
  const { usageSummaries, migratedFromDataJson } = loadAndMigrateUsageCache(
    path.dirname(filePath),
    migrated.usageSummaries,
  );
  migrated.usageSummaries = usageSummaries;
  if (migratedFromDataJson) {
    atomicWriteFileSync(filePath, JSON.stringify({ ...migrated, usageSummaries: [] }, null, 2));
  }
  data = migrated;
  return data;
}

export function saveDb(): void {
  if (pendingSaveTimer) {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
  if (data) {
    atomicWriteFileSync(getDbPath(), JSON.stringify({ ...data, usageSummaries: [] }, null, 2));
  }
}

export function scheduleSaveDb(delayMs = 1_000): void {
  if (!data || pendingSaveTimer) return;
  pendingSaveTimer = setTimeout(() => {
    pendingSaveTimer = null;
    saveDb();
  }, delayMs);
  pendingSaveTimer.unref?.();
}

export function flushPendingSave(): void {
  if (pendingSaveTimer) saveDb();
}

export function saveUsageCache(): void {
  if (pendingUsageSaveTimer) {
    clearTimeout(pendingUsageSaveTimer);
    pendingUsageSaveTimer = null;
  }
  if (!data) return;
  const cachePath = getUsageCachePath(path.dirname(getDbPath()));
  if (data.usageSummaries.length === 0 && !fs.existsSync(cachePath)) return;
  writeUsageCacheFile(cachePath, data.usageSummaries);
}

export function scheduleSaveUsageCache(delayMs = 1_500): void {
  if (!data || pendingUsageSaveTimer) return;
  pendingUsageSaveTimer = setTimeout(() => {
    pendingUsageSaveTimer = null;
    saveUsageCache();
  }, delayMs);
  pendingUsageSaveTimer.unref?.();
}

export function flushPendingUsageCache(): void {
  if (pendingUsageSaveTimer) saveUsageCache();
}

export function closeDb(): void {
  if (pendingSaveTimer) {
    flushPendingSave();
  } else {
    saveDb();
  }
  if (pendingUsageSaveTimer) {
    flushPendingUsageCache();
  } else {
    saveUsageCache();
  }
  data = null;
}
