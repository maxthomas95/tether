import { createTrustedIpc } from './trusted-ipc';
import { IPC } from '../../shared/constants';
import type { CliToolId } from '../../shared/types';
import type {
  SessionDiffMode,
  SessionGitDiff,
  SessionHandoffContext,
  TranscriptPreview,
  TranscriptSearchResult,
} from '../../shared/workflows';
import { buildSessionHandoffContext, readSessionGitDiff } from '../git/session-diff';
import { readTranscriptPreview, searchTranscripts } from '../transcripts/transcript-search';
import { companionShellManager } from '../session/companion-shell-manager';
import { sessionManager } from '../session/session-manager';
import type { HandlerContext } from './helpers';

const VALID_CLI_FILTERS = new Set<CliToolId | 'all'>([
  'all', 'claude', 'codex', 'grok', 'antigravity', 'opencode', 'copilot', 'custom',
]);

function parseDiffMode(value: unknown): SessionDiffMode {
  return value === 'working' ? 'working' : 'since-launch';
}

function parseCliFilter(value: unknown): CliToolId | 'all' {
  return typeof value === 'string' && VALID_CLI_FILTERS.has(value as CliToolId | 'all')
    ? (value as CliToolId | 'all')
    : 'all';
}

function parseCliTool(value: unknown): CliToolId | null {
  if (typeof value !== 'string' || value === 'all') return null;
  return VALID_CLI_FILTERS.has(value as CliToolId) ? (value as CliToolId) : null;
}

export function registerWorkflowHandlers(ctx: HandlerContext): void {
  const ipc = createTrustedIpc(ctx.mainWindow);

  sessionManager.addLifecycleObserver({
    onRemoved: (sessionId) => {
      companionShellManager.kill(sessionId);
    },
  });

  ipc.handle(IPC.SESSION_GIT_DIFF, async (_event, sessionId: unknown, mode: unknown): Promise<SessionGitDiff> => {
    if (typeof sessionId !== 'string' || !sessionId) {
      throw new Error('Invalid session id');
    }
    const session = sessionManager.getSession(sessionId);
    if (!session) {
      throw new Error('Session not found');
    }
    return readSessionGitDiff(session, parseDiffMode(mode));
  });

  ipc.handle(IPC.SESSION_HANDOFF_CONTEXT, async (_event, sessionId: unknown): Promise<SessionHandoffContext | null> => {
    if (typeof sessionId !== 'string' || !sessionId) return null;
    const session = sessionManager.getSession(sessionId);
    if (!session) return null;
    return buildSessionHandoffContext(session);
  });

  ipc.handle(IPC.TRANSCRIPTS_SEARCH, async (_event, query: unknown, cliFilter: unknown): Promise<TranscriptSearchResult> => {
    const safeQuery = typeof query === 'string' ? query.slice(0, 300) : '';
    return searchTranscripts(safeQuery, parseCliFilter(cliFilter));
  });

  ipc.handle(IPC.TRANSCRIPTS_PREVIEW, async (
    _event,
    cliTool: unknown,
    workingDir: unknown,
    sessionId: unknown,
  ): Promise<TranscriptPreview | null> => {
    const tool = parseCliTool(cliTool);
    if (!tool || typeof workingDir !== 'string' || typeof sessionId !== 'string') return null;
    return readTranscriptPreview(tool, workingDir, sessionId);
  });

  ipc.handle(IPC.COMPANION_SHELL_OPEN, async (_event, sessionId: unknown, cols: unknown, rows: unknown) => {
    if (typeof sessionId !== 'string' || !sessionId) {
      throw new Error('Invalid session id');
    }
    const safeCols = typeof cols === 'number' && Number.isFinite(cols) ? Math.floor(cols) : 80;
    const safeRows = typeof rows === 'number' && Number.isFinite(rows) ? Math.floor(rows) : 16;
    return companionShellManager.open(sessionId, safeCols, safeRows, {
      onData: (id, data) => ctx.send(IPC.COMPANION_SHELL_DATA, id, data),
      onExit: (id, info) => ctx.send(IPC.COMPANION_SHELL_EXITED, id, info),
    });
  });

  ipc.on(IPC.COMPANION_SHELL_INPUT, (_event, sessionId: unknown, data: unknown) => {
    if (typeof sessionId !== 'string' || typeof data !== 'string') return;
    companionShellManager.write(sessionId, data);
  });

  ipc.on(IPC.COMPANION_SHELL_RESIZE, (_event, sessionId: unknown, cols: unknown, rows: unknown) => {
    if (typeof sessionId !== 'string' || typeof cols !== 'number' || typeof rows !== 'number') return;
    if (!Number.isFinite(cols) || !Number.isFinite(rows)) return;
    companionShellManager.resize(sessionId, Math.floor(cols), Math.floor(rows));
  });

  ipc.handle(IPC.COMPANION_SHELL_KILL, (_event, sessionId: unknown) => {
    if (typeof sessionId !== 'string' || !sessionId) return;
    companionShellManager.kill(sessionId);
  });
}
