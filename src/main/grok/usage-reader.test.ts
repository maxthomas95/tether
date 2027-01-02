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

import { readGrokSessionUsage, scanGrokUsageSessions, splitGrokInput } from './usage-reader';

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

  it('returns null when the usage file is missing or the id is not a UUID', () => {
    expect(readGrokSessionUsage(ID, 'C:\\repo\\tether', home)).toBeNull();
    expect(readGrokSessionUsage('../etc', 'C:\\repo\\tether', home)).toBeNull();
  });
});
