import type { DbData } from '../database';

let data: DbData = createFreshDb();

function createFreshDb(): DbData {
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
  };
}

export function getDb(): DbData {
  return data;
}

export function saveDb(): void {
  // no-op in tests — data is in memory
}

export function scheduleSaveDb(): void {
  // no-op in tests - data is in memory
}

export function flushPendingSave(): void {
  // no-op in tests - data is in memory
}

export function saveUsageCache(): void {
  // no-op in tests - data is in memory
}

export function scheduleSaveUsageCache(): void {
  // no-op in tests - data is in memory
}

export function flushPendingUsageCache(): void {
  // no-op in tests - data is in memory
}

export function closeDb(): void {
  data = createFreshDb();
}

/** Test helper: reset to empty state between tests. */
export function __resetDb(): void {
  data = createFreshDb();
}
