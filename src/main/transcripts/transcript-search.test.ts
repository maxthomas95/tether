import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildFtsMatchQuery,
  readTranscriptPreview,
  searchTranscripts,
} from './transcript-search';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-transcript-search-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function createAntigravityFixture(home: string, id: string, cwd: string): void {
  fs.mkdirSync(path.join(home, 'conversations'), { recursive: true });
  fs.writeFileSync(path.join(home, 'conversations', `${id}.db`), '');

  const logsDir = path.join(home, 'brain', id, '.system_generated', 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  fs.writeFileSync(
    path.join(logsDir, 'transcript_full.jsonl'),
    [
      JSON.stringify({ type: 'USER_INPUT', content: 'Debug SSH keepalive timeout in pool', created_at: '2027-01-02T01:00:00Z' }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'Found the keepaliveInterval option in ssh-connect-config.ts.', created_at: '2027-01-02T01:01:00Z' }),
    ].join('\n'),
  );

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
  const db = new DatabaseSync(path.join(home, 'conversation_summaries.db'));
  db.exec(`
    CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      preview TEXT NOT NULL DEFAULT '',
      step_count INTEGER NOT NULL DEFAULT 0,
      last_modified_time TEXT NOT NULL,
      workspace_uris TEXT NOT NULL,
      parent_conversation_id TEXT NOT NULL DEFAULT ''
    );
    CREATE VIRTUAL TABLE conversations_fts USING fts5(
      conversation_id UNINDEXED,
      title,
      user_body,
      agent_body,
      tokenize = 'unicode61 remove_diacritics 2',
      prefix = '1 2 3'
    );
  `);
  db.prepare(`
    INSERT INTO conversation_summaries (conversation_id, title, preview, step_count, last_modified_time, workspace_uris, parent_conversation_id)
    VALUES (?, ?, ?, ?, ?, ?, '')
  `).run(
    id,
    'SSH keepalive timeout',
    'Debug SSH keepalive timeout in pool',
    12,
    '2027-01-02 01:01:00+00:00',
    JSON.stringify([pathToFileURL(cwd).href]),
  );
  db.prepare(`
    INSERT INTO conversations_fts (conversation_id, title, user_body, agent_body)
    VALUES (?, ?, ?, ?)
  `).run(
    id,
    'SSH keepalive timeout',
    'Debug SSH keepalive timeout in pool',
    'Found the keepaliveInterval option in ssh-connect-config.ts.',
  );
  db.close();
}

describe('buildFtsMatchQuery', () => {
  it('quotes punctuation-heavy tokens safely and prefixes the last alphanumeric token', () => {
    expect(buildFtsMatchQuery('ssh:keepalive "drop" pool')).toBe('"ssh:keepalive" "drop" "pool"*');
    expect(buildFtsMatchQuery('   ')).toBe('');
  });
});

describe('searchTranscripts and readTranscriptPreview', () => {
  it('searches across Antigravity FTS5, Claude JSONL, and Codex JSONL with usage enrichment', async () => {
    const agyHome = path.join(tmpDir, 'agy');
    const agyId = '11111111-1111-4111-8111-111111111111';
    const claudeId = '22222222-2222-4222-8222-222222222222';
    const codexId = '33333333-3333-4333-8333-333333333333';
    const repoDir = path.join(tmpDir, 'repo');
    fs.mkdirSync(repoDir, { recursive: true });

    createAntigravityFixture(agyHome, agyId, repoDir);

    const claudeFile = path.join(tmpDir, `${claudeId}.jsonl`);
    fs.writeFileSync(
      claudeFile,
      [
        JSON.stringify({ type: 'user', cwd: repoDir, timestamp: '2027-01-02T02:00:00Z', message: { role: 'user', content: 'Fix keepalive probe reconnect race' } }),
        JSON.stringify({ type: 'assistant', timestamp: '2027-01-02T02:01:00Z', message: { role: 'assistant', content: [{ type: 'text', text: 'Updated keepalive backoff timer.' }] } }),
      ].join('\n'),
    );

    const codexFile = path.join(tmpDir, `${codexId}.jsonl`);
    fs.writeFileSync(
      codexFile,
      [
        JSON.stringify({ type: 'event_msg', timestamp: '2027-01-02T03:00:00Z', payload: { type: 'user_message', message: 'Audit keepalive retries on Coder' } }),
        JSON.stringify({ type: 'event_msg', timestamp: '2027-01-02T03:01:00Z', payload: { type: 'agent_message', message: 'Verified keepalive retry cap is 3.' } }),
      ].join('\n'),
    );

    const deps = {
      antigravityHome: agyHome,
      scanClaude: () => [{ filePath: claudeFile, projectDirName: 'repo', sessionId: claudeId, size: 300, mtimeMs: Date.parse('2027-01-02T02:01:00Z') }],
      scanCodex: () => [{ filePath: codexFile, sessionId: codexId, cwd: repoDir, size: 300, mtimeMs: Date.parse('2027-01-02T03:01:00Z') }],
      getSessionUsage: (id: string) => id === claudeId
        ? {
            sessionId: claudeId,
            cliTool: 'claude' as const,
            inputTokens: 100,
            outputTokens: 50,
            cacheCreationTokens: 0,
            cacheReadTokens: 0,
            totalCost: 0.42,
            models: [],
            currentModel: 'claude-sonnet-4-6',
            messageCount: 6,
            firstMessageAt: null,
            lastMessageAt: null,
            parsedByteOffset: 0,
          }
        : null,
    };

    const all = await searchTranscripts('keepalive', 'all', deps);
    expect(all.hits.map(h => h.cliTool)).toEqual(['codex', 'claude', 'antigravity']);
    expect(all.hits[0].source).toBe('scan');
    expect(all.hits[1].model).toBe('claude-sonnet-4-6');
    expect(all.hits[1].totalCost).toBe(0.42);
    expect(all.hits[2].source).toBe('fts5');

    const onlyAgy = await searchTranscripts('keepalive', 'antigravity', deps);
    expect(onlyAgy.hits).toHaveLength(1);
    expect(onlyAgy.hits[0].sessionId).toBe(agyId);

    const agyPreview = await readTranscriptPreview('antigravity', repoDir, agyId, deps);
    expect(agyPreview?.entries).toHaveLength(2);
    expect(agyPreview?.entries[0].role).toBe('user');
    expect(agyPreview?.entries[1].text).toContain('keepaliveInterval');

    const claudePreview = await readTranscriptPreview('claude', repoDir, claudeId, deps);
    expect(claudePreview?.entries).toHaveLength(2);
    expect(claudePreview?.title).toContain('keepalive');

    const codexPreview = await readTranscriptPreview('codex', repoDir, codexId, deps);
    expect(codexPreview?.entries).toHaveLength(2);
    expect(codexPreview?.entries[1].text).toContain('retry cap');
  });
});
