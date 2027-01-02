import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TranscriptInfo } from '../../shared/types';

/**
 * Antigravity CLI (`agy`, Google's successor to Gemini CLI) keeps its data in
 * `~/.gemini/antigravity-cli`:
 *
 *   conversations/<uuid>.db      one SQLite file per conversation
 *   conversation_summaries.db    an index with title, folder and parent
 *
 * Observed with 1.6.7; neither file is documented. The home folder can't be
 * moved with an environment variable.
 */

type Row = Record<string, unknown>;

const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `~/.gemini`, shared by the CLI and the Antigravity apps. */
export function getGeminiHome(): string {
  return path.join(os.homedir(), '.gemini');
}

export function getAntigravityHome(geminiHome = getGeminiHome()): string {
  return path.join(geminiHome, 'antigravity-cli');
}

function normalizeCwd(cwd: string): string {
  const resolved = path.resolve(cwd);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function truncatePreview(text: string): string {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  return trimmed.length > 200 ? `${trimmed.slice(0, 200)}…` : trimmed;
}

function conversationFile(home: string, id: string): string {
  return path.join(home, 'conversations', `${id}.db`);
}

/** `workspace_uris` is a JSON array of `file:///` URLs. */
function isInFolder(workspaceUris: unknown, target: string): boolean {
  if (typeof workspaceUris !== 'string') return false;
  try {
    const uris: unknown = JSON.parse(workspaceUris);
    return Array.isArray(uris) && uris.some(uri => typeof uri === 'string' && normalizeCwd(fileURLToPath(uri)) === target);
  } catch {
    return false;
  }
}

/** Top-level conversations; one the CLI never finished indexing has no steps. */
function readSummaries(home: string): Row[] {
  const file = path.join(home, 'conversation_summaries.db');
  if (!fs.existsSync(file)) return [];
  let db: import('node:sqlite').DatabaseSync | undefined;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
    db = new DatabaseSync(file, { readOnly: true });
    return db.prepare(`
      SELECT conversation_id, title, preview, last_modified_time, workspace_uris
      FROM conversation_summaries
      WHERE parent_conversation_id = '' AND step_count > 0
    `).all() as Row[];
  } catch {
    // Locked, damaged, or a schema from another version: history is unavailable.
    return [];
  } finally {
    try { db?.close(); } catch { /* already closed */ }
  }
}

/** Conversations started in `cwd`, newest first. Subagents' own conversations are left out. */
export function listAntigravityTranscripts(cwd: string, limit = 50, home = getAntigravityHome()): TranscriptInfo[] {
  const target = normalizeCwd(cwd);
  const found: TranscriptInfo[] = [];
  for (const row of readSummaries(home)) {
    const id = row.conversation_id;
    if (typeof id !== 'string' || !SESSION_ID_RE.test(id) || !isInFolder(row.workspace_uris, target)) continue;
    const sourcePath = conversationFile(home, id);
    if (!fs.existsSync(sourcePath)) continue;
    // Stored as `2027-01-02 03:24:30.9575503+00:00`.
    const modified = Date.parse(String(row.last_modified_time).replace(' ', 'T'));
    found.push({
      id,
      mtime: new Date(Number.isNaN(modified) ? 0 : modified).toISOString(),
      preview: truncatePreview(String(row.title || row.preview || '')),
      cliTool: 'antigravity',
      sourcePath,
    });
  }
  return found.sort((a, b) => b.mtime.localeCompare(a.mtime)).slice(0, limit);
}

/** Ids of every saved conversation, in any folder. */
export function listAntigravityConversationIds(home = getAntigravityHome()): string[] {
  try {
    return fs.readdirSync(path.join(home, 'conversations'))
      .filter(name => name.endsWith('.db'))
      .map(name => name.slice(0, -'.db'.length));
  } catch {
    return [];
  }
}

/**
 * Whether `agy --conversation <id>` has something to open. It works from any
 * folder, and an in-pane `/resume` can bring in a conversation from another
 * one, so the folder is not compared.
 */
export function antigravityTranscriptExists(sessionId: string, home = getAntigravityHome()): boolean {
  // Only full UUIDs reach the filesystem.
  return typeof sessionId === 'string' && SESSION_ID_RE.test(sessionId) && fs.existsSync(conversationFile(home, sessionId));
}
