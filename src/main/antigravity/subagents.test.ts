import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listAntigravitySubagents, readAntigravityChildTranscript } from './subagents';

const PARENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CHILD_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const GRANDCHILD_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

let home: string;

function writeTranscript(id: string, steps: unknown[]): void {
  const dir = path.join(home, 'brain', id, '.system_generated', 'logs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'transcript_full.jsonl'), steps.map(s => JSON.stringify(s)).join('\n') + '\n', 'utf8');
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-agy-sub-'));
  const db = new DatabaseSync(path.join(home, 'conversation_summaries.db'));
  db.exec(`
    CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      preview TEXT NOT NULL DEFAULT '',
      last_modified_time TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT '',
      agent_name TEXT NOT NULL DEFAULT '',
      not_fully_idle INTEGER NOT NULL DEFAULT 0,
      killed INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE conversation_parents (
      conversation_id TEXT PRIMARY KEY,
      parent_id TEXT NOT NULL
    ) WITHOUT ROWID;
  `);
  const summary = db.prepare(`
    INSERT INTO conversation_summaries (conversation_id, title, preview, last_modified_time, status, agent_name, not_fully_idle, killed)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const link = db.prepare('INSERT INTO conversation_parents (conversation_id, parent_id) VALUES (?, ?)');

  summary.run(CHILD_ID, 'Audit transport layer', '', '2027-01-02 05:25:00+00:00', 'CASCADE_RUN_STATUS_IDLE', 'research', 0, 0);
  summary.run(GRANDCHILD_ID, 'Check SSH handshake', '', '2027-01-02 05:26:00+00:00', 'CASCADE_RUN_STATUS_RUNNING', 'scout', 1, 0);
  link.run(CHILD_ID, PARENT_ID);
  link.run(GRANDCHILD_ID, CHILD_ID);
  db.close();

  writeTranscript(CHILD_ID, [
    { step_index: 0, type: 'USER_INPUT', source: 'USER_EXPLICIT', content: 'Audit the SSH transport', created_at: '2027-01-02T05:24:00Z' },
    {
      step_index: 1, type: 'PLANNER_RESPONSE', source: 'MODEL', model: 'gemini-4-neon-high',
      input_tokens: 1200, cache_read_tokens: 300, output_tokens: 150, response_id: 'r1',
      content: 'Inspecting files now.',
      tool_calls: [{ name: 'read_file', args: { Path: 'C:/repo/tether/src/main/transport/ssh-transport.ts' } }],
      created_at: '2027-01-02T05:24:10Z',
    },
    {
      step_index: 3, type: 'PLANNER_RESPONSE', source: 'MODEL', model: 'gemini-4-neon-high',
      input_tokens: 1400, cache_read_tokens: 1500, output_tokens: 220, response_id: 'r2',
      content: 'All checks passed cleanly.',
      created_at: '2027-01-02T05:25:00Z',
    },
  ]);
  writeTranscript(GRANDCHILD_ID, [
    { step_index: 0, type: 'USER_INPUT', source: 'USER_EXPLICIT', content: 'Check handshake', created_at: '2027-01-02T05:25:10Z' },
    {
      step_index: 1, type: 'PLANNER_RESPONSE', source: 'MODEL', model: 'gemini-4-carbon-low',
      input_tokens: 400, cache_read_tokens: 0, output_tokens: 60, response_id: 'g1',
      content: 'Working on it...',
      created_at: '2027-01-02T05:26:00Z',
    },
  ]);
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

describe('Antigravity subagent reader', () => {
  it('lists direct and nested children in parent-first order with tokens and state', () => {
    const list = listAntigravitySubagents(PARENT_ID, home);
    expect(list.total).toBe(2);
    expect(list.agents).toHaveLength(2);
    expect(list.agents[0]).toMatchObject({
      source: 'antigravity-subagent',
      id: CHILD_ID,
      agentType: 'research',
      description: 'Audit transport layer',
      model: 'gemini-4-neon-high',
      depth: 1,
      parentId: undefined,
      state: 'done',
      tokens: { input: 2600, output: 370, cacheRead: 1800, cacheWrite: 0 },
    });
    expect(list.agents[1]).toMatchObject({
      source: 'antigravity-subagent',
      id: GRANDCHILD_ID,
      agentType: 'scout',
      depth: 2,
      parentId: CHILD_ID,
      state: 'running',
    });
  });

  it('builds a docked transcript digest with result only for finished agents', () => {
    const list = listAntigravitySubagents(PARENT_ID, home);
    const doneDigest = readAntigravityChildTranscript(list.agents[0], home);
    expect(doneDigest).toMatchObject({
      prompt: 'Audit the SSH transport',
      result: 'All checks passed cleanly.',
      truncated: false,
    });
    expect(doneDigest?.entries).toEqual([
      { kind: 'text', text: 'Inspecting files now.' },
      { kind: 'tool', name: 'read_file', summary: 'C:/repo/tether/src/main/transport/ssh-transport.ts' },
    ]);

    const runningDigest = readAntigravityChildTranscript(list.agents[1], home);
    expect(runningDigest?.result).toBeNull();
    expect(runningDigest?.entries).toEqual([{ kind: 'text', text: 'Working on it...' }]);
  });
});
