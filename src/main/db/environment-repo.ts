import { v4 as uuidv4 } from 'uuid';
import { getDb, saveDb } from './database';
import type { EnvironmentRow } from './database';
import { isEnvironmentColor, nextEnvironmentColor, type EnvironmentColor } from '../../shared/environment-colors';
import { decryptEnvVarsJson, encryptEnvVarsRecord } from './secret-storage';

export type { EnvironmentRow };

export interface CreateEnvironmentInput {
  name: string;
  type: 'local' | 'ssh' | 'coder';
  config?: Record<string, unknown>;
  envVars?: Record<string, string>;
  /** Chosen automatically when absent. */
  color?: EnvironmentColor;
  auth_mode?: string;
  model?: string;
  small_model?: string;
}

function toPublicRow(row: EnvironmentRow): EnvironmentRow {
  return { ...row, env_vars: decryptEnvVarsJson(row.env_vars || '{}') };
}

function findEnvironmentRow(id: string): EnvironmentRow | undefined {
  return getDb().environments.find(e => e.id === id);
}

function compareDisplayOrder(a: EnvironmentRow, b: EnvironmentRow): number {
  return a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at);
}

export function listEnvironments(): EnvironmentRow[] {
  return getDb().environments.toSorted(compareDisplayOrder).map(toPublicRow);
}

export function getEnvironment(id: string): EnvironmentRow | undefined {
  const row = findEnvironmentRow(id);
  return row ? toPublicRow(row) : undefined;
}

export function createEnvironment(input: CreateEnvironmentInput): EnvironmentRow {
  const now = new Date().toISOString();
  const env: EnvironmentRow = {
    id: uuidv4(),
    name: input.name,
    type: input.type,
    config: JSON.stringify(input.config || {}),
    env_vars: JSON.stringify(encryptEnvVarsRecord(input.envVars || {})),
    color: isEnvironmentColor(input.color) ? input.color : nextEnvironmentColor(input.type, getDb().environments.map(e => e.color)),
    auth_mode: input.auth_mode || null,
    model: input.model || null,
    small_model: input.small_model || null,
    // After every existing environment, so a new one never jumps above a saved order.
    sort_order: Math.max(-1, ...getDb().environments.map(e => e.sort_order)) + 1,
    created_at: now,
    updated_at: now,
  };
  getDb().environments.push(env);
  saveDb();
  return toPublicRow(env);
}

export function updateEnvironment(id: string, updates: Partial<CreateEnvironmentInput>): void {
  const env = findEnvironmentRow(id);
  if (!env) return;
  if (updates.name !== undefined) env.name = updates.name;
  if (updates.type !== undefined) env.type = updates.type;
  if (updates.config !== undefined) env.config = JSON.stringify(updates.config);
  if (updates.envVars !== undefined) env.env_vars = JSON.stringify(encryptEnvVarsRecord(updates.envVars));
  if (isEnvironmentColor(updates.color)) env.color = updates.color;
  if (updates.auth_mode !== undefined) env.auth_mode = updates.auth_mode;
  if (updates.model !== undefined) env.model = updates.model;
  if (updates.small_model !== undefined) env.small_model = updates.small_model;
  env.updated_at = new Date().toISOString();
  saveDb();
}

/**
 * Saves the sidebar order. Listed ids take their position; environments the
 * list does not name keep their current relative order after them. Unknown
 * ids are ignored. Display order only, so `updated_at` is left alone.
 */
export function reorderEnvironments(orderedIds: readonly string[]): void {
  const rank = new Map(orderedIds.map((id, index) => [id, index]));
  const rankOf = (row: EnvironmentRow) => rank.get(row.id) ?? orderedIds.length;
  getDb().environments
    .toSorted(compareDisplayOrder)
    .toSorted((a, b) => rankOf(a) - rankOf(b))
    .forEach((row, index) => { row.sort_order = index; });
  saveDb();
}

export function deleteEnvironment(id: string): void {
  const db = getDb();
  db.environments = db.environments.filter(e => e.id !== id);
  saveDb();
}

/** Give every environment without a valid color one that no other has yet, in display order. */
export function ensureEnvironmentColors(): void {
  const rows = getDb().environments.toSorted(compareDisplayOrder);
  const missing = rows.filter(row => !isEnvironmentColor(row.color));
  if (missing.length === 0) return;
  for (const row of missing) {
    row.color = nextEnvironmentColor(row.type, rows.filter(other => other !== row && isEnvironmentColor(other.color)).map(other => other.color));
  }
  saveDb();
}

export function ensureDefaultLocalEnvironment(): EnvironmentRow {
  const existing = listEnvironments().find(e => e.type === 'local');
  if (existing) return existing;
  return createEnvironment({ name: 'Local', type: 'local' });
}
