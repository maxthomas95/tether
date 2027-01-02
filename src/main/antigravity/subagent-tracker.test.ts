import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AntigravitySubagentTracker } from './subagent-tracker';

const PARENT_ID = '11111111-2222-4333-8444-555555555555';
const CHILD_ID = '66666666-7777-4888-8999-aaaaaaaaaaaa';

let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-agy-tracker-'));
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
  db.prepare(`
    INSERT INTO conversation_summaries (conversation_id, title, last_modified_time, status, agent_name)
    VALUES (?, 'Check lint', '2027-01-02 05:25:00+00:00', 'CASCADE_RUN_STATUS_IDLE', 'research')
  `).run(CHILD_ID);
  db.prepare('INSERT INTO conversation_parents (conversation_id, parent_id) VALUES (?, ?)').run(CHILD_ID, PARENT_ID);
  db.close();

  const logsDir = path.join(home, 'brain', CHILD_ID, '.system_generated', 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  fs.writeFileSync(path.join(logsDir, 'transcript_full.jsonl'), [
    JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: 'Run lint', created_at: '2027-01-02T05:24:00Z' }),
    JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-low', input_tokens: 100, cache_read_tokens: 0, output_tokens: 20, content: 'Lint passed.', created_at: '2027-01-02T05:25:00Z' }),
  ].join('\n') + '\n', 'utf8');
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

describe('AntigravitySubagentTracker', () => {
  it('lists children, publishes updates, and returns transcripts for eligible local sessions', async () => {
    const tracker = new AntigravitySubagentTracker();
    const onUpdate = vi.fn();
    tracker.onUpdate(onUpdate);
    tracker.configure({
      isEnabled: () => true,
      home: () => home,
      resolve: id => id === 'pane-1'
        ? { cliTool: 'antigravity', nativeSessionId: PARENT_ID, local: true, alive: false }
        : null,
    });

    const list = await tracker.list('pane-1');
    expect(list.total).toBe(1);
    expect(tracker.has('pane-1', CHILD_ID)).toBe(true);
    expect(onUpdate).toHaveBeenCalledOnce();

    const digest = await tracker.getTranscript('pane-1', CHILD_ID);
    expect(digest?.result).toBe('Lint passed.');

    tracker.dispose();
  });

  it('returns empty for non-local or disabled sessions', async () => {
    const tracker = new AntigravitySubagentTracker();
    tracker.configure({
      isEnabled: () => false,
      home: () => home,
      resolve: () => ({ cliTool: 'antigravity', nativeSessionId: PARENT_ID, local: true, alive: false }),
    });
    expect((await tracker.list('pane-1')).total).toBe(0);
    tracker.dispose();
  });
});
