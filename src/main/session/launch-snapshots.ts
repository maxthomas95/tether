import { v4 as uuidv4 } from 'uuid';
import type { CreateSessionOptions } from '../../shared/types';
import type { LaunchSnapshotRow } from '../db/database';
import { getDb, saveDb } from '../db/database';
import { decryptSecretFromStorage, encryptSecretForStorage, isEncryptedSecret } from '../db/secret-storage';
import { getProfile } from '../db/profile-repo';

export interface LaunchIntent {
  version: 1;
  profileId?: string;
  env?: Record<string, string>;
  cliArgs?: string[];
  disabledInheritedFlags?: string[];
  keepRunning?: true;
}

function hasOwn(object: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function cloneRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Saved launch settings are invalid');
  }
  const entries = Object.entries(value as Record<string, unknown>);
  for (const [, item] of entries) {
    if (typeof item !== 'string') throw new Error('Saved launch settings are invalid');
  }
  return Object.fromEntries(entries) as Record<string, string>;
}

function cloneStringArray(value: unknown): string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
    throw new Error('Saved launch settings are invalid');
  }
  return [...value];
}

export function captureLaunchIntent(opts: CreateSessionOptions): LaunchIntent | null {
  const intent: LaunchIntent = {
    version: 1,
    profileId: typeof opts.profileId === 'string' && opts.profileId ? opts.profileId : undefined,
  };
  if (hasOwn(opts, 'env') && opts.env !== undefined) intent.env = cloneRecord(opts.env);
  if (hasOwn(opts, 'cliArgs') && opts.cliArgs !== undefined) intent.cliArgs = cloneStringArray(opts.cliArgs);
  if (hasOwn(opts, 'disabledInheritedFlags') && opts.disabledInheritedFlags !== undefined) intent.disabledInheritedFlags = cloneStringArray(opts.disabledInheritedFlags);
  if (opts.keepRunning === true) intent.keepRunning = true;
  return intent.profileId || Object.keys(intent.env ?? {}).length || intent.cliArgs?.length || intent.disabledInheritedFlags?.length || intent.keepRunning
    ? intent : null;
}

function validateLaunchIntent(value: unknown): LaunchIntent {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Saved launch settings are invalid');
  }
  const record = value as Record<string, unknown>;
  if (record.version !== 1) {
    throw new Error('Saved launch settings use an unsupported version');
  }
  const intent: LaunchIntent = { version: 1 };
  if (record.profileId !== undefined) {
    if (typeof record.profileId !== 'string' || !record.profileId) throw new Error('Saved launch settings are invalid');
    intent.profileId = record.profileId;
  }
  if (record.env !== undefined) {
    intent.env = cloneRecord(record.env);
  }
  if (record.cliArgs !== undefined) {
    intent.cliArgs = cloneStringArray(record.cliArgs);
  }
  if (record.disabledInheritedFlags !== undefined) {
    intent.disabledInheritedFlags = cloneStringArray(record.disabledInheritedFlags);
  }
  if (record.keepRunning === true) intent.keepRunning = true;
  return intent;
}

export function readLaunchIntent(snapshotId: string): LaunchIntent {
  const row = getDb().launchSnapshots[snapshotId];
  if (!row) throw new Error('Saved launch settings were not found');
  if (row.version !== 1 || typeof row.encryptedIntent !== 'string' || !isEncryptedSecret(row.encryptedIntent)) {
    throw new Error('Saved launch settings are invalid');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(decryptSecretFromStorage(row.encryptedIntent, 'launch settings'));
  } catch {
    throw new Error('Saved launch settings could not be decrypted');
  }
  const intent = validateLaunchIntent(parsed);
  if (intent.profileId && !getProfile(intent.profileId)) {
    throw new Error('Saved launch profile no longer exists');
  }
  return intent;
}

export function applyLaunchIntent(opts: CreateSessionOptions, intent: LaunchIntent): CreateSessionOptions {
  return {
    ...opts,
    profileId: intent.profileId,
    env: intent.env ? { ...intent.env } : undefined,
    cliArgs: intent.cliArgs ? [...intent.cliArgs] : undefined,
    disabledInheritedFlags: intent.disabledInheritedFlags ? [...intent.disabledInheritedFlags] : undefined,
    keepRunning: intent.keepRunning,
    cloneUrl: undefined,
  };
}

export function createLaunchSnapshot(intent: LaunchIntent | null): string | undefined {
  const prepared = prepareLaunchSnapshot(intent);
  if (!prepared) return undefined;
  persistLaunchSnapshot(prepared);
  return prepared.id;
}

export function prepareLaunchSnapshot(intent: LaunchIntent | null): LaunchSnapshotRow | null {
  if (!intent) return null;
  const now = new Date().toISOString();
  const id = uuidv4();
  return {
    id,
    version: 1,
    encryptedIntent: encryptSecretForStorage(JSON.stringify(intent), 'launch settings'),
    createdAt: now,
    updatedAt: now,
  };
}

export function persistLaunchSnapshot(row: LaunchSnapshotRow): void {
  getDb().launchSnapshots[row.id] = row;
  saveDb();
}

function addSnapshotReferences(value: unknown, references: Set<string>): boolean {
  if (!Array.isArray(value)) return false;
  for (const session of value) {
    if (!session || typeof session !== 'object' || Array.isArray(session)) return false;
    const snapshotId = (session as Record<string, unknown>).launchSnapshotId;
    if (snapshotId === undefined) continue;
    if (typeof snapshotId !== 'string' || !snapshotId) return false;
    references.add(snapshotId);
  }
  return true;
}

/** Removes launch settings no longer referenced by the saved workspace, recipes, always-on sessions or recent projects. */
export function pruneLaunchSnapshots(): number {
  const db = getDb();
  const references = new Set<string>();
  const savedWorkspace = db.savedWorkspace as unknown;

  if (savedWorkspace !== null) {
    if (!savedWorkspace || typeof savedWorkspace !== 'object' || Array.isArray(savedWorkspace)) return 0;
    if (!addSnapshotReferences((savedWorkspace as Record<string, unknown>).sessions, references)) return 0;
  }

  if (!addSnapshotReferences(db.alwaysOnSessions, references)) return 0;
  if (!addSnapshotReferences(db.projectLaunches, references)) return 0;

  const recipes = db.workspaceRecipes as unknown;
  if (!Array.isArray(recipes)) return 0;
  for (const recipe of recipes) {
    if (!recipe || typeof recipe !== 'object' || Array.isArray(recipe)) return 0;
    if (!addSnapshotReferences((recipe as Record<string, unknown>).sessions, references)) return 0;
  }

  let removed = 0;
  for (const snapshotId of Object.keys(db.launchSnapshots)) {
    if (!references.has(snapshotId)) {
      delete db.launchSnapshots[snapshotId];
      removed++;
    }
  }
  if (removed > 0) saveDb();
  return removed;
}
