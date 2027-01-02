import type { CliToolId, EnvironmentType } from './types';

export type CliStatusCapability = 'reported' | 'hooks' | 'estimated';

export interface EnvironmentHealthCliCheck {
  id: CliToolId;
  displayName: string;
  binary: string;
  found: boolean;
  path?: string;
  version?: string;
  statusCapability: CliStatusCapability;
}

export interface EnvironmentHealthReport {
  environmentId: string;
  environmentName: string;
  environmentType: EnvironmentType;
  workspace?: string;
  checkedAt: string;
  latencyMs: number;
  reachable: boolean;
  error?: string;
  platform?: string;
  arch?: string;
  user?: string;
  nodeVersion?: string | null;
  sqliteAvailable?: boolean;
  gitVersion?: string | null;
  coderVersion?: string | null;
  hooksConfigured?: boolean;
  remoteAuthFailed?: boolean;
  clis: EnvironmentHealthCliCheck[];
  notes: string[];
}
