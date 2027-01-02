import type { CliToolId, EnvironmentType } from './types';

export type SessionDiffMode = 'since-launch' | 'working';

export type SessionDiffFileStatus = 'A' | 'M' | 'D' | 'R' | 'C' | '?' | 'U';

export interface SessionDiffFile {
  path: string;
  status: SessionDiffFileStatus;
  additions: number;
  deletions: number;
  binary: boolean;
  patch: string;
  truncated?: boolean;
}

export interface SessionGitDiff {
  isRepo: boolean;
  mode: SessionDiffMode;
  branch: string | null;
  headCommit: string | null;
  baseCommit: string | null;
  commitsSinceLaunch: number;
  totalAdditions: number;
  totalDeletions: number;
  files: SessionDiffFile[];
  truncated: boolean;
  error?: string;
}

export interface SessionHandoffContext {
  sessionId: string;
  label: string;
  cliTool: CliToolId;
  environmentId: string | null;
  environmentName: string;
  environmentType: EnvironmentType;
  workingDir: string;
  isGitRepo: boolean;
  gitBranch: string | null;
  baseCommit: string | null;
  commitsSinceLaunch: number;
  gitStatusShort: string;
  diffStat: string;
  lastReply: string | null;
}

export interface TranscriptSearchHit {
  cliTool: CliToolId;
  sessionId: string;
  workingDir: string;
  title: string;
  snippet: string;
  updatedAt: string;
  model?: string;
  totalCost?: number;
  messageCount?: number;
  source: 'fts5' | 'scan';
}

export interface TranscriptSearchResult {
  hits: TranscriptSearchHit[];
  elapsedMs: number;
  truncated: boolean;
}

export interface TranscriptPreviewEntry {
  role: 'user' | 'assistant';
  text: string;
  timestamp?: string;
}

export interface TranscriptPreview {
  cliTool: CliToolId;
  sessionId: string;
  workingDir: string;
  title: string;
  entries: TranscriptPreviewEntry[];
  truncated: boolean;
}
