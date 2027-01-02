import { app } from 'electron';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { IPC } from '../../shared/constants';
import { PIP_AI_BACKENDS, PIP_AI_EVENTS, PIP_SETTINGS_KEY, readPipSettings, type PipAiBackend, type PipBackendStatus, type PipCommentRequest } from '../../shared/pip';
import { createTrustedIpc } from './trusted-ipc';
import type { HandlerContext } from './helpers';
import { getDb } from '../db/database';
import { pipBackend } from '../pip/backends';
import { PipCommentService, setPipCommentService } from '../pip/comment-service';
import { readRecentOpenCodePrompt, readRecentPrompt } from '../pip/prompt-context';
import { sessionManager } from '../session/session-manager';
import { getEnvironment } from '../db/environment-repo';
import { usageService } from '../usage/usage-service';

export function validatePipRequest(raw: unknown): PipCommentRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid Pip event.');
  const value = raw as Record<string, unknown>;
  if (Object.keys(value).some(key => key !== 'event' && key !== 'sessionId')
    || !PIP_AI_EVENTS.includes(value.event as never)
    || (value.sessionId !== null && (typeof value.sessionId !== 'string' || !value.sessionId || value.sessionId.length > 200))) {
    throw new Error('Invalid Pip event.');
  }
  return { event: value.event as PipCommentRequest['event'], sessionId: value.sessionId as string | null };
}

export function validatePipBackend(raw: unknown): PipAiBackend {
  if (!PIP_AI_BACKENDS.includes(raw as never)) throw new Error('Invalid Pip backend.');
  return raw as PipAiBackend;
}

async function pipWorkspace(): Promise<string> {
  const cwd = path.join(app.getPath('userData'), 'pip-workspace');
  await mkdir(cwd, { recursive: true });
  return cwd;
}

/**
 * The latest prompt submitted in a local session, from the source usage already attributed to it.
 * Remote sessions, and CLIs without a supported local source (Copilot, Custom), share activity only.
 */
async function readSessionPrompt(sessionId: string): Promise<string | null> {
  const session = sessionManager.getSession(sessionId);
  const env = session?.environmentId ? getEnvironment(session.environmentId) : null;
  if (!session || (session.environmentId && env?.type !== 'local')) return null;
  const id = session.usageSessionId ?? session.toolSessionId ?? session.claudeSessionId;
  if (!id) return null;
  const tool = session.cliTool ?? 'claude';
  if (tool === 'claude' || tool === 'codex' || tool === 'antigravity') {
    const file = usageService.getLocalTranscriptPath(id);
    return file ? readRecentPrompt(file).catch(() => null) : null;
  }
  if (tool === 'opencode') {
    const db = usageService.getLocalOpenCodeDatabase(id);
    return db ? readRecentOpenCodePrompt(db, id) : null;
  }
  return null;
}

export function registerPipHandlers(ctx: HandlerContext): void {
  const ipc = createTrustedIpc(ctx.mainWindow);
  const service = new PipCommentService({
    settings: () => readPipSettings(getDb().config[PIP_SETTINGS_KEY] ?? null),
    async generate(request, settings, signal) {
      const cwd = await pipWorkspace();
      // Attention is about another session, so it never carries this one's prompt.
      const prompt = settings.sharePrompts && request.sessionId && request.event !== 'attention'
        ? await readSessionPrompt(request.sessionId) : null;
      return pipBackend(settings.aiBackend).generate({ cwd, event: request.event, personality: settings.personality, prompt }, signal);
    },
  });
  setPipCommentService(service);
  ctx.mainWindow.on('closed', () => service.cancel());
  ctx.mainWindow.on('hide', () => service.cancel());
  ctx.mainWindow.on('minimize', () => service.cancel());
  ctx.mainWindow.webContents.on('render-process-gone', () => service.cancel());
  ipc.handle(IPC.PIP_COMMENT, (_event, raw: unknown) => {
    const request = validatePipRequest(raw);
    if (!ctx.mainWindow.isVisible() || ctx.mainWindow.isMinimized()) {
      return { status: 'paused', line: null, model: null, reason: 'AI comments paused while Tether is hidden.' };
    }
    return service.comment(request);
  });
  ipc.handle(IPC.PIP_CANCEL_COMMENT, () => service.cancel());
  let checking: AbortController | null = null;
  ipc.handle(IPC.PIP_BACKEND_STATUS, async (_event, raw: unknown): Promise<PipBackendStatus> => {
    const backend = validatePipBackend(raw);
    // Only the latest check matters, so picking another backend abandons the previous one.
    checking?.abort();
    const controller = new AbortController();
    checking = controller;
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      return await pipBackend(backend).status(await pipWorkspace(), controller.signal);
    } catch {
      return { backend, ready: false, detail: 'Could not check sign-in. Using local quips.' };
    } finally {
      clearTimeout(timer);
      if (checking === controller) checking = null;
    }
  });
}
