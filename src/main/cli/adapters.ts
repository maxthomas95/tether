import type { CliToolId, TranscriptInfo } from '../../shared/types';
import { listTranscripts as listClaudeTranscripts, transcriptExists as claudeTranscriptExists } from '../claude/transcripts';
import { codexTranscriptExists, listCodexTranscripts } from '../codex/transcripts';
import { detectNewCodexSession, releaseCodexSessionClaim } from '../codex/session-watcher';
import { copilotTranscriptExists, listCopilotTranscripts } from '../copilot/transcripts';
import { detectNewCopilotSession, releaseCopilotSessionClaim } from '../copilot/session-watcher';
import { getGrokHome, grokTranscriptExists, listGrokTranscripts } from '../grok/transcripts';
import { antigravityTranscriptExists, listAntigravityTranscripts } from '../antigravity/transcripts';
import { detectNewAntigravitySession, releaseAntigravitySessionClaim } from '../antigravity/session-watcher';
import { listOpencodeTranscripts, opencodeTranscriptExists } from '../opencode/transcripts';
import { detectNewOpencodeSession, releaseOpencodeSessionClaim } from '../opencode/session-watcher';
import type { DetectHandle } from '../session/detect-new-session';

export interface DetectSessionContext {
  workingDir: string;
  env: Record<string, string>;
  hookCapable: boolean;
}

/**
 * Per-CLI main-process adapter. Keeps conversation verification, history
 * listing, session-id discovery, and claim cleanup out of `session-manager`
 * and IPC handlers so adding or extending a CLI stays isolated to one place.
 */
export interface CliAdapter {
  readonly id: CliToolId;
  /** True when Tether can mint a UUID ahead of launch (`--session-id`, etc.). */
  readonly assignsIdBeforeLaunch: boolean;
  /** True when remote transports forward a saved conversation id directly. */
  readonly supportsRemoteResume: boolean;
  /** True when usage tracking exists locally only (never on SSH/Coder). */
  readonly localOnlyUsage?: boolean;
  /** True when SSH/Coder remote usage & conversation discovery is supported. */
  readonly supportsRemoteUsage?: boolean;
  /** True when a local resumed session with a known id can attach usage immediately. */
  readonly trackUsageOnLocalResume?: boolean;
  /** True when a local session watcher should run one final check on CLI exit. */
  readonly finalCheckOnExit?: boolean;
  /** True when a detected local id should immediately register with `usageService`. */
  readonly trackUsageOnDetect?: boolean;
  transcriptExists?(workingDir: string, sessionId: string, env: Record<string, string>): Promise<boolean> | boolean;
  listTranscripts?(workingDir: string): Promise<TranscriptInfo[]> | TranscriptInfo[];
  detectNewSession?(ctx: DetectSessionContext): DetectHandle | null;
  releaseSessionClaim?(sessionId: string | null | undefined): void;
}

const ADAPTERS: Record<CliToolId, CliAdapter> = {
  claude: {
    id: 'claude',
    assignsIdBeforeLaunch: true,
    supportsRemoteResume: true,
    supportsRemoteUsage: true,
    transcriptExists: (workingDir, sessionId) => claudeTranscriptExists(workingDir, sessionId),
    listTranscripts: workingDir => listClaudeTranscripts(workingDir),
  },
  codex: {
    id: 'codex',
    assignsIdBeforeLaunch: false,
    supportsRemoteResume: true,
    supportsRemoteUsage: true,
    finalCheckOnExit: true,
    trackUsageOnDetect: true,
    transcriptExists: (workingDir, sessionId) => codexTranscriptExists(workingDir, sessionId),
    listTranscripts: workingDir => listCodexTranscripts(workingDir),
    detectNewSession: ({ workingDir }) => detectNewCodexSession({ workingDir }),
    releaseSessionClaim: id => releaseCodexSessionClaim(id),
  },
  grok: {
    id: 'grok',
    assignsIdBeforeLaunch: true,
    supportsRemoteResume: true,
    trackUsageOnLocalResume: true,
    transcriptExists: (workingDir, sessionId, env) => grokTranscriptExists(workingDir, sessionId, getGrokHome(env)),
    listTranscripts: workingDir => listGrokTranscripts(workingDir),
  },
  antigravity: {
    id: 'antigravity',
    assignsIdBeforeLaunch: false,
    supportsRemoteResume: true,
    supportsRemoteUsage: true,
    trackUsageOnLocalResume: true,
    finalCheckOnExit: true,
    trackUsageOnDetect: true,
    transcriptExists: (_workingDir, sessionId) => antigravityTranscriptExists(sessionId),
    listTranscripts: workingDir => listAntigravityTranscripts(workingDir),
    // Antigravity hooks report the exact id; fall back to the folder watcher without hooks.
    detectNewSession: ({ workingDir, hookCapable }) => (
      hookCapable ? null : detectNewAntigravitySession({ workingDir })
    ),
    releaseSessionClaim: id => releaseAntigravitySessionClaim(id),
  },
  opencode: {
    id: 'opencode',
    assignsIdBeforeLaunch: false,
    supportsRemoteResume: true,
    localOnlyUsage: true,
    trackUsageOnLocalResume: true,
    trackUsageOnDetect: true,
    transcriptExists: (workingDir, sessionId, env) => opencodeTranscriptExists(workingDir, sessionId, env),
    listTranscripts: workingDir => listOpencodeTranscripts(workingDir),
    detectNewSession: ({ workingDir, env }) => detectNewOpencodeSession({ workingDir, env }),
    releaseSessionClaim: id => releaseOpencodeSessionClaim(id),
  },
  copilot: {
    id: 'copilot',
    assignsIdBeforeLaunch: false,
    supportsRemoteResume: false,
    transcriptExists: (workingDir, sessionId) => copilotTranscriptExists(workingDir, sessionId),
    listTranscripts: workingDir => listCopilotTranscripts(workingDir),
    detectNewSession: ({ workingDir }) => detectNewCopilotSession({ workingDir }),
    releaseSessionClaim: id => releaseCopilotSessionClaim(id),
  },
  custom: {
    id: 'custom',
    assignsIdBeforeLaunch: false,
    supportsRemoteResume: false,
  },
};

export function getCliAdapter(cliTool: CliToolId): CliAdapter {
  return ADAPTERS[cliTool] ?? ADAPTERS.custom;
}
