import fs from 'node:fs/promises';
import path from 'node:path';
import type { CliToolId } from '../../shared/cli-tools';
import { getEnvironment } from '../db/environment-repo';
import { transcriptPath } from '../claude/transcripts';
import { getCodexSessionsRoot } from '../codex/transcripts';
import { antigravityTranscriptFilePath } from '../antigravity/usage-reader';
import { grokLastTurnSummaryPath } from '../grok/usage-reader';
import type { Session } from '../session/session-manager';
import { asRecord, oneLine, parseLine, type Json } from '../transcripts/json-lines';
import { OUTPUT_MARKER, remoteShells, type RemoteShell } from './remote-shell';

/** The reply is at the end, so only the end is read. */
const TAIL_BYTES = 256 * 1024;
const MAX_REPLY = 240;
const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{7,127}$/;

type ReplySession = Pick<Session, 'environmentId' | 'workingDir' | 'cliTool' | 'toolSessionId' | 'grokHome'>;
type HistoryCli = Extract<CliToolId, 'claude' | 'codex' | 'antigravity'>;
const GROK_SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Prints the last Grok turn summary, or nothing. */
export const GROK_REPLY_SCRIPT = [
  'home="$2"',
  '[ -n "$home" ] || home="${GROK_HOME:-$HOME/.grok}"',
  'f="$home/agent-host/sessions/$1/grok-last-turn-summary"',
  String.raw`printf "%s\n" ${OUTPUT_MARKER}`,
  '[ -f "$f" ] && cat "$f"',
].join('; ');

/** Arguments: CLI, conversation id. Prints the end of its history file, or nothing. */
export const TAIL_SCRIPT = [
  'case "$1" in '
    + 'claude) f=$(find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" -type f -name "*$2.jsonl" 2>/dev/null | head -n 1);; '
    + 'antigravity) d="${ANTIGRAVITY_HOME:-$HOME/.gemini/antigravity-cli}/brain/$2/.system_generated/logs"; f="$d/transcript_full.jsonl"; [ -f "$f" ] || f="$d/transcript.jsonl"; [ -f "$f" ] || f="";; '
    + '*) f=$(find "${CODEX_HOME:-$HOME/.codex}/sessions" -type f -name "*$2.jsonl" 2>/dev/null | head -n 1);; esac',
  `printf "%s\\n" ${OUTPUT_MARKER}`,
  `[ -z "$f" ] || tail -c ${TAIL_BYTES} "$f"`,
].join('; ');

/** What the assistant says in one history line, if anything. */
function replyIn(entry: Json): string | undefined {
  if (entry.type === 'PLANNER_RESPONSE' && entry.source === 'MODEL' && typeof entry.content === 'string') {
    const text = entry.content.trim();
    return text || undefined;
  }
  const message = asRecord(entry.type === 'assistant' && !entry.isSidechain ? entry.message : entry.payload);
  if (!message || (entry.type !== 'assistant' && (message.type !== 'message' || message.role !== 'assistant'))) return undefined;
  if (!Array.isArray(message.content)) return undefined;
  const text = message.content.map(asRecord)
    .map(part => (part?.type === 'text' || part?.type === 'output_text') && typeof part.text === 'string' ? part.text : '')
    .join('\n').trim();
  return text || undefined;
}

/** The last reply in a piece of history, as one plain line. */
export function findLastReply(history: string): string | null {
  for (const line of history.split('\n').reverse()) {
    const entry = parseLine(line);
    const reply = entry && replyIn(entry);
    // Markdown marks are noise in a single line of plain text.
    if (reply) return oneLine(reply.replace(/^#+\s+/gm, '').replace(/\*\*|`/g, ''), MAX_REPLY);
  }
  return null;
}

/** Codex files its history by date, newest last. */
async function findCodexHistory(id: string): Promise<string | null> {
  const files = await fs.readdir(getCodexSessionsRoot(), { recursive: true });
  const found = files.find(file => file.endsWith(`-${id}.jsonl`));
  return found ? path.join(getCodexSessionsRoot(), found) : null;
}

async function readTail(file: string): Promise<string> {
  const handle = await fs.open(file, 'r');
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, TAIL_BYTES);
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, size - length);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}

export function readRemoteHistory(shell: RemoteShell, cli: HistoryCli, id: string): Promise<string> {
  return shell.run(TAIL_SCRIPT, [cli, id]);
}

async function resolveLocalHistoryPath(
  cli: 'claude' | 'codex' | 'antigravity',
  workingDir: string,
  id: string,
): Promise<string | null> {
  if (cli === 'claude') return transcriptPath(workingDir, id);
  if (cli === 'codex') return findCodexHistory(id);
  return antigravityTranscriptFilePath(id);
}

function plainReply(text: string): string | null {
  const line = oneLine(text.replace(/^#+\s+/gm, '').replace(/\*\*|`/g, ''), MAX_REPLY);
  return line || null;
}

async function grokLastReply(id: string, { environmentId, workingDir, grokHome }: ReplySession): Promise<string | null> {
  if (!GROK_SESSION_ID_RE.test(id)) return null;
  const env = environmentId ? getEnvironment(environmentId) : null;
  if (env && env.type !== 'local') {
    const workspace = env.type === 'coder' ? workingDir.split('::')[0] : '';
    const text = await remoteShells.use(env.id, workspace, shell => shell.run(GROK_REPLY_SCRIPT, [id, grokHome ?? '']));
    return plainReply(text);
  }
  const file = grokLastTurnSummaryPath(id, grokHome);
  if (!file) return null;
  try {
    return plainReply(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The last thing a session's CLI said, for the "While you were away" list.
 * `null` when it has no readable history, which is not an error.
 */
export async function lastReply(session: ReplySession): Promise<string | null> {
  const { cliTool: cli, toolSessionId: id } = session;
  if (!id) return null;
  if (cli === 'grok') return grokLastReply(id, session);
  if ((cli !== 'claude' && cli !== 'codex' && cli !== 'antigravity') || !SESSION_ID_RE.test(id)) return null;
  const env = session.environmentId ? getEnvironment(session.environmentId) : null;
  if (env && env.type !== 'local') {
    const workspace = env.type === 'coder' ? session.workingDir.split('::')[0] : '';
    return findLastReply(await remoteShells.use(env.id, workspace, shell => readRemoteHistory(shell, cli, id)));
  }
  const file = await resolveLocalHistoryPath(cli, session.workingDir, id);
  return file ? findLastReply(await readTail(file)) : null;
}
