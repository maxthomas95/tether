import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionUsage } from '../../shared/types';
import type { DbData } from '../db/database';
import type { scanAllTranscripts, readTranscriptCwd } from '../claude/transcripts';
import type { scanAllCodexTranscripts } from '../codex/transcripts';
import type { scanAllAntigravityTranscripts, readAntigravitySubagentUsage, antigravityTranscriptFilePath } from '../antigravity/usage-reader';
import type { readCrushSessions } from '../opencode/usage-reader';

vi.mock('electron', () => ({ app: { getPath: () => '' } }));
vi.mock('../cli/metadata-command', () => ({ runCliMetadata: async () => ({ ok: false, reason: 'unavailable' }) }));

const mocks = vi.hoisted(() => ({
  db: {
    environments: [],
    sessions: [],
    launchProfiles: [],
    config: {},
    defaultEnvVars: {},
    defaultCliFlags: [],
    defaultCliFlagsPerTool: {},
    savedWorkspace: null,
    gitProviders: [],
    repoGroupPrefs: [],
    sessionOrderPrefs: [],
    usageSummaries: [],
    knownHosts: [],
    launchSnapshots: {},
    workspaceRecipes: [],
    alwaysOnSessions: [],
    projectLaunches: [],
    keybindings: {},
  } as DbData,
  saveDb: vi.fn(),
  scanAllTranscripts: vi.fn<typeof scanAllTranscripts>(() => []),
  readTranscriptCwd: vi.fn<typeof readTranscriptCwd>(() => null),
  scanAllCodexTranscripts: vi.fn<typeof scanAllCodexTranscripts>(() => []),
  scanAllAntigravityTranscripts: vi.fn<typeof scanAllAntigravityTranscripts>(() => []),
  readAntigravitySubagentUsage: vi.fn<typeof readAntigravitySubagentUsage>(() => ({ messages: [], cursors: {}, advanced: false, rewritten: false })),
  antigravityTranscriptFilePath: vi.fn<typeof antigravityTranscriptFilePath>(() => null),
  readCrushSessions: vi.fn<typeof readCrushSessions>(() => []),
  grokUsagePath: vi.fn((sessionId: string) => `/grok/${sessionId}/usage.json`),
  readGrokSessionUsage: vi.fn((_sessionId?: string, _workingDir?: string) => null as SessionUsage | null),
  scanGrokUsageSessions: vi.fn(() => [] as Array<{ sessionId: string; workingDir: string; filePath: string }>),
}));

vi.mock('../db/database', () => ({
  getDb: () => mocks.db,
  saveDb: mocks.saveDb,
  scheduleSaveDb: mocks.saveDb,
  saveUsageCache: mocks.saveDb,
  scheduleSaveUsageCache: mocks.saveDb,
}));

vi.mock('../claude/transcripts', () => ({
  transcriptPath: (workingDir: string, sessionId: string) => `${workingDir}/${sessionId}.jsonl`,
  scanAllTranscripts: mocks.scanAllTranscripts,
  readTranscriptCwd: mocks.readTranscriptCwd,
}));

vi.mock('../grok/usage-reader', () => ({
  grokUsagePath: mocks.grokUsagePath,
  readGrokSessionUsage: mocks.readGrokSessionUsage,
  scanGrokUsageSessions: mocks.scanGrokUsageSessions,
}));

vi.mock('../codex/transcripts', () => ({
  scanAllCodexTranscripts: mocks.scanAllCodexTranscripts,
}));

vi.mock('../antigravity/usage-reader', async importOriginal => {
  const actual = await importOriginal<typeof import('../antigravity/usage-reader')>();
  return {
    ...actual,
    antigravityTranscriptFilePath: mocks.antigravityTranscriptFilePath,
    scanAllAntigravityTranscripts: mocks.scanAllAntigravityTranscripts,
    readAntigravitySubagentUsage: mocks.readAntigravitySubagentUsage,
  };
});

vi.mock('../opencode/usage-reader', () => ({
  readCrushSessions: mocks.readCrushSessions,
}));

vi.mock('../logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

import { mergeMessages, resetUsageForReparse, UsageService } from './usage-service';

beforeEach(() => {
  mocks.db.usageSummaries = [];
  mocks.saveDb.mockClear();
  mocks.scanAllTranscripts.mockReturnValue([]);
  mocks.readTranscriptCwd.mockReset();
  mocks.readTranscriptCwd.mockReturnValue(null);
  mocks.scanAllCodexTranscripts.mockReturnValue([]);
  mocks.scanAllAntigravityTranscripts.mockReturnValue([]);
  mocks.readAntigravitySubagentUsage.mockReset().mockReturnValue({ messages: [], cursors: {}, advanced: false, rewritten: false });
  mocks.antigravityTranscriptFilePath.mockReset().mockReturnValue(null);
  mocks.readCrushSessions.mockReturnValue([]);
  mocks.grokUsagePath.mockImplementation((sessionId: string) => `/grok/${sessionId}/usage.json`);
  mocks.readGrokSessionUsage.mockReset().mockReturnValue(null);
  mocks.scanGrokUsageSessions.mockReset().mockReturnValue([]);
});

describe('usage-service helpers', () => {
  it('rebuilds schema-2 Codex totals from requests and restores their checkpoint after restart', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-codex-request-migration-'));
    const filePath = path.join(dir, 'rollout.jsonl');
    const request = (input: number, cumulative: number, timestamp: string) => JSON.stringify({
      type: 'token_usage_record', timestamp, payload: { thread_id: 'native',
        usage: { input_tokens: input, output_tokens: 10, total_tokens: input + 10 },
        thread_token_usage: { input_tokens: cumulative, output_tokens: cumulative / 10, total_tokens: cumulative + cumulative / 10 },
      },
    }) + '\n';
    fs.writeFileSync(filePath, JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-5-codex' } }) + '\n'
      + request(100, 100, '2026-10-01T23:59:00Z') + request(100, 200, '2026-10-02T00:01:00Z'));
    mocks.db.usageSummaries = [{
      sessionId: 'native', cliTool: 'codex', workingDir: dir, filePath, usageSchemaVersion: 2,
      inputTokens: 100, outputTokens: 10, cacheCreationTokens: 0, cacheReadTokens: 0,
      totalCost: 1, models: [], messageCount: 1, dayTiming: 'event',
      firstMessageAt: '2026-10-02T00:01:00Z', lastMessageAt: '2026-10-02T00:01:00Z',
      parsedByteOffset: fs.statSync(filePath).size,
    }];
    const service = new UsageService();
    const restarted = new UsageService();
    try {
      service.trackSession('native', dir, 'codex');
      expect(service.getSessionUsage('native')).toMatchObject({ inputTokens: 200, outputTokens: 20, messageCount: 2 });
      expect(service.getAll().daily.map(d => [d.date, d.inputTokens])).toEqual([['2026-10-02', 100], ['2026-10-01', 100]]);
      expect(mocks.db.usageSummaries[0]).toMatchObject({ usageSchemaVersion: 3,
        codexRequestUsage: { nativeSessionId: 'native', tokenUsage: { totalTokens: 220 } } });
      service.stop();
      restarted.trackSession('native', dir, 'codex');
      fs.appendFileSync(filePath, request(100, 200, '2026-10-02T00:01:00Z')
        + request(100, 300, '2026-10-02T00:02:00Z'));
      await restarted.refresh('native');
      expect(restarted.getSessionUsage('native')).toMatchObject({ inputTokens: 300, outputTokens: 30, messageCount: 3 });
    } finally {
      service.stop();
      restarted.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('resets accumulated totals while preserving session identity', () => {
    const existing: SessionUsage = {
      sessionId: 's1',
      cliTool: 'claude',
      environmentId: 'env-1',
      inputTokens: 100,
      outputTokens: 50,
      reasoningTokens: 5,
      cacheCreationTokens: 25,
      cacheReadTokens: 10,
      totalCost: 1.23,
      models: [{ model: 'm', inputTokens: 100, outputTokens: 50, reasoningTokens: 5, cacheCreationTokens: 25, cacheReadTokens: 10, cost: 1.23 }],
      daily: [{
        date: '2026-01-01',
        inputTokens: 100,
        outputTokens: 50,
        reasoningTokens: 5,
        cacheCreationTokens: 25,
        cacheReadTokens: 10,
        totalCost: 1.23,
        messageCount: 3,
        models: [{ model: 'm', inputTokens: 100, outputTokens: 50, reasoningTokens: 5, cacheCreationTokens: 25, cacheReadTokens: 10, cost: 1.23 }],
      }],
      currentModel: 'm',
      currentReasoningEffort: 'high',
      contextWindowTokens: 200000,
      messageCount: 3,
      firstMessageAt: '2026-01-01T00:00:00.000Z',
      lastMessageAt: '2026-01-01T00:01:00.000Z',
      parsedByteOffset: 999,
    };

    expect(resetUsageForReparse(existing)).toEqual({
      sessionId: 's1',
      cliTool: 'claude',
      environmentId: 'env-1',
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      totalCost: 0,
      models: [],
      daily: [],
      dayTiming: 'event',
      workingDir: undefined,
      contextUsedTokens: null,
      observedAt: null,
      currentModel: null,
      currentReasoningEffort: null,
      contextWindowTokens: null,
      messageCount: 0,
      firstMessageAt: null,
      lastMessageAt: null,
      parsedByteOffset: 0,
    });
  });

  it('keeps per-day buckets on the message event date', () => {
    const usage = mergeMessages({
      sessionId: 's1',
      cliTool: 'codex',
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      totalCost: 0,
      models: [],
      daily: [],
      messageCount: 0,
      firstMessageAt: null,
      lastMessageAt: null,
      parsedByteOffset: 0,
    }, [
      {
        model: 'gpt-5.6-sol',
        pricingBasis: 'exact',
        inputTokens: 100,
        outputTokens: 20,
        reasoningTokens: 5,
        cacheCreation5m: 0,
        cacheCreation1h: 0,
        cacheReadTokens: 50,
        timestamp: '2026-05-08T23:59:00.000Z',
        cost: 0.01,
      },
      {
        model: 'gpt-5.6-sol',
        pricingBasis: 'approximate',
        inputTokens: 200,
        outputTokens: 30,
        reasoningTokens: 7,
        cacheCreation5m: 0,
        cacheCreation1h: 0,
        cacheReadTokens: 60,
        timestamp: '2026-05-09T00:01:00.000Z',
        cost: 0.02,
      },
    ], 123);

    expect(usage.inputTokens).toBe(300);
    expect(usage.outputTokens).toBe(50);
    expect(usage.reasoningTokens).toBe(12);
    expect(usage.currentModel).toBe('gpt-5.6-sol');
    expect(usage.models[0].pricingBasis).toBe('approximate');
    expect(usage.lastMessageAt).toBe('2026-05-09T00:01:00.000Z');
    expect(usage.daily?.map(d => d.date)).toEqual(['2026-05-09', '2026-05-08']);
    expect(usage.daily?.[0]).toMatchObject({
      date: '2026-05-09',
      inputTokens: 200,
      outputTokens: 30,
      reasoningTokens: 7,
      cacheReadTokens: 60,
      totalCost: 0.02,
      messageCount: 1,
    });
  });

  it('keeps unpriced as the most cautious basis when model totals merge', () => {
    const usage = mergeMessages({
      sessionId: 's1', cliTool: 'claude', inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0,
      cacheReadTokens: 0, totalCost: 0, models: [], daily: [], messageCount: 0,
      firstMessageAt: null, lastMessageAt: null, parsedByteOffset: 0,
    }, [
      { model: 'unknown', pricingBasis: 'exact', inputTokens: 1, outputTokens: 1, cacheCreation5m: 0, cacheCreation1h: 0, cacheReadTokens: 0, timestamp: '2026-05-08T00:00:00Z', cost: 1 },
      { model: 'unknown', pricingBasis: 'unpriced', inputTokens: 1, outputTokens: 1, cacheCreation5m: 0, cacheCreation1h: 0, cacheReadTokens: 0, timestamp: '2026-05-08T00:01:00Z', cost: 0 },
    ], 1);
    expect(usage.models[0].pricingBasis).toBe('unpriced');
    expect(usage.daily?.[0].models[0].pricingBasis).toBe('unpriced');
  });

  it('keeps unavailable historical totals as legacy all-time usage without date buckets', () => {
    mocks.db.usageSummaries = [{
      sessionId: 'legacy',
      cliTool: 'codex',
      workingDir: 'C:\\repo\\old',
      filePath: 'C:\\repo\\missing\\rollout.jsonl',
      inputTokens: 100,
      outputTokens: 20,
      reasoningTokens: 5,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      totalCost: 0.5,
      models: [{ model: 'gpt-5-codex', inputTokens: 100, outputTokens: 20, reasoningTokens: 5, cacheCreationTokens: 0, cacheReadTokens: 0, cost: 0.5 }],
      messageCount: 1,
      firstMessageAt: '2026-05-08T00:00:00.000Z',
      lastMessageAt: '2026-05-08T00:01:00.000Z',
      parsedByteOffset: 123,
    }];

    const service = new UsageService();
    service.start();
    service.stop();
    const all = service.getAll();

    expect(all.totalCost).toBe(0.5);
    expect(all.daily).toEqual([]);
    expect(all.sessions.legacy.dayTiming).toBe('legacy');
    expect(all.sessions.legacy.workingDir).toBe('C:\\repo\\old');
  });

  it('forces a one-time full reparse for unchanged-size persisted transcript summaries', () => {
    const fs = require('node:fs') as typeof import('node:fs');
    const os = require('node:os') as typeof import('node:os');
    const path = require('node:path') as typeof import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-usage-reparse-'));
    const filePath = path.join(dir, 'session.jsonl');
    fs.writeFileSync(filePath, JSON.stringify({
      type: 'assistant',
      timestamp: '2026-05-08T23:00:00.000Z',
      message: { model: 'claude-sonnet-4', usage: { input_tokens: 10, output_tokens: 5 } },
    }) + '\n' + JSON.stringify({
      type: 'assistant',
      timestamp: '2026-05-09T01:00:00.000Z',
      message: { model: 'claude-sonnet-4', usage: { input_tokens: 20, output_tokens: 7 } },
    }) + '\n');
    const size = fs.statSync(filePath).size;
    mocks.db.usageSummaries = [{
      sessionId: 'reparse',
      cliTool: 'claude',
      workingDir: dir,
      filePath,
      inputTokens: 30,
      outputTokens: 12,
      reasoningTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      totalCost: 0.00027,
      models: [{ model: 'claude-sonnet-4', inputTokens: 30, outputTokens: 12, reasoningTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, cost: 0.00027 }],
      messageCount: 2,
      firstMessageAt: '2026-05-08T23:00:00.000Z',
      lastMessageAt: '2026-05-09T01:00:00.000Z',
      parsedByteOffset: size,
    }];

    const service = new UsageService();
    service.start();
    service.stop();
    fs.rmSync(dir, { recursive: true, force: true });

    expect(service.getAll().daily.map(d => d.date)).toEqual(['2026-05-09', '2026-05-08']);
    expect(mocks.db.usageSummaries[0].usageSchemaVersion).toBe(3);
  });

  describe('Claude messages written as several lines', () => {
    const claudeLine = (id: string, output: number) => JSON.stringify({
      type: 'assistant', timestamp: '2026-12-30T10:00:00.000Z',
      message: { id, model: 'claude-sonnet-4-5', usage: { input_tokens: 2, output_tokens: output, cache_read_input_tokens: 1000 } },
    }) + '\n';
    const savedBefore = (filePath: string, parsedByteOffset: number) => ({
      sessionId: 'repeated', cliTool: 'claude', workingDir: '/work', filePath,
      inputTokens: 6, outputTokens: 120, reasoningTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 3000, totalCost: 3,
      models: [{ model: 'claude-sonnet-4-5', inputTokens: 6, outputTokens: 120, cacheCreationTokens: 0, cacheReadTokens: 3000, cost: 3 }],
      daily: [], dayTiming: 'event' as const, usageSchemaVersion: 2, messageCount: 3,
      firstMessageAt: '2026-12-30T10:00:00.000Z', lastMessageAt: '2026-12-30T10:00:00.000Z', parsedByteOffset,
    });

    it('recounts a saved session from its transcript, then adds only new messages after a restart', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-claude-repeated-'));
      const filePath = path.join(dir, 'repeated.jsonl');
      fs.writeFileSync(filePath, claudeLine('msg_1', 40).repeat(3));
      mocks.db.usageSummaries = [savedBefore(filePath, fs.statSync(filePath).size)];
      try {
        const service = new UsageService();
        service.start();
        service.stop();
        expect(service.getSessionUsage('repeated')).toMatchObject({ outputTokens: 40, cacheReadTokens: 1000, messageCount: 1, repeatedCounts: undefined });

        fs.appendFileSync(filePath, claudeLine('msg_1', 40) + claudeLine('msg_2', 5));
        const restarted = new UsageService();
        restarted.start();
        restarted.stop();
        void restarted.refresh('repeated');
        expect(restarted.getSessionUsage('repeated')).toMatchObject({ outputTokens: 45, cacheReadTokens: 2000, messageCount: 2 });
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    });

    it('includes local subagents, nested workflow runs too, and keeps the conversation model', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-claude-subagents-'));
      const filePath = path.join(dir, 'repeated.jsonl');
      const subagents = path.join(dir, 'repeated', 'subagents');
      const nested = path.join(subagents, 'workflows', 'wf_1');
      const haiku = (id: string, output: number) => claudeLine(id, output).replace('claude-sonnet-4-5', 'claude-haiku-4-5');
      fs.mkdirSync(nested, { recursive: true });
      fs.writeFileSync(filePath, claudeLine('msg_1', 40).repeat(2));
      fs.writeFileSync(path.join(subagents, 'agent-a1.jsonl'), haiku('msg_a', 7).repeat(3));
      fs.writeFileSync(path.join(subagents, 'agent-a1.meta.json'), '{}');
      fs.writeFileSync(path.join(nested, 'agent-b2.jsonl'), haiku('msg_b', 3));
      fs.writeFileSync(path.join(nested, 'journal.jsonl'), haiku('msg_journal', 999));
      mocks.db.usageSummaries = [savedBefore(filePath, fs.statSync(filePath).size)];
      const read = (change?: () => void) => {
        const service = new UsageService();
        service.start();
        service.stop();
        change?.();
        void service.refresh('repeated');
        return service.getSessionUsage('repeated')!;
      };
      try {
        const usage = read();
        expect(usage).toMatchObject({ outputTokens: 50, messageCount: 3, currentModel: 'claude-sonnet-4-5', dayTiming: 'event' });
        expect(usage.models.map(m => [m.model, m.outputTokens])).toEqual([['claude-sonnet-4-5', 40], ['claude-haiku-4-5', 10]]);
        expect(usage.daily!.map(day => day.outputTokens)).toEqual([50]);

        // A restart adds only what the subagent wrote since, though the session's own transcript is unchanged.
        expect(read(() => fs.appendFileSync(path.join(subagents, 'agent-a1.jsonl'), haiku('msg_a', 7) + haiku('msg_c', 5))).outputTokens).toBe(55);
        // A rewritten subagent file is counted again from the start.
        expect(read(() => fs.writeFileSync(path.join(subagents, 'agent-a1.jsonl'), haiku('msg_d', 1)))).toMatchObject({ outputTokens: 44, messageCount: 3 });
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    });

    it('marks a saved session whose transcript is gone, without changing its numbers', () => {
      mocks.db.usageSummaries = [savedBefore('/nowhere/repeated.jsonl', 900)];
      for (let run = 0; run < 2; run++) {
        const service = new UsageService();
        service.start();
        service.stop();
        expect(service.getSessionUsage('repeated')).toMatchObject({ outputTokens: 120, totalCost: 3, repeatedCounts: true });
      }
    });
  });

  it('reprices saved Codex usage once its model has a listed price', () => {
    const tokens = { inputTokens: 1_000_000, outputTokens: 100_000, cacheCreationTokens: 0, cacheReadTokens: 2_000_000 };
    const approximate = { model: 'gpt-4o', pricingBasis: 'approximate' as const, ...tokens, cost: 1 };
    const exact = { model: 'gpt-4o-mini', pricingBasis: 'exact' as const, ...tokens, cost: 7 };
    mocks.db.usageSummaries = [{
      sessionId: 'codex-old-price', cliTool: 'codex', workingDir: '/work', filePath: '/nowhere/rollout.jsonl',
      ...tokens, totalCost: 8, models: [approximate, exact],
      daily: [{ date: '2026-12-01', ...tokens, totalCost: 8, messageCount: 1, models: [approximate, exact] }],
      dayTiming: 'event', usageSchemaVersion: 3, messageCount: 1, firstMessageAt: null, lastMessageAt: null, parsedByteOffset: 10,
    }];
    const service = new UsageService();
    service.start();
    service.stop();

    // gpt-4o lists $2.50 in, $10 out and $1.25 cache read per million tokens.
    const usage = service.getSessionUsage('codex-old-price')!;
    expect(usage.models[0]).toMatchObject({ pricingBasis: 'exact', inputTokens: 1_000_000 });
    expect(usage.models[0].cost).toBeCloseTo(2.5 + 1 + 2.5, 6);
    expect(usage.models[1].cost).toBe(7);
    expect(usage.totalCost).toBeCloseTo(13, 6);
    expect(usage.daily![0].totalCost).toBeCloseTo(13, 6);
    expect(mocks.db.usageSummaries[0].totalCost).toBeCloseTo(13, 6);
  });

  it('attaches a discovered Codex transcript path to an initially tracked empty path', () => {
    const fs = require('node:fs') as typeof import('node:fs');
    const os = require('node:os') as typeof import('node:os');
    const path = require('node:path') as typeof import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-usage-attach-'));
    const filePath = path.join(dir, 'rollout.jsonl');
    fs.writeFileSync(filePath, [
      JSON.stringify({ type: 'session_meta', payload: { id: 'codex-empty-path', cwd: dir } }),
      JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-5-codex' } }),
      JSON.stringify({
        timestamp: '2026-05-09T00:00:00.000Z',
        type: 'event_msg',
        payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 50, output_tokens: 5 } } },
      }),
    ].join('\n') + '\n');
    mocks.scanAllCodexTranscripts.mockReturnValue([{
      sessionId: 'codex-empty-path',
      filePath,
      cwd: dir,
      size: fs.statSync(filePath).size,
      mtimeMs: Date.now(),
    }]);

    const service = new UsageService();
    service.trackSession('codex-empty-path', dir, 'codex');
    (service as unknown as { backfillFromDisk: () => void }).backfillFromDisk();
    service.stop();
    fs.rmSync(dir, { recursive: true, force: true });

    const all = service.getAll();
    expect(all.sessions['codex-empty-path'].inputTokens).toBe(50);
    expect(all.sessions['codex-empty-path'].workingDir).toBe(dir);
    expect(mocks.db.usageSummaries[0].filePath).toBe(filePath);
  });

  it('reparses a persisted empty Codex path after scan discovery even when size is unchanged', () => {
    const fs = require('node:fs') as typeof import('node:fs');
    const os = require('node:os') as typeof import('node:os');
    const path = require('node:path') as typeof import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-usage-empty-persisted-'));
    const filePath = path.join(dir, 'rollout.jsonl');
    fs.writeFileSync(filePath, [
      JSON.stringify({ type: 'session_meta', payload: { id: 'persisted-empty-path', cwd: dir } }),
      JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-5-codex' } }),
      JSON.stringify({
        timestamp: '2026-05-08T23:30:00.000Z',
        type: 'event_msg',
        payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 20, output_tokens: 2 } } },
      }),
      JSON.stringify({
        timestamp: '2026-05-09T00:30:00.000Z',
        type: 'event_msg',
        payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 30, output_tokens: 3 } } },
      }),
    ].join('\n') + '\n');
    mocks.db.usageSummaries = [{
      sessionId: 'persisted-empty-path',
      cliTool: 'codex',
      workingDir: dir,
      filePath: '',
      inputTokens: 50,
      outputTokens: 5,
      reasoningTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      totalCost: 0.01,
      models: [{ model: 'gpt-5-codex', inputTokens: 50, outputTokens: 5, reasoningTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, cost: 0.01 }],
      messageCount: 2,
      firstMessageAt: '2026-05-08T23:30:00.000Z',
      lastMessageAt: '2026-05-09T00:30:00.000Z',
      parsedByteOffset: fs.statSync(filePath).size,
    }];
    mocks.scanAllCodexTranscripts.mockReturnValue([{
      sessionId: 'persisted-empty-path',
      filePath,
      cwd: dir,
      size: fs.statSync(filePath).size,
      mtimeMs: Date.now(),
    }]);

    const service = new UsageService();
    service.start();
    (service as unknown as { backfillFromDisk: () => void }).backfillFromDisk();
    service.stop();
    fs.rmSync(dir, { recursive: true, force: true });

    const all = service.getAll();
    expect(all.sessions['persisted-empty-path'].dayTiming).toBe('event');
    expect(all.daily.map(d => d.date)).toEqual(['2026-05-09', '2026-05-08']);
    expect(mocks.db.usageSummaries[0].filePath).toBe(filePath);
  });

  it('trackSession reparses old-schema persisted Codex usage before appending to lifetime totals', () => {
    const fs = require('node:fs') as typeof import('node:fs');
    const os = require('node:os') as typeof import('node:os');
    const path = require('node:path') as typeof import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-usage-track-reparse-'));
    const filePath = path.join(dir, 'rollout.jsonl');
    fs.writeFileSync(filePath, [
      JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-5-codex' } }),
      JSON.stringify({
        timestamp: '2026-05-08T23:30:00.000Z',
        type: 'event_msg',
        payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 20, output_tokens: 2 } } },
      }),
      JSON.stringify({
        timestamp: '2026-05-09T00:30:00.000Z',
        type: 'event_msg',
        payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 30, output_tokens: 3 } } },
      }),
    ].join('\n') + '\n');
    mocks.db.usageSummaries = [{
      sessionId: 'track-old-schema',
      cliTool: 'codex',
      workingDir: dir,
      filePath,
      inputTokens: 50,
      outputTokens: 5,
      reasoningTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      totalCost: 0.01,
      models: [{ model: 'gpt-5-codex', inputTokens: 50, outputTokens: 5, reasoningTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, cost: 0.01 }],
      currentModel: 'stale-model',
      messageCount: 2,
      firstMessageAt: '2026-05-08T23:30:00.000Z',
      lastMessageAt: '2026-05-09T00:30:00.000Z',
      parsedByteOffset: fs.statSync(filePath).size,
    }];

    const service = new UsageService();
    service.trackSession('track-old-schema', dir, 'codex');
    service.stop();
    fs.rmSync(dir, { recursive: true, force: true });

    const all = service.getAll();
    expect(all.sessions['track-old-schema'].inputTokens).toBe(50);
    expect(all.daily.map(d => d.date)).toEqual(['2026-05-09', '2026-05-08']);
    expect(mocks.db.usageSummaries[0].usageSchemaVersion).toBe(3);
  });

  it('does not seed reparsed Codex pre-context events with stale persisted currentModel', () => {
    const fs = require('node:fs') as typeof import('node:fs');
    const os = require('node:os') as typeof import('node:os');
    const path = require('node:path') as typeof import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-usage-stale-model-'));
    const filePath = path.join(dir, 'rollout.jsonl');
    fs.writeFileSync(filePath, JSON.stringify({
      timestamp: '2026-05-09T00:30:00.000Z',
      type: 'event_msg',
      payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 30, output_tokens: 3 } } },
    }) + '\n');
    mocks.db.usageSummaries = [{
      sessionId: 'stale-model',
      cliTool: 'codex',
      workingDir: dir,
      filePath,
      inputTokens: 30,
      outputTokens: 3,
      reasoningTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      totalCost: 0.01,
      models: [{ model: 'old-latest', inputTokens: 30, outputTokens: 3, reasoningTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, cost: 0.01 }],
      currentModel: 'old-latest',
      messageCount: 1,
      firstMessageAt: '2026-05-09T00:30:00.000Z',
      lastMessageAt: '2026-05-09T00:30:00.000Z',
      parsedByteOffset: fs.statSync(filePath).size,
    }];

    const service = new UsageService();
    service.start();
    service.stop();
    fs.rmSync(dir, { recursive: true, force: true });

    expect(service.getAll().sessions['stale-model'].models[0].model).toBe('unknown');
  });

  it('preserves legacy totals and schema marker when migration reparse cannot read a transient source', () => {
    const fs = require('node:fs') as typeof import('node:fs');
    const os = require('node:os') as typeof import('node:os');
    const path = require('node:path') as typeof import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-usage-unreadable-'));
    mocks.db.usageSummaries = [{
      sessionId: 'unreadable',
      cliTool: 'claude',
      workingDir: dir,
      filePath: dir,
      inputTokens: 100,
      outputTokens: 20,
      reasoningTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      totalCost: 0.5,
      models: [{ model: 'claude-sonnet-4', inputTokens: 100, outputTokens: 20, reasoningTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, cost: 0.5 }],
      messageCount: 1,
      firstMessageAt: '2026-05-09T00:00:00.000Z',
      lastMessageAt: '2026-05-09T00:00:00.000Z',
      parsedByteOffset: 50,
    }];

    const service = new UsageService();
    service.start();
    service.stop();
    fs.rmSync(dir, { recursive: true, force: true });

    expect(service.getAll().sessions.unreadable.totalCost).toBe(0.5);
    expect(service.getAll().sessions.unreadable.dayTiming).toBe('legacy');
    expect(mocks.db.usageSummaries[0].usageSchemaVersion).toBeUndefined();
  });

  it('preserves real Claude cwd after a tracked session is matched to an encoded backfill row', () => {
    const fs = require('node:fs') as typeof import('node:fs');
    const os = require('node:os') as typeof import('node:os');
    const path = require('node:path') as typeof import('node:path');
    const realDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-usage-real-cwd-'));
    const filePath = path.join(realDir, 'session.jsonl');
    fs.writeFileSync(filePath, JSON.stringify({
      type: 'assistant',
      timestamp: '2026-05-09T00:00:00.000Z',
      message: { model: 'claude-sonnet-4', usage: { input_tokens: 10, output_tokens: 5 } },
    }) + '\n');
    mocks.scanAllTranscripts.mockReturnValue([{
      sessionId: 'claude-cwd',
      projectDirName: '-encoded-real-cwd',
      filePath,
      size: fs.statSync(filePath).size,
      mtimeMs: Date.now(),
    }]);

    const service = new UsageService();
    (service as unknown as { backfillFromDisk: () => void }).backfillFromDisk();
    service.trackSession('claude-cwd', realDir, 'claude');
    (service as unknown as { backfillFromDisk: () => void }).backfillFromDisk();
    service.stop();
    fs.rmSync(realDir, { recursive: true, force: true });

    expect(service.getAll().sessions['claude-cwd'].workingDir).toBe(realDir);
    expect(mocks.db.usageSummaries[0].workingDir).toBe(realDir);
  });

  it('names a backfilled Claude session by the cwd in its transcript, not the encoded folder', () => {
    const fs = require('node:fs') as typeof import('node:fs');
    const os = require('node:os') as typeof import('node:os');
    const path = require('node:path') as typeof import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-usage-cwd-'));
    const filePath = path.join(dir, 'session.jsonl');
    fs.writeFileSync(filePath, '');
    mocks.scanAllTranscripts.mockReturnValue([{ sessionId: 'claude-named', projectDirName: 'C--repo-tether', filePath, size: 0, mtimeMs: Date.now() }]);
    mocks.readTranscriptCwd.mockReturnValue('C:\\repo\\tether');

    const service = new UsageService();
    (service as unknown as { backfillFromDisk: () => void }).backfillFromDisk();
    service.stop();
    fs.rmSync(dir, { recursive: true, force: true });

    expect(service.getAll().sessions['claude-named'].workingDir).toBe('C:\\repo\\tether');
  });

  it('relabels a summary saved under the encoded folder name with one database write', () => {
    const fs = require('node:fs') as typeof import('node:fs');
    const os = require('node:os') as typeof import('node:os');
    const path = require('node:path') as typeof import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-usage-relabel-'));
    const scanned = ['old-a', 'old-b'].map(sessionId => {
      const filePath = path.join(dir, `${sessionId}.jsonl`);
      fs.writeFileSync(filePath, '');
      return { sessionId, projectDirName: 'C--repo-tether', filePath, size: 0, mtimeMs: Date.now() };
    });
    mocks.scanAllTranscripts.mockReturnValue(scanned);

    // First pass stands in for an older build: no cwd was read, so both carry the folder name.
    const service = new UsageService();
    const backfill = () => (service as unknown as { backfillFromDisk: () => void }).backfillFromDisk();
    backfill();
    expect(service.getAll().sessions['old-a'].workingDir).toBe('C--repo-tether');

    mocks.readTranscriptCwd.mockReset();
    mocks.readTranscriptCwd.mockImplementation((file: string) => file.includes('old-a') ? '/repo/tether' : null);
    mocks.saveDb.mockClear();
    backfill();
    expect(mocks.saveDb).toHaveBeenCalledTimes(1);
    backfill();
    service.stop();
    fs.rmSync(dir, { recursive: true, force: true });

    expect(service.getAll().sessions['old-a'].workingDir).toBe('/repo/tether');
    expect(service.getAll().sessions['old-b'].workingDir).toBe('C--repo-tether');
    // old-b has no cwd in its transcript: looked up once, not on every rescan.
    expect(mocks.readTranscriptCwd.mock.calls.filter(([file]) => String(file).includes('old-b'))).toHaveLength(1);
    expect(mocks.saveDb).toHaveBeenCalledTimes(1);
  });
});

describe('startup backfill of Codex and legacy Crush usage', () => {
  const backfill = (service: UsageService) => (service as unknown as { backfillFromDisk: () => void }).backfillFromDisk();
  const tokenCount = (input: number, timestamp: string) => JSON.stringify({
    timestamp, type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: input, output_tokens: input / 10 } } },
  }) + '\n';

  function rollout(id: string) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-usage-backfill-'));
    const filePath = path.join(dir, 'rollout.jsonl');
    fs.writeFileSync(filePath, JSON.stringify({ type: 'session_meta', payload: { id, cwd: dir } }) + '\n'
      + JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-5-codex' } }) + '\n'
      + tokenCount(100, '2026-11-01T10:00:00Z'));
    const scan = () => mocks.scanAllCodexTranscripts.mockReturnValue([{ sessionId: id, filePath, cwd: dir, size: fs.statSync(filePath).size, mtimeMs: Date.now() }] as never);
    scan();
    return { dir, filePath, scan, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
  }

  it('adds a Codex conversation Tether never launched, and counts only new lines as it grows', () => {
    const file = rollout('codex-found');
    const service = new UsageService();
    try {
      backfill(service);
      expect(service.getSessionUsage('codex-found')).toMatchObject({ cliTool: 'codex', workingDir: file.dir, inputTokens: 100, messageCount: 1 });

      backfill(service);
      expect(service.getSessionUsage('codex-found')).toMatchObject({ inputTokens: 100, messageCount: 1 });

      fs.appendFileSync(file.filePath, tokenCount(50, '2026-11-01T11:00:00Z'));
      file.scan();
      backfill(service);
      expect(service.getSessionUsage('codex-found')).toMatchObject({ inputTokens: 150, messageCount: 2 });
    } finally {
      service.stop();
      file.cleanup();
    }
  });

  it('recounts from scratch when a Codex transcript is truncated or replaced', () => {
    const file = rollout('codex-truncated');
    const service = new UsageService();
    try {
      fs.appendFileSync(file.filePath, tokenCount(900, '2026-11-01T11:00:00Z'));
      file.scan();
      backfill(service);
      expect(service.getSessionUsage('codex-truncated')).toMatchObject({ inputTokens: 1000 });

      fs.writeFileSync(file.filePath, JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-5-codex' } }) + '\n'
        + tokenCount(40, '2026-11-02T10:00:00Z'));
      file.scan();
      backfill(service);
      expect(service.getSessionUsage('codex-truncated')).toMatchObject({ inputTokens: 40, messageCount: 1 });
    } finally {
      service.stop();
      file.cleanup();
    }
  });

  it('keeps backfilling other sources when the Codex scan fails', () => {
    mocks.scanAllCodexTranscripts.mockImplementation(() => { throw new Error('EACCES'); });
    mocks.readCrushSessions.mockReturnValue([{
      id: 'crush-1', title: 't', directory: '/w', promptTokens: 1, completionTokens: 1, cost: 0.5, messageCount: 1,
      createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z', model: 'm',
    }] as never);
    const service = new UsageService();
    try {
      expect(() => backfill(service)).not.toThrow();
      expect(service.getSessionUsage('crush-1')).toMatchObject({ totalCost: 0.5 });
    } finally {
      service.stop();
      mocks.scanAllCodexTranscripts.mockReset();
    }
  });

  it('imports legacy Crush sessions once, keeping the cost Crush reported', () => {
    const crush = (id: string, model?: string) => ({
      id, title: 't', directory: '/work', promptTokens: 1000, completionTokens: 200, cost: 0, messageCount: 4,
      createdAt: '2026-10-01T08:00:00Z', updatedAt: '2026-10-03T09:00:00Z', model,
    });
    mocks.readCrushSessions.mockReturnValue([crush('crush-model', 'sonnet'), crush('crush-unknown')] as never);
    const updates = vi.fn();
    const service = new UsageService();
    service.onUpdate(updates);
    try {
      backfill(service);
      expect(service.getSessionUsage('crush-model')).toMatchObject({
        cliTool: 'opencode', usageSource: 'crush', costSource: 'reported', dayTiming: 'snapshot', totalCost: 0,
        inputTokens: 1000, outputTokens: 200, messageCount: 4, currentModel: 'sonnet', workingDir: '/work',
        daily: [expect.objectContaining({ date: '2026-10-03', totalCost: 0, messageCount: 4 })],
      });
      expect(service.getSessionUsage('crush-unknown')?.models).toEqual([expect.objectContaining({ model: 'unknown', inputTokens: 1000 })]);
      expect(mocks.db.usageSummaries.map(s => s.sessionId)).toEqual(['crush-model', 'crush-unknown']);
      expect(updates).toHaveBeenCalledTimes(1);

      backfill(service);
      expect(mocks.db.usageSummaries).toHaveLength(2);
      expect(updates).toHaveBeenCalledTimes(1);
    } finally {
      service.stop();
    }
  });

  it('tracks local Antigravity transcripts, backfills appends, and merges subagent usage without clobbering context', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-agy-usage-'));
    const sessionId = '11111111-1111-4111-8111-111111111111';
    const filePath = path.join(dir, 'transcript_full.jsonl');
    const step = (responseId: string, model: string, input: number, cacheRead: number, output: number, createdAt: string) => JSON.stringify({
      type: 'PLANNER_RESPONSE',
      response_id: responseId,
      model,
      input_tokens: input,
      cache_read_tokens: cacheRead,
      output_tokens: output,
      created_at: createdAt,
    }) + '\n';

    fs.writeFileSync(
      filePath,
      step('resp-1', 'gemini-4-neon-xhigh', 1000, 4000, 200, '2026-11-01T10:00:00Z')
        + step('resp-1b', 'gemini-99-unlisted-xhigh', 100, 0, 50, '2026-11-01T10:00:30Z'),
    );
    mocks.antigravityTranscriptFilePath.mockImplementation(id => id === sessionId ? filePath : null);
    mocks.scanAllAntigravityTranscripts.mockImplementation(() => [{
      sessionId,
      workingDir: dir,
      filePath,
      size: fs.statSync(filePath).size,
    }]);

    const service = new UsageService();
    try {
      service.trackSession(sessionId, dir, 'antigravity');
      const initial = service.getSessionUsage(sessionId);
      expect(initial).toMatchObject({
        cliTool: 'antigravity',
        inputTokens: 1100,
        cacheReadTokens: 4000,
        outputTokens: 250,
        currentModel: 'gemini-99-unlisted-xhigh',
        contextUsedTokens: 100,
        messageCount: 2,
      });
      expect(initial?.totalCost).toBeGreaterThan(0);
      expect(initial?.models.find(m => m.model === 'gemini-4-neon-xhigh')).toMatchObject({ pricingBasis: 'exact' });
      expect(initial?.models.find(m => m.model === 'gemini-99-unlisted-xhigh')).toMatchObject({ pricingBasis: 'unpriced', cost: 0 });
      expect(service.getLocalTranscriptPath(sessionId)).toBe(filePath);
      const initialCost = initial!.totalCost;

      // Subagent usage merges into totals while preserving parent currentModel and contextUsedTokens
      mocks.readAntigravitySubagentUsage.mockReturnValueOnce({
        messages: [{
          model: 'claude-sonnet-4-5-high',
          pricingBasis: 'exact',
          inputTokens: 500,
          outputTokens: 100,
          cacheCreation5m: 0,
          cacheCreation1h: 0,
          cacheReadTokens: 0,
          timestamp: '2026-11-01T10:01:00Z',
          cost: 0.003,
        }],
        cursors: { '22222222-2222-4222-8222-222222222222': { offset: 120, lastResponseKey: 'resp-sub-1' } },
        advanced: true,
        rewritten: false,
      });
      await service.refresh(sessionId);
      const withSubagent = service.getSessionUsage(sessionId);
      expect(withSubagent).toMatchObject({
        inputTokens: 1600,
        outputTokens: 350,
        currentModel: 'gemini-99-unlisted-xhigh',
        contextUsedTokens: 100,
        messageCount: 3,
      });
      expect(withSubagent?.totalCost).toBeCloseTo(initialCost + 0.003, 6);

      // Appended parent step is read incrementally via backfill
      fs.appendFileSync(filePath, step('resp-2', 'claude-sonnet-4-5-high', 200, 300, 50, '2026-11-02T09:00:00Z'));
      backfill(service);
      const afterAppend = service.getSessionUsage(sessionId);
      expect(afterAppend).toMatchObject({
        inputTokens: 1800,
        cacheReadTokens: 4300,
        outputTokens: 400,
        currentModel: 'claude-sonnet-4-5-high',
        contextUsedTokens: 500,
        messageCount: 4,
      });
      expect(service.getAll().daily.map(d => d.date)).toEqual(['2026-11-02', '2026-11-01']);
    } finally {
      service.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Grok usage tracking', () => {
  const ID = '11111111-2222-4333-8444-555555555555';
  const grokUsage = (over: Partial<SessionUsage> = {}): SessionUsage => ({
    sessionId: ID,
    cliTool: 'grok',
    usageSource: 'grok',
    costSource: 'estimated',
    collectionStatus: 'available',
    workingDir: '/work',
    inputTokens: 60,
    outputTokens: 20,
    reasoningTokens: 4,
    cacheCreationTokens: 0,
    cacheReadTokens: 90,
    totalCost: 0.12,
    models: [{ model: 'grok-4.7', inputTokens: 60, outputTokens: 20, cacheCreationTokens: 0, cacheReadTokens: 90, cost: 0.12 }],
    daily: [],
    dayTiming: 'event',
    contextUsedTokens: null,
    observedAt: '2027-01-02T05:33:21.000Z',
    currentModel: 'grok-4.7',
    currentReasoningEffort: 'xhigh',
    contextWindowTokens: null,
    messageCount: 2,
    firstMessageAt: '2027-01-01T23:00:00.000Z',
    lastMessageAt: '2027-01-02T05:33:21.000Z',
    parsedByteOffset: 0,
    ...over,
  });
  const backfill = (service: UsageService) => (service as unknown as { backfillFromDisk: () => void }).backfillFromDisk();

  it('reads a local usage file, refreshes it, and marks a missing file unavailable', async () => {
    mocks.readGrokSessionUsage.mockReturnValue(grokUsage());
    const service = new UsageService();
    try {
      service.trackSession(ID, '/work', 'grok', 'local');
      expect(service.getSessionUsage(ID)).toMatchObject({
        cliTool: 'grok', usageSource: 'grok', inputTokens: 60, environmentId: 'local', collectionStatus: 'available',
      });

      mocks.readGrokSessionUsage.mockReturnValue(grokUsage({ inputTokens: 80, outputTokens: 25 }));
      await service.refresh(ID);
      expect(service.getSessionUsage(ID)).toMatchObject({ inputTokens: 80, outputTokens: 25 });

      mocks.readGrokSessionUsage.mockReturnValue(null);
      service.untrackSession(ID);
      expect(service.getSessionUsage(ID)).toMatchObject({ inputTokens: 80, collectionStatus: 'available' });
    } finally {
      service.stop();
    }
  });

  it('reads the GROK_HOME a session was launched with', () => {
    mocks.grokUsagePath.mockImplementation(((sessionId: string, home = '/grok') => `${home}/${sessionId}/usage.json`) as never);
    mocks.readGrokSessionUsage.mockReturnValue(grokUsage());
    const service = new UsageService();
    try {
      service.trackSession(ID, '/work', 'grok', 'local', { env: { GROK_HOME: '/other' } });
      expect(mocks.readGrokSessionUsage).toHaveBeenLastCalledWith(ID, '/work', '/other');
      expect(mocks.db.usageSummaries.find(summary => summary.sessionId === ID)?.filePath).toBe(`/other/${ID}/usage.json`);
      // Resumed without the override, it goes back to the default home.
      service.trackSession(ID, '/work', 'grok', 'local', { env: { GROK_HOME: undefined } });
      expect(mocks.readGrokSessionUsage).toHaveBeenLastCalledWith(ID, '/work', undefined);
      expect(mocks.db.usageSummaries.find(summary => summary.sessionId === ID)?.filePath).toBe(`/grok/${ID}/usage.json`);
    } finally {
      service.stop();
    }
  });

  it('shows Usage unavailable until the first Grok file exists, then keeps last-known totals', async () => {
    const service = new UsageService();
    try {
      service.trackSession(ID, '/work', 'grok');
      expect(service.getSessionUsage(ID)).toMatchObject({
        cliTool: 'grok', usageSource: 'grok', collectionStatus: 'unavailable', observedAt: null,
      });

      mocks.readGrokSessionUsage.mockReturnValue(grokUsage());
      await service.refresh(ID);
      expect(service.getSessionUsage(ID)?.collectionStatus).toBe('available');

      mocks.readGrokSessionUsage.mockImplementation(() => { throw new Error('Grok usage file is too large'); });
      await service.refresh(ID);
      expect(service.getSessionUsage(ID)).toMatchObject({ inputTokens: 60, collectionStatus: 'available' });
    } finally {
      service.stop();
    }
  });

  it('backfills discovered Grok conversations and skips unreadable files', () => {
    mocks.scanGrokUsageSessions.mockReturnValue([
      { sessionId: ID, workingDir: '/repo', filePath: `/grok/${ID}/usage.json` },
      { sessionId: '22222222-2222-4333-8444-555555555555', workingDir: '/other', filePath: '/grok/other/usage.json' },
    ]);
    mocks.readGrokSessionUsage.mockImplementation((sessionId?: string) => sessionId === ID ? grokUsage({ workingDir: '/repo' }) : null);
    const service = new UsageService();
    try {
      backfill(service);
      expect(service.getSessionUsage(ID)).toMatchObject({ workingDir: '/repo', inputTokens: 60 });
      expect(service.getSessionUsage('22222222-2222-4333-8444-555555555555')).toBeNull();

      mocks.readGrokSessionUsage.mockReturnValue(grokUsage({ inputTokens: 90, workingDir: '/repo' }));
      backfill(service);
      expect(service.getSessionUsage(ID)?.inputTokens).toBe(90);
    } finally {
      service.stop();
    }
  });

  it('stores a remote Grok snapshot and keeps last-known totals when a later read fails', () => {
    const key = `remote:${JSON.stringify(['ssh-a', '', 'grok', ID])}`;
    const remote = { scope: 'ssh-a', nativeSessionId: ID, path: `agent-host/sessions/${ID}/usage.json`, identity: ID };
    const service = new UsageService();
    try {
      service.applyRemoteGrok(key, '/work', 'ssh-a', remote, null);
      expect(service.getSessionUsage(key)).toMatchObject({
        collectionStatus: 'unavailable', usageSource: 'grok', observedAt: null,
      });

      service.applyRemoteGrok(key, '/work', 'ssh-a', remote, grokUsage());
      expect(service.getSessionUsage(key)).toMatchObject({
        sessionId: key, environmentId: 'ssh-a', inputTokens: 60, workingDir: '/work',
      });

      service.applyRemoteGrok(key, '/work', 'ssh-a', remote, null);
      expect(service.getSessionUsage(key)).toMatchObject({ inputTokens: 60, collectionStatus: 'unavailable' });
    } finally {
      service.stop();
    }
  });

  it('restores a saved remote Grok summary and reprices a local Grok session from disk', () => {
    const key = `remote:${JSON.stringify(['ssh-a', '', 'grok', ID])}`;
    mocks.db.usageSummaries = [{
      sessionId: key, cliTool: 'grok', workingDir: '/work', filePath: '', remote: { scope: 'ssh-a', path: 'usage.json', nativeSessionId: ID, identity: ID },
      inputTokens: 12, outputTokens: 3, cacheCreationTokens: 0, cacheReadTokens: 0, totalCost: 0.02,
      models: [], messageCount: 1, usageSource: 'grok', observedAt: '2027-01-02T00:00:00.000Z',
      firstMessageAt: null, lastMessageAt: null, parsedByteOffset: 0,
    }];
    const service = new UsageService();
    try {
      service.applyRemoteGrok(key, '/work', 'ssh-a', { scope: 'ssh-a', path: 'usage.json', nativeSessionId: ID, identity: ID }, grokUsage({ inputTokens: 12 }));
      expect(service.getSessionUsage(key)?.inputTokens).toBe(12);

      mocks.readGrokSessionUsage.mockReturnValue(grokUsage({
        models: [{ model: 'grok-4.7', pricingBasis: 'unpriced', inputTokens: 60, outputTokens: 20, cacheCreationTokens: 0, cacheReadTokens: 90, cost: 0 }],
      }));
      service.trackSession(ID, '/work', 'grok');
      service.repriceApproximate();
      expect(mocks.readGrokSessionUsage).toHaveBeenCalled();
    } finally {
      service.stop();
    }
  });

  it('reactivates a tracked local Grok session and leaves a remote one alone during backfill', () => {
    mocks.readGrokSessionUsage.mockReturnValue(grokUsage());
    const service = new UsageService();
    try {
      service.trackSession(ID, '/work', 'grok');
      mocks.readGrokSessionUsage.mockReturnValue(grokUsage({ inputTokens: 70 }));
      service.trackSession(ID, '/next', 'grok');
      expect(service.getSessionUsage(ID)).toMatchObject({ workingDir: '/next', inputTokens: 70 });

      const remote = { scope: 'ssh-a', nativeSessionId: ID, path: 'usage.json', identity: ID };
      service.applyRemoteGrok(ID, '/remote', 'ssh-a', remote, grokUsage({ inputTokens: 15 }));
      mocks.scanGrokUsageSessions.mockReturnValue([{ sessionId: ID, workingDir: '/repo', filePath: `/grok/${ID}/usage.json` }]);
      mocks.readGrokSessionUsage.mockReturnValue(grokUsage({ inputTokens: 99 }));
      backfill(service);
      expect(service.getSessionUsage(ID)).toMatchObject({ inputTokens: 15, workingDir: '/remote' });
    } finally {
      service.stop();
    }
  });

  it('leaves a Grok session unwatched when no usage path can be built', () => {
    mocks.grokUsagePath.mockReturnValue(null as unknown as string);
    const service = new UsageService();
    try {
      service.trackSession('not-a-uuid', '/work', 'grok');
      expect(service.getSessionUsage('not-a-uuid')).toMatchObject({
        cliTool: 'grok', collectionStatus: 'unavailable', usageSource: 'grok',
      });
    } finally {
      service.stop();
    }
  });

  it('hydrates a persisted Grok summary with no observation as unavailable', () => {
    mocks.db.usageSummaries = [{
      sessionId: ID, cliTool: 'grok', workingDir: '/work', filePath: `/grok/${ID}/usage.json`,
      inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, totalCost: 0,
      models: [], messageCount: 0, usageSource: 'grok',
      firstMessageAt: null, lastMessageAt: null, parsedByteOffset: 0,
    }];
    const service = new UsageService();
    try {
      service.start();
      expect(service.getSessionUsage(ID)).toMatchObject({ cliTool: 'grok', collectionStatus: 'unavailable' });
    } finally {
      service.stop();
    }
  });
});
