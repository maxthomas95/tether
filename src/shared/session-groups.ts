import type { SessionInfo } from './types';

/**
 * Sidebar groups are identified by a string key. By default that is the
 * session's working directory; a session placed in a named group uses the
 * group's key instead. Both kinds share the same pin, order and name records.
 */
const NAMED_GROUP_PREFIX = 'tether-group:';
const GROUP_ID_RE = /^[\w-]{1,64}$/;

export function namedGroupKey(groupId: string): string {
  return NAMED_GROUP_PREFIX + groupId;
}

/** The id behind a named group's key, or undefined when the key is a folder. */
export function namedGroupId(key: string): string | undefined {
  return key.startsWith(NAMED_GROUP_PREFIX) ? key.slice(NAMED_GROUP_PREFIX.length) : undefined;
}

export function sidebarGroupKey(session: Pick<SessionInfo, 'workingDir' | 'groupId'>): string {
  return session.groupId ? namedGroupKey(session.groupId) : session.workingDir;
}

/** Accept only well-formed ids from IPC and saved state. */
export function normalizeGroupId(value: unknown): string | undefined {
  return typeof value === 'string' && GROUP_ID_RE.test(value) ? value : undefined;
}
