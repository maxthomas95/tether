import fs from 'node:fs';
import path from 'node:path';
import { parseJsonlFile, type ClaudeMessageCheckpoint, type ParsedMessage } from '../usage/jsonl-parser';

/** How far one subagent transcript has been counted. */
export interface SubagentUsageCursor {
  offset: number;
  lastMessage: ClaudeMessageCheckpoint | null;
}

/** Cursors by file path relative to the session's `subagents` folder, with `/` separators. */
export type SubagentUsageCursors = Record<string, SubagentUsageCursor>;

const AGENT_FILE_RE = /^agent-[A-Za-z0-9_-]{1,64}\.jsonl$/;
/** Workflow runs nest their agents: `workflows/<run>/agent-<id>.jsonl`. */
const MAX_DEPTH = 2;

function listAgentFiles(dir: string, prefix: string, depth: number, found: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return; // Most sessions have no subagents folder.
  }
  for (const entry of entries) {
    if (entry.isFile() && AGENT_FILE_RE.test(entry.name)) found.push(prefix + entry.name);
    else if (entry.isDirectory() && depth < MAX_DEPTH) listAgentFiles(path.join(dir, entry.name), `${prefix}${entry.name}/`, depth + 1, found);
  }
}

/** `<project>/<sessionId>.jsonl` keeps its subagent transcripts in `<project>/<sessionId>/subagents`. */
function subagentsDir(transcriptFile: string): string {
  return path.join(transcriptFile.replace(/\.jsonl$/i, ''), 'subagents');
}

export interface SubagentUsageRead {
  messages: ParsedMessage[];
  cursors: SubagentUsageCursors;
  /** True when a cursor moved, even without new usage. */
  advanced: boolean;
  /** A counted file became shorter, so its earlier usage must be counted again. */
  rewritten: boolean;
}

/** Read usage added to a session's subagent transcripts since `cursors`. */
export function readSubagentUsage(transcriptFile: string, cursors: SubagentUsageCursors): SubagentUsageRead {
  const root = subagentsDir(transcriptFile);
  const files: string[] = [];
  listAgentFiles(root, '', 0, files);

  const next: SubagentUsageCursors = { ...cursors };
  const messages: ParsedMessage[] = [];
  let advanced = false;
  for (const relative of files) {
    const file = path.join(root, ...relative.split('/'));
    const cursor = cursors[relative] ?? { offset: 0, lastMessage: null };
    let size: number;
    try {
      size = fs.statSync(file).size;
    } catch {
      continue;
    }
    if (size < cursor.offset) return { messages: [], cursors, advanced: false, rewritten: true };
    if (size === cursor.offset) continue;
    const result = parseJsonlFile(file, cursor.offset, cursor.lastMessage);
    if (result.newByteOffset === cursor.offset) continue;
    next[relative] = { offset: result.newByteOffset, lastMessage: result.lastMessage };
    messages.push(...result.messages);
    advanced = true;
  }
  return { messages, cursors: next, advanced, rewritten: false };
}
