import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() } }));
vi.mock('../usage/model-pricing', () => ({
  calculateMessageCost: (_model: string, input: number, output: number, create: number, _hour: number, read: number) =>
    input + output + create + read,
  getModelPricingBasis: () => 'exact',
}));

import { grokLastTurnSummaryPath, grokUsagePath, parseGrokUsageJson, readGrokSessionUsage, scanGrokUsageSessions, splitGrokInput } from './usage-reader';

const ID = '11111111-2222-4333-8444-555555555555';
let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-grok-usage-'));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

function writeSession(usage: unknown, cwd = 'C:\\repo\\tether') {
  const dir = path.join(home, 'agent-host', 'sessions', ID);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
    sessionId: ID, title: 'chat', workspacePaths: [cwd], isArchived: false,
  }));
  fs.writeFileSync(path.join(dir, 'usage.json'), JSON.stringify(usage));
}

describe('splitGrokInput', () => {
  it('treats cache reads as part of Grok input', () => {
    expect(splitGrokInput({ inputTokens: 100, cachedReadTokens: 80, cacheCreationTokens: 5 })).toEqual({
      inputTokens: 15, cacheReadTokens: 80, cacheCreationTokens: 5,
    });
  });

  it('keeps the reported input when cache totals exceed it', () => {
    expect(splitGrokInput({ inputTokens: 10, cachedReadTokens: 8, cacheCreationTokens: 5 })).toEqual({
      inputTokens: 10, cacheReadTokens: 8, cacheCreationTokens: 5,
    });
  });
});

describe('Grok usage paths', () => {
  it('builds usage and last-reply paths only for UUID conversation ids', () => {
    expect(grokUsagePath(ID, home)).toBe(path.join(home, 'agent-host', 'sessions', ID, 'usage.json'));
    expect(grokLastTurnSummaryPath(ID, home)).toBe(path.join(home, 'agent-host', 'sessions', ID, 'grok-last-turn-summary'));
    expect(grokUsagePath('../etc', home)).toBeNull();
    expect(grokLastTurnSummaryPath('not-a-uuid', home)).toBeNull();
  });
});

describe('readGrokSessionUsage', () => {
  it('rolls turns into daily totals and uncached input', () => {
    writeSession({
      sessionId: ID,
      updatedAt: '2027-01-02T05:33:21.000Z',
      session: {
        inputTokens: 150, outputTokens: 20, cachedReadTokens: 90, cacheCreationTokens: 0,
        reasoningTokens: 4, turnCount: 2, primaryModelId: 'grok-4.7',
      },
      turns: [
        {
          endedAt: '2027-01-01T23:00:00.000Z',
          inputTokens: 50, outputTokens: 5, cachedReadTokens: 30, cacheCreationTokens: 0,
          reasoningTokens: 1, primaryModelId: 'grok-4.7',
        },
        {
          endedAt: '2027-01-02T05:33:21.000Z',
          inputTokens: 100, outputTokens: 15, cachedReadTokens: 60, cacheCreationTokens: 0,
          reasoningTokens: 3, primaryModelId: 'grok-4.7',
        },
      ],
    });

    const usage = readGrokSessionUsage(ID, 'C:\\repo\\tether', home);
    expect(usage).toMatchObject({
      cliTool: 'grok',
      usageSource: 'grok',
      costSource: 'estimated',
      inputTokens: 60,
      outputTokens: 20,
      cacheReadTokens: 90,
      reasoningTokens: 4,
      messageCount: 2,
      currentModel: 'grok-4.7',
      dayTiming: 'event',
    });
    expect(usage?.daily?.map(day => day.date)).toEqual(['2027-01-01', '2027-01-02']);
    expect(scanGrokUsageSessions(home)).toEqual([
      { sessionId: ID, workingDir: 'C:\\repo\\tether', filePath: path.join(home, 'agent-host', 'sessions', ID, 'usage.json') },
    ]);
  });

  it('splits a turn across the models Grok recorded', () => {
    writeSession({
      sessionId: ID,
      updatedAt: '2027-01-02T00:00:00.000Z',
      session: {
        inputTokens: 30, outputTokens: 6, cachedReadTokens: 0, cacheCreationTokens: 0,
        reasoningTokens: 0, turnCount: 1, primaryModelId: 'grok-4.7',
        modelUsage: {
          'grok-4.7': { inputTokens: 20, outputTokens: 4, cachedReadTokens: 0, cacheCreationTokens: 0, reasoningTokens: 0 },
          'grok-4.6': { inputTokens: 10, outputTokens: 2, cachedReadTokens: 0, cacheCreationTokens: 0, reasoningTokens: 0 },
        },
      },
      turns: [{
        endedAt: '2027-01-02T00:00:00.000Z',
        inputTokens: 30, outputTokens: 6, cachedReadTokens: 0, cacheCreationTokens: 0,
        reasoningTokens: 0, primaryModelId: 'grok-4.7',
        modelUsage: {
          'grok-4.7': { inputTokens: 20, outputTokens: 4, cachedReadTokens: 0, cacheCreationTokens: 0, reasoningTokens: 0 },
          'grok-4.6': { inputTokens: 10, outputTokens: 2, cachedReadTokens: 0, cacheCreationTokens: 0, reasoningTokens: 0 },
        },
      }],
    });
    fs.writeFileSync(path.join(home, 'agent-host', 'sessions', ID, 'grok-session-effort'), 'grok-4.7\nxhigh\n');
    const usage = readGrokSessionUsage(ID, 'C:\\repo\\tether', home);
    expect(usage?.models.map(model => model.model).sort()).toEqual(['grok-4.6', 'grok-4.7']);
    expect(usage?.currentReasoningEffort).toBe('xhigh');
    expect(usage?.messageCount).toBe(1);
  });

  it('keeps a CLI-reported cost when the file has one', () => {
    writeSession({
      sessionId: ID,
      updatedAt: '2027-01-02T00:00:00.000Z',
      session: {
        inputTokens: 10, outputTokens: 2, cachedReadTokens: 0, cacheCreationTokens: 0,
        reasoningTokens: 0, turnCount: 1, primaryModelId: 'grok-4.7', costUsdTicks: 25_000_000_000,
      },
      turns: [],
    });
    expect(readGrokSessionUsage(ID, 'C:\\repo\\tether', home)).toMatchObject({
      costSource: 'reported',
      totalCost: 2.5,
    });
  });

  const bucket = (input: number, extra = {}) => ({
    inputTokens: input, outputTokens: 0, cachedReadTokens: 0, cacheCreationTokens: 0, reasoningTokens: 0, ...extra,
  });

  it('spreads a turn cost over models that have none of their own', () => {
    const turn = bucket(40, {
      primaryModelId: 'grok-4.7', costUsdTicks: 50_000_000_000,
      modelUsage: { 'grok-4.7': bucket(30), 'grok-4.6': bucket(10) },
    });
    writeSession({
      sessionId: ID, session: turn, turns: [{ ...turn, endedAt: '2027-01-02T00:00:00.000Z' }],
    });
    const usage = readGrokSessionUsage(ID, 'C:\\repo\\tether', home);
    expect(usage).toMatchObject({ costSource: 'reported', totalCost: 5 });
    expect(usage?.models.map(model => [model.model, model.cost])).toEqual([['grok-4.7', 3.75], ['grok-4.6', 1.25]]);
    expect(usage?.daily?.[0].totalCost).toBe(5);
  });

  it('gives models without a cost only what the others left over', () => {
    writeSession({
      sessionId: ID,
      session: bucket(40, {
        primaryModelId: 'grok-4.7', costUsdTicks: 50_000_000_000,
        modelUsage: { 'grok-4.7': bucket(30, { costUsdTicks: 40_000_000_000 }), 'grok-4.6': bucket(0) },
      }),
      turns: [],
    });
    expect(readGrokSessionUsage(ID, 'C:\\repo\\tether', home)?.models.map(model => model.cost)).toEqual([4, 1]);
  });

  it('calls the total estimated when any turn had to be priced by Tether', () => {
    writeSession({
      sessionId: ID,
      session: bucket(20, { primaryModelId: 'grok-4.7', costUsdTicks: 50_000_000_000 }),
      turns: [
        { ...bucket(10, { costUsdTicks: 20_000_000_000 }), endedAt: '2027-01-02T00:00:00.000Z' },
        { ...bucket(10), endedAt: '2027-01-02T01:00:00.000Z' },
      ],
    });
    expect(readGrokSessionUsage(ID, 'C:\\repo\\tether', home)).toMatchObject({ costSource: 'estimated', totalCost: 12 });
  });

  it('returns null when the usage file is missing or the id is not a UUID', () => {
    expect(readGrokSessionUsage(ID, 'C:\\repo\\tether', home)).toBeNull();
    expect(readGrokSessionUsage('../etc', 'C:\\repo\\tether', home)).toBeNull();
  });

  it('uses a session snapshot when Grok has not written turns yet', () => {
    writeSession({
      sessionId: ID,
      session: {
        inputTokens: 10, outputTokens: 2, cachedReadTokens: 0, cacheCreationTokens: 0,
        reasoningTokens: 0, primaryModelId: 'grok-4.7',
      },
    });
    expect(readGrokSessionUsage(ID, 'C:\\repo\\tether', home)).toMatchObject({
      dayTiming: 'snapshot', messageCount: 1, currentModel: 'grok-4.7',
    });
  });

  it('ignores a single-line effort file and a spaced effort value', () => {
    writeSession({
      sessionId: ID,
      updatedAt: '2027-01-02T00:00:00.000Z',
      session: {
        inputTokens: 10, outputTokens: 2, cachedReadTokens: 0, cacheCreationTokens: 0,
        reasoningTokens: 0, turnCount: 1, primaryModelId: 'grok-4.7',
      },
      turns: [],
    });
    const effortPath = path.join(home, 'agent-host', 'sessions', ID, 'grok-session-effort');
    fs.writeFileSync(effortPath, 'high\n');
    expect(readGrokSessionUsage(ID, 'C:\\repo\\tether', home)?.currentReasoningEffort).toBe('high');
    fs.writeFileSync(effortPath, 'not an effort\n');
    expect(readGrokSessionUsage(ID, 'C:\\repo\\tether', home)?.currentReasoningEffort).toBeNull();
  });

  it('throws when the usage file is too large', () => {
    writeSession({ sessionId: ID, session: { inputTokens: 1, outputTokens: 1 } });
    const filePath = path.join(home, 'agent-host', 'sessions', ID, 'usage.json');
    fs.writeFileSync(filePath, 'x'.repeat(2 * 1024 * 1024 + 1));
    expect(() => readGrokSessionUsage(ID, 'C:\\repo\\tether', home)).toThrow(/too large/);
  });
});

describe('parseGrokUsageJson', () => {
  it('rejects malformed JSON, a mismatched id, and a missing session bucket', () => {
    expect(parseGrokUsageJson('not json', ID, '/work')).toBeNull();
    expect(parseGrokUsageJson(JSON.stringify({ sessionId: 'other', session: { inputTokens: 1, outputTokens: 1 } }), ID, '/work')).toBeNull();
    expect(parseGrokUsageJson(JSON.stringify({ sessionId: ID, session: {} }), ID, '/work')).toBeNull();
  });
});

describe('scanGrokUsageSessions', () => {
  it('skips folders that are not conversations with a cwd', () => {
    fs.mkdirSync(path.join(home, 'agent-host', 'sessions', 'not-a-uuid'), { recursive: true });
    const missingUsage = '22222222-2222-4333-8444-555555555555';
    fs.mkdirSync(path.join(home, 'agent-host', 'sessions', missingUsage), { recursive: true });
    writeSession({
      sessionId: ID,
      session: { inputTokens: 1, outputTokens: 1, primaryModelId: 'grok-4.7' },
    });
    fs.writeFileSync(path.join(home, 'agent-host', 'sessions', ID, 'meta.json'), JSON.stringify({ workspacePaths: [] }));
    expect(scanGrokUsageSessions(home)).toEqual([]);
    fs.rmSync(path.join(home, 'agent-host', 'sessions', ID, 'meta.json'));
    expect(scanGrokUsageSessions(home)).toEqual([]);
    expect(scanGrokUsageSessions(path.join(home, 'missing'))).toEqual([]);
  });
});
