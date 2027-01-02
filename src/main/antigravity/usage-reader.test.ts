import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadPrices } from '../usage/model-pricing';
import {
  antigravityTranscriptFilePath,
  parseAntigravityJsonl,
  readAntigravitySubagentUsage,
  scanAllAntigravityTranscripts,
} from './usage-reader';

const PARENT_ID = '11111111-1111-4111-8111-111111111111';
const CHILD_ID = '22222222-2222-4222-8222-222222222222';

let rootDir: string;
let pricesDir: string;

function writeLog(home: string, id: string, lines: unknown[], fileName = 'transcript_full.jsonl'): string {
  const dir = path.join(home, 'brain', id, '.system_generated', 'logs');
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, fileName);
  fs.writeFileSync(filePath, lines.map(line => JSON.stringify(line)).join('\n') + '\n', 'utf8');
  return filePath;
}

function createSummaryDb(home: string, rows: Array<{ id: string; parentId?: string; workspaceDir: string; stepCount?: number }>): void {
  const db = new DatabaseSync(path.join(home, 'conversation_summaries.db'));
  db.exec(`
    CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      preview TEXT NOT NULL DEFAULT '',
      step_count INTEGER NOT NULL DEFAULT 0,
      last_modified_time TEXT NOT NULL,
      workspace_uris TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT '',
      agent_name TEXT NOT NULL DEFAULT '',
      parent_conversation_id TEXT NOT NULL DEFAULT '',
      not_fully_idle INTEGER NOT NULL DEFAULT 0,
      killed INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE conversation_parents (
      conversation_id TEXT PRIMARY KEY,
      parent_id TEXT NOT NULL
    ) WITHOUT ROWID;
  `);
  const insertSummary = db.prepare(`
    INSERT INTO conversation_summaries (conversation_id, step_count, last_modified_time, workspace_uris, parent_conversation_id)
    VALUES (?, ?, '2027-01-02 05:24:23+00:00', ?, ?)
  `);
  const insertParent = db.prepare('INSERT INTO conversation_parents (conversation_id, parent_id) VALUES (?, ?)');
  for (const row of rows) {
    insertSummary.run(row.id, row.stepCount ?? 2, JSON.stringify([pathToFileURL(row.workspaceDir).href]), row.parentId ?? '');
    if (row.parentId) insertParent.run(row.id, row.parentId);
  }
  db.close();
}

beforeEach(() => {
  rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-agy-usage-'));
  pricesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-agy-prices-'));
  fs.writeFileSync(path.join(pricesDir, 'litellm-prices.json'), JSON.stringify({
    'claude-opus-5-5': {
      input_cost_per_token: 5 / 1_000_000,
      output_cost_per_token: 25 / 1_000_000,
      cache_read_input_token_cost: 0.5 / 1_000_000,
    },
  }));
  loadPrices(pricesDir);
});

afterEach(() => {
  fs.rmSync(rootDir, { recursive: true, force: true });
  fs.rmSync(pricesDir, { recursive: true, force: true });
});

describe('parseAntigravityJsonl', () => {
  it('counts uncached and cached tokens separately, deduplicates by response_id, and marks unlisted models unpriced', () => {
    const file = writeLog(rootDir, PARENT_ID, [
      { step_index: 0, type: 'USER_INPUT', content: 'hi' },
      {
        step_index: 1, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-xhigh',
        input_tokens: 10_000, cache_read_tokens: 5_000, output_tokens: 400,
        response_id: 'resp-1', created_at: '2027-01-02T05:24:23Z',
      },
      // Duplicate response_id should be ignored.
      {
        step_index: 1, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-xhigh',
        input_tokens: 10_000, cache_read_tokens: 5_000, output_tokens: 400,
        response_id: 'resp-1', created_at: '2027-01-02T05:24:23Z',
      },
      // Effort-suffixed 3P Claude model resolves to its exact LiteLLM price.
      {
        step_index: 4, type: 'PLANNER_RESPONSE', model: 'claude-opus-5-5-high',
        input_tokens: 1_000_000, cache_read_tokens: 2_000_000, output_tokens: 100_000,
        response_id: 'resp-2', created_at: '2027-01-02T05:25:00Z',
      },
    ]);

    const parsed = parseAntigravityJsonl(file, 0);
    expect(parsed.messages).toHaveLength(2);
    expect(parsed.messages[0]).toMatchObject({
      model: 'gemini-4-neon-xhigh',
      pricingBasis: 'unpriced',
      inputTokens: 10_000,
      cacheReadTokens: 5_000,
      outputTokens: 400,
      cost: 0,
    });
    expect(parsed.messages[1]).toMatchObject({
      model: 'claude-opus-5-5-high',
      pricingBasis: 'exact',
      inputTokens: 1_000_000,
      cacheReadTokens: 2_000_000,
      outputTokens: 100_000,
    });
    // 1M * $5 + 2M * $0.5 + 0.1M * $25 = $8.50
    expect(parsed.messages[1].cost).toBeCloseTo(8.5, 6);
    expect(parsed.lastContextUsedTokens).toBe(3_000_000);
    expect(parsed.currentModel).toBe('claude-opus-5-5-high');
    expect(parsed.lastResponseKey).toBe('resp:resp-2');

    // Incremental read appends only new complete lines.
    fs.appendFileSync(file, JSON.stringify({
      step_index: 6, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-xhigh',
      input_tokens: 200, cache_read_tokens: 100, output_tokens: 50,
      response_id: 'resp-3', created_at: '2027-01-02T05:26:00Z',
    }) + '\n{"partial": true', 'utf8');

    const second = parseAntigravityJsonl(file, parsed.newByteOffset, parsed.lastResponseKey);
    expect(second.messages).toHaveLength(1);
    expect(second.messages[0].outputTokens).toBe(50);
    expect(second.lastContextUsedTokens).toBe(300);
  });

  it('rejects non-UUID session IDs in path resolution', () => {
    expect(antigravityTranscriptFilePath('../escape', rootDir)).toBeNull();
  });
});

describe('scanAllAntigravityTranscripts and subagent usage', () => {
  it('discovers top-level conversations and folds child usage into parent cursors', () => {
    const projectDir = path.join(rootDir, 'repo');
    fs.mkdirSync(projectDir, { recursive: true });
    createSummaryDb(rootDir, [
      { id: PARENT_ID, workspaceDir: projectDir },
      { id: CHILD_ID, parentId: PARENT_ID, workspaceDir: projectDir },
    ]);
    writeLog(rootDir, PARENT_ID, [
      { step_index: 1, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-xhigh', input_tokens: 100, cache_read_tokens: 0, output_tokens: 20, response_id: 'p1', created_at: '2027-01-02T05:24:23Z' },
    ]);
    writeLog(rootDir, CHILD_ID, [
      { step_index: 1, type: 'PLANNER_RESPONSE', model: 'claude-opus-5-5-high', input_tokens: 1000, cache_read_tokens: 500, output_tokens: 200, response_id: 'c1', created_at: '2027-01-02T05:24:30Z' },
    ]);

    const discovered = scanAllAntigravityTranscripts(rootDir);
    expect(discovered).toHaveLength(1);
    expect(discovered[0]).toMatchObject({ sessionId: PARENT_ID, workingDir: projectDir });

    const sub = readAntigravitySubagentUsage(PARENT_ID, {}, rootDir);
    expect(sub.advanced).toBe(true);
    expect(sub.rewritten).toBe(false);
    expect(sub.messages).toHaveLength(1);
    expect(sub.messages[0]).toMatchObject({ inputTokens: 1000, cacheReadTokens: 500, outputTokens: 200 });

    // Second read with no changes is a no-op.
    const again = readAntigravitySubagentUsage(PARENT_ID, sub.cursors, rootDir);
    expect(again.advanced).toBe(false);
    expect(again.messages).toHaveLength(0);
  });
});
