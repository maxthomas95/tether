import { app } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import type { TranscriptInfo } from '../../shared/types';

/**
 * Grok Build keeps each conversation in its own directory, named by its UUID:
 *
 *   2.x  <grok home>/agent-host/sessions/<uuid>/meta.json
 *        { title, updatedAtMs, workspacePaths: [cwd, …], isArchived, … }
 *   1.x  <grok home>/sessions/<url-encoded cwd>/<uuid>/summary.json
 *        { session_summary, updated_at, … }; a cwd too long to encode is in `.cwd`
 *
 * The 2.x layout was observed with 2.0.31; its bundled docs still describe the
 * 1.x one. Both are read because 2.x can also resume conversations 1.x saved.
 *
 * Grok writes the directory when its prompt opens, before anything is said. Such
 * a conversation has no title, and there is nothing in it to resume.
 */

const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `GROK_HOME` from the launch environment wins, as it does for the CLI itself. */
export function getGrokHome(env: Record<string, string | undefined> = {}): string {
  return env.GROK_HOME || process.env.GROK_HOME || path.join(app.getPath('home'), '.grok');
}

interface GrokConversation {
  id: string;
  cwd: string;
  title: string;
  updatedAtMs: number;
  dir: string;
  archived: boolean;
}

function normalizeCwd(cwd: string): string {
  const resolved = path.resolve(cwd);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function truncatePreview(text: string): string {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  return trimmed.length > 200 ? `${trimmed.slice(0, 200)}…` : trimmed;
}

function readJsonObject(filePath: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function listDirs(root: string): string[] {
  try {
    return fs.readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
  } catch {
    return [];
  }
}

function readCurrent(grokHome: string, id: string): GrokConversation | null {
  const dir = path.join(grokHome, 'agent-host', 'sessions', id);
  const meta = readJsonObject(path.join(dir, 'meta.json'));
  const cwd = Array.isArray(meta?.workspacePaths) ? meta.workspacePaths[0] : undefined;
  if (!meta || typeof cwd !== 'string' || !cwd || typeof meta.title !== 'string' || !meta.title.trim()) return null;
  return {
    id, cwd, dir,
    title: meta.title,
    updatedAtMs: typeof meta.updatedAtMs === 'number' ? meta.updatedAtMs : 0,
    archived: meta.isArchived === true,
  };
}

function legacyGroupCwd(groupDir: string): string | null {
  try {
    return fs.readFileSync(path.join(groupDir, '.cwd'), 'utf-8').trim() || null;
  } catch { /* the usual case: the directory name is the encoded path */ }
  try {
    return decodeURIComponent(path.basename(groupDir));
  } catch {
    return null;
  }
}

function readLegacy(groupDir: string, cwd: string, id: string): GrokConversation | null {
  const dir = path.join(groupDir, id);
  const summary = readJsonObject(path.join(dir, 'summary.json'));
  if (!summary || typeof summary.session_summary !== 'string' || !summary.session_summary.trim()) return null;
  const updated = typeof summary.updated_at === 'string' ? Date.parse(summary.updated_at) : NaN;
  return { id, cwd, dir, title: summary.session_summary, updatedAtMs: Number.isNaN(updated) ? 0 : updated, archived: false };
}

/** Group directories of the 1.x layout that belong to `target` (a normalized cwd). */
function legacyGroups(grokHome: string, target: string): Array<{ groupDir: string; cwd: string }> {
  const root = path.join(grokHome, 'sessions');
  return listDirs(root).flatMap(name => {
    const groupDir = path.join(root, name);
    const cwd = legacyGroupCwd(groupDir);
    return cwd && normalizeCwd(cwd) === target ? [{ groupDir, cwd }] : [];
  });
}

/** Conversations started in `cwd`, newest first. Archived ones are left out, as in Grok's own picker. */
export function listGrokTranscripts(cwd: string, limit = 50, grokHome = getGrokHome()): TranscriptInfo[] {
  const target = normalizeCwd(cwd);
  const found = new Map<string, GrokConversation>();
  for (const { groupDir, cwd: groupCwd } of legacyGroups(grokHome, target)) {
    for (const id of listDirs(groupDir).filter(name => SESSION_ID_RE.test(name))) {
      const conversation = readLegacy(groupDir, groupCwd, id);
      if (conversation) found.set(id, conversation);
    }
  }
  const root = path.join(grokHome, 'agent-host', 'sessions');
  for (const id of listDirs(root).filter(name => SESSION_ID_RE.test(name))) {
    const conversation = readCurrent(grokHome, id);
    if (!conversation || normalizeCwd(conversation.cwd) !== target) continue;
    if (conversation.archived) found.delete(id);
    else found.set(id, conversation);
  }
  return [...found.values()]
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
    .slice(0, limit)
    .map(({ id, title, updatedAtMs, dir }) => ({
      id,
      mtime: new Date(updatedAtMs).toISOString(),
      preview: truncatePreview(title),
      cliTool: 'grok',
      sourcePath: dir,
    }));
}

/**
 * Whether `grok --resume <id>` has a conversation to open in `cwd`. Given an
 * unknown id, Grok opens its own picker over an unrelated new session, so
 * callers start fresh instead.
 */
export function grokTranscriptExists(cwd: string, sessionId: string, grokHome = getGrokHome()): boolean {
  // Only full UUIDs reach the filesystem, never paths or titles.
  if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) return false;
  const target = normalizeCwd(cwd);
  const current = readCurrent(grokHome, sessionId);
  if (current) return normalizeCwd(current.cwd) === target;
  return legacyGroups(grokHome, target).some(({ groupDir, cwd: groupCwd }) => readLegacy(groupDir, groupCwd, sessionId) !== null);
}
