import type { EnvironmentInfo, RepoGroupPref, SessionInfo, SessionOrderPref } from '../../shared/types';
import { namedGroupId, namedGroupKey, sidebarGroupKey } from '../../shared/session-groups';

/**
 * The sidebar's ordering rules as pure functions, so the rendered list and
 * anything that addresses sessions "by position" (Ctrl+1..9) cannot drift.
 */

/** Sessions listed under an environment. A session with no environment belongs to the local one. */
export function sessionsForEnvironment<T extends { environmentId?: string | null }>(
  env: Pick<EnvironmentInfo, 'id' | 'type'>,
  sessions: readonly T[],
): T[] {
  return sessions.filter(session => env.type === 'local'
    ? !session.environmentId || session.environmentId === env.id
    : session.environmentId === env.id);
}

/**
 * Environment ids with `sourceId` moved directly above or below `targetId`.
 * Returns the input order unchanged when either id is missing or they match.
 */
export function moveEnvironmentId(
  ids: readonly string[],
  sourceId: string,
  targetId: string,
  position: 'above' | 'below',
): string[] {
  if (sourceId === targetId || !ids.includes(sourceId) || !ids.includes(targetId)) return [...ids];
  const without = ids.filter(id => id !== sourceId);
  const targetIndex = without.indexOf(targetId);
  without.splice(position === 'above' ? targetIndex : targetIndex + 1, 0, sourceId);
  return without;
}

/** Environments in the given id order; any the order omits keep their place after it. */
export function orderEnvironments<T extends Pick<EnvironmentInfo, 'id'>>(environments: readonly T[], orderedIds: readonly string[]): T[] {
  const rank = new Map(orderedIds.map((id, index) => [id, index]));
  const rankOf = (environment: T) => rank.get(environment.id) ?? orderedIds.length;
  return environments.toSorted((a, b) => rankOf(a) - rankOf(b));
}

/** What the sidebar needs to know to recognize the home folder of an environment. */
export type HomeContext = { type: EnvironmentInfo['type']; homeDir: string };

/**
 * Sessions in the home folder are listed directly under their environment,
 * before its folders. A heading would only repeat where they are, unless the
 * user gave that group a name. A Coder folder always names its workspace.
 */
export function isHomeGroup(groupKey: string, prefs: readonly RepoGroupPref[], { type, homeDir }: HomeContext): boolean {
  if (type === 'coder' || prefs.find(pref => pref.workingDir === groupKey)?.displayName) return false;
  const trim = (dir: string) => dir.replaceAll('\\', '/').replace(/(?<=.)\/$/, '');
  const folder = trim(groupKey);
  return folder === '~' || folder === '' || (type === 'local' && folder.toLowerCase() === trim(homeDir).toLowerCase());
}

/** Groups inside one environment: the home folder first, then pinned, then the saved order, then by path (or name, for named groups). */
export function sortRepoGroupEntries(
  entries: [string, SessionInfo[]][],
  envPrefs: RepoGroupPref[],
  home?: HomeContext,
): [string, SessionInfo[]][] {
  const prefMap = new Map(envPrefs.map(pref => [pref.workingDir, pref]));
  const isHome = (key: string) => home !== undefined && isHomeGroup(key, envPrefs, home);
  return [...entries].sort((a, b) => {
    if (isHome(a[0]) !== isHome(b[0])) return isHome(a[0]) ? -1 : 1;
    const prefA = prefMap.get(a[0]);
    const prefB = prefMap.get(b[0]);
    const pinnedA = prefA?.pinned ?? false;
    const pinnedB = prefB?.pinned ?? false;
    if (pinnedA !== pinnedB) return pinnedA ? -1 : 1;
    const orderA = prefA?.sortOrder ?? Infinity;
    const orderB = prefB?.sortOrder ?? Infinity;
    if (orderA !== orderB) return orderA - orderB;
    return sortName(a[0], prefA).localeCompare(sortName(b[0], prefB));
  });
}

/** A named group's key is an opaque id, so it sorts by its name instead. */
function sortName(key: string, pref: RepoGroupPref | undefined): string {
  return namedGroupId(key) === undefined ? key : pref?.displayName ?? key;
}

/** Reordering visible groups must preserve aliases, including currently closed projects. */
export function reorderRepoPrefs(environmentId: string, dirs: string[], prefs: RepoGroupPref[]): RepoGroupPref[] {
  const byDir = new Map(prefs.map(pref => [pref.workingDir, pref]));
  const ordered = dirs.map((workingDir, sortOrder) => {
    const existing = byDir.get(workingDir);
    byDir.delete(workingDir);
    return { pinned: false, ...existing, environmentId, workingDir, sortOrder };
  });
  return [...ordered, ...byDir.values()];
}

/**
 * Sessions inside one repo group in the user-saved order. Sessions the saved
 * order does not mention sink to the bottom, oldest first, so a fresh session
 * always lands after older ones.
 */
export function sortSessionsByPref(
  pref: SessionOrderPref | undefined,
  groupSessions: SessionInfo[],
): SessionInfo[] {
  if (!pref || pref.orderedIds.length === 0) return groupSessions;
  const indexById = new Map(pref.orderedIds.map((id, index) => [id, index]));
  return [...groupSessions].sort((a, b) => {
    const indexA = indexById.get(a.id) ?? Infinity;
    const indexB = indexById.get(b.id) ?? Infinity;
    if (indexA !== indexB) return indexA - indexB;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/**
 * Group an environment's sessions by named group or working directory, in
 * first-seen order. Named groups are listed even when they are empty.
 */
export function groupSessions(sessions: SessionInfo[], envPrefs: RepoGroupPref[] = []): [string, SessionInfo[]][] {
  const byKey = new Map<string, SessionInfo[]>();
  for (const session of sessions) {
    const key = sidebarGroupKey(session);
    const group = byKey.get(key);
    if (group) group.push(session);
    else byKey.set(key, [session]);
  }
  for (const { workingDir: key } of envPrefs) {
    if (namedGroupId(key) !== undefined && !byKey.has(key)) byKey.set(key, []);
  }
  return Array.from(byKey.entries());
}

export interface NamedGroup { id: string; name: string }

/** The named groups of one environment, by name. */
export function namedGroupsFor(environmentId: string, prefs: RepoGroupPref[]): NamedGroup[] {
  return prefs.flatMap(pref => {
    const id = pref.environmentId === environmentId ? namedGroupId(pref.workingDir) : undefined;
    return id === undefined ? [] : [{ id, name: pref.displayName ?? 'Group' }];
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Sessions as the sidebar should place them: one whose named group no longer
 * exists (or whose prefs could not be read) is listed under its folder.
 */
export function withKnownGroups(sessions: SessionInfo[], prefs: RepoGroupPref[]): SessionInfo[] {
  const known = new Set(prefs.map(pref => pref.workingDir));
  return sessions.map(session => session.groupId && !known.has(namedGroupKey(session.groupId))
    ? { ...session, groupId: undefined }
    : session);
}

/** Stable identity for a sidebar group within its environment. */
export function repoGroupKey(environmentId: string, groupKey: string): string {
  return JSON.stringify([environmentId, groupKey]);
}

/**
 * Every session in the order the sidebar lists them from top to bottom:
 * environments, then repo groups, then sessions.
 */
export function sidebarSessionOrder(
  environments: Pick<EnvironmentInfo, 'id' | 'type'>[],
  sessions: SessionInfo[],
  repoGroupPrefs: RepoGroupPref[],
  sessionOrderPrefs: SessionOrderPref[],
  homeDir = '',
): SessionInfo[] {
  const ordered: SessionInfo[] = [];
  const seen = new Set<string>();
  for (const env of environments) {
    const groups = sortRepoGroupEntries(
      groupSessions(sessionsForEnvironment(env, sessions)),
      repoGroupPrefs.filter(pref => pref.environmentId === env.id),
      { type: env.type, homeDir },
    );
    for (const [groupKey, members] of groups) {
      const pref = sessionOrderPrefs.find(p => p.environmentId === env.id && p.workingDir === groupKey);
      for (const session of sortSessionsByPref(pref, members)) {
        if (seen.has(session.id)) continue;
        seen.add(session.id);
        ordered.push(session);
      }
    }
  }
  return ordered;
}

/**
 * Removes sessions hidden by a collapsed environment or repo group, while
 * retaining the sidebar's established ordering for the visible rows.
 */
export function visibleSidebarSessions(
  orderedSessions: SessionInfo[],
  environments: Pick<EnvironmentInfo, 'id' | 'type'>[],
  collapsedEnvironmentIds: ReadonlySet<string>,
  collapsedRepoGroupKeys: ReadonlySet<string>,
  isHome: (environmentId: string, groupKey: string) => boolean = () => false,
): SessionInfo[] {
  const localEnvironment = environments.find(environment => environment.type === 'local');
  return orderedSessions.filter(session => {
    const environmentId = session.environmentId ?? localEnvironment?.id;
    if (!environmentId || collapsedEnvironmentIds.has(environmentId)) return false;
    const groupKey = sidebarGroupKey(session);
    return isHome(environmentId, groupKey) || !collapsedRepoGroupKeys.has(repoGroupKey(environmentId, groupKey));
  });
}

/** Returns a copy of the set with the key added, or removed if present. */
export function toggleSetMember(set: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(set);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

export interface SidebarPositionInputs {
  environments: Pick<EnvironmentInfo, 'id' | 'type'>[];
  sessions: SessionInfo[];
  repoGroupPrefs: RepoGroupPref[];
  sessionOrderPrefs: SessionOrderPref[];
  collapsedEnvironmentIds: ReadonlySet<string>;
  collapsedRepoGroupKeys: ReadonlySet<string>;
  homeDir?: string;
}

/** The session at a visible sidebar position (Ctrl+1..9), skipping collapsed groups. */
export function visibleSessionAt(inputs: SidebarPositionInputs, index: number): SessionInfo | undefined {
  const { environments, repoGroupPrefs, homeDir = '' } = inputs;
  const ordered = sidebarSessionOrder(environments, inputs.sessions, repoGroupPrefs, inputs.sessionOrderPrefs, homeDir);
  const isHome = (environmentId: string, groupKey: string) => {
    const env = environments.find(candidate => candidate.id === environmentId);
    return env !== undefined
      && isHomeGroup(groupKey, repoGroupPrefs.filter(pref => pref.environmentId === environmentId), { type: env.type, homeDir });
  };
  return visibleSidebarSessions(ordered, environments, inputs.collapsedEnvironmentIds, inputs.collapsedRepoGroupKeys, isHome)[index];
}
