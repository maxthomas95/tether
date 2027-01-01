import { CLI_TOOL_REGISTRY, type CliToolId } from '../../shared/cli-tools';
import {
  MAX_ALWAYS_ON_NAME_LENGTH, MAX_ALWAYS_ON_SESSIONS, messageName, supportsMessaging, type AlwaysOnSession,
} from '../../shared/always-on';

export function normalizeAlwaysOnName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name) throw new Error('Give the always-on session a name');
  if (name.length > MAX_ALWAYS_ON_NAME_LENGTH) throw new Error(`The name must be ${MAX_ALWAYS_ON_NAME_LENGTH} characters or fewer`);
  return name;
}

/** Names tell rows apart in the sidebar; message names must also be distinct to be usable as addresses. */
export function assertNameAvailable(rows: AlwaysOnSession[], name: string, reachable: boolean, ignoreId?: string): void {
  const address = messageName(name).toLowerCase();
  if (reachable && !address) throw new Error('Use at least one letter or number in the name so other sessions can address it');
  const taken = rows.some(row => row.id !== ignoreId && (
    row.name.toLowerCase() === name.toLowerCase()
    || (reachable && row.reachable && messageName(row.name).toLowerCase() === address)
  ));
  if (taken) throw new Error(`An always-on session named "${name}" already exists`);
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function normalizeRow(value: unknown): AlwaysOnSession | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const id = optionalText(input.id);
  const workingDir = optionalText(input.workingDir);
  if (!id || !workingDir) return null;
  if (typeof input.cliTool !== 'string' || !Object.hasOwn(CLI_TOOL_REGISTRY, input.cliTool)) return null;
  const cliTool = input.cliTool as CliToolId;
  const customCliBinary = optionalText(input.customCliBinary);
  if (cliTool === 'custom' && !customCliBinary) return null;
  let name: string;
  try { name = normalizeAlwaysOnName(input.name); } catch { return null; }
  return {
    id, name, workingDir, cliTool,
    environmentId: optionalText(input.environmentId),
    customCliBinary: cliTool === 'custom' ? customCliBinary : undefined,
    launchSnapshotId: optionalText(input.launchSnapshotId),
    reachable: input.reachable === true && supportsMessaging(cliTool),
    createdAt: optionalText(input.createdAt) ?? new Date(0).toISOString(),
  };
}

/** Drop rows that cannot be started; keep the rest. */
export function normalizeAlwaysOnSessions(value: unknown): AlwaysOnSession[] {
  if (!Array.isArray(value)) return [];
  const rows = new Map<string, AlwaysOnSession>();
  for (const item of value) {
    const row = normalizeRow(item);
    if (row && !rows.has(row.id) && rows.size < MAX_ALWAYS_ON_SESSIONS) rows.set(row.id, row);
  }
  return [...rows.values()];
}
