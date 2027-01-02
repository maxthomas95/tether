import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RemoteUsageService, type RemoteUsageSession } from './remote-usage-service';
import { UsageService } from './usage-service';
import { getDb } from '../db/database';
import type { RemoteUsageReply, RemoteUsageSource } from './remote-protocol';
import { RemoteProbeRequestError, type RemoteUsageConnection } from './remote-command';

vi.mock('electron', () => ({ app: { getPath: () => '' } }));
vi.mock('../cli/metadata-command', () => ({ runCliMetadata: async () => ({ ok: false, reason: 'unavailable' }) }));
vi.mock('../db/database');
vi.mock('../logger', () => ({ createLogger: () => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn() }) }));
vi.mock('./remote-command', async importOriginal => ({ ...await importOriginal<typeof import('./remote-command')>(), connectRemoteUsage: vi.fn() }));
vi.mock('../claude/transcripts', () => ({ transcriptPath: vi.fn(), scanAllTranscripts: () => [], readTranscriptCwd: () => null }));
vi.mock('../codex/transcripts', () => ({ scanAllCodexTranscripts: () => [] }));
vi.mock('../antigravity/usage-reader', async importOriginal => {
  const actual = await importOriginal<typeof import('../antigravity/usage-reader')>();
  return {
    ...actual,
    antigravityTranscriptFilePath: () => null,
    readAntigravitySubagentUsage: () => ({ messages: [], cursors: {}, advanced: false, rewritten: false }),
    scanAllAntigravityTranscripts: () => [],
  };
});
vi.mock('../opencode/usage-reader', () => ({ readCrushSessions: () => [] }));

const source: RemoteUsageSource = { scope: 'user-home', path: '/remote/rollout.jsonl', nativeSessionId: 'native', identity: 'inode' };
const message = JSON.stringify({ type: 'assistant', timestamp: '2026-09-07T10:00:00Z', message: { model: 'claude-sonnet-4', usage: { input_tokens: 20, output_tokens: 3 } } }) + '\n';
const reply: RemoteUsageReply = { status: 'ready', source, offset: 200, text: message, reset: false, more: false };
let remote: RemoteUsageService;
let usage: UsageService;

/** The real connection's `poll` is overloaded per request type; these tests drive a single-shape fake. */
function connection(poll: unknown, close: () => void = vi.fn()): RemoteUsageConnection {
  return { poll, close } as RemoteUsageConnection;
}

function options(id = 'pane'): RemoteUsageSession {
  return { sessionId: id, environmentId: 'env', workspace: '', workingDir: '/work', cli: 'claude', nativeSessionId: 'native', onSource: vi.fn(), onStatus: vi.fn() };
}

beforeEach(() => { vi.useFakeTimers(); getDb().usageSummaries = []; usage = new UsageService(); });
afterEach(() => { remote?.dispose(); usage.dispose(); vi.useRealTimers(); });

describe('remote usage collection lifecycle', () => {
  it('persists request accounting across remote restarts and resets it with a replaced file', () => {
    const key = 'remote:codex';
    const record = (input: number, cumulative: number) => JSON.stringify({
      type: 'token_usage_record', timestamp: '2026-10-02T00:01:00Z', payload: { thread_id: 'native',
        usage: { input_tokens: input, output_tokens: 10 },
        thread_token_usage: { input_tokens: cumulative, output_tokens: cumulative / 10 },
      },
    }) + '\n';
    usage.trackRemote(key, '/work', 'codex', 'env', source);
    usage.applyRemote(key, { ...reply, offset: 100, text: record(100, 100) });
    const restarted = new UsageService();
    try {
      expect(restarted.trackRemote(key, '/work', 'codex', 'env', source)).toEqual({ offset: 100, identity: 'inode' });
      restarted.applyRemote(key, { ...reply, offset: 200, text: record(100, 100) + record(100, 200) });
      expect(restarted.getSessionUsage(key)).toMatchObject({ inputTokens: 200, outputTokens: 20, messageCount: 2 });
      expect(getDb().usageSummaries[0].codexRequestUsage?.tokenUsage.totalTokens).toBe(220);
      restarted.applyRemote(key, { ...reply, offset: 50, reset: true, text: record(100, 100) });
      expect(restarted.getSessionUsage(key)).toMatchObject({ inputTokens: 100, outputTokens: 10, messageCount: 1 });
    } finally { restarted.dispose(); }
  });

  it('persists cursors, retries disconnects, and never recounts a chunk', async () => {
    const poll = vi.fn()
      .mockResolvedValueOnce({ status: 'ready', source })
      .mockResolvedValueOnce(reply)
      .mockRejectedValueOnce(new Error('connection lost'))
      .mockResolvedValue({ ...reply, text: '', offset: 200 });
    const close = vi.fn();
    const connect = vi.fn(async () => ({ poll, close }));
    remote = new RemoteUsageService(connect, usage);
    const o = options();
    remote.start(o);
    await vi.advanceTimersByTimeAsync(0);
    expect(usage.getAll().byEnvironment?.[0].totalTokens).toBe(23);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(o.onStatus).toHaveBeenLastCalledWith('unavailable');
    expect(close).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(poll.mock.calls.at(-1)?.[0].cursor).toEqual({ offset: 200, identity: 'inode' });
    expect(usage.getAll().byEnvironment?.[0].totalTokens).toBe(23);
    expect(o.onStatus).toHaveBeenLastCalledWith('collecting');
    expect(getDb().usageSummaries[0].remote).toEqual(source);
  });

  it('restores the Codex model and byte cursor after restart without reading remote paths locally', () => {
    const key = 'remote:codex';
    usage.trackRemote(key, '/work', 'codex', 'env', source);
    usage.applyRemote(key, { ...reply, offset: 80, text: JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-5' } }) + '\n' });
    const restarted = new UsageService();
    expect(restarted.trackRemote(key, '/work', 'codex', 'env', source)).toEqual({ offset: 80, identity: 'inode' });
    restarted.applyRemote(key, { ...reply, text: JSON.stringify({ type: 'event_msg', timestamp: '2026-09-07T10:00:00Z', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 10, output_tokens: 4 } } } }) + '\n' });
    expect(restarted.getSessionUsage(key)?.models[0].model).toBe('gpt-5');
    restarted.applyRemote(key, { ...reply, text: message });
    expect(restarted.getSessionUsage(key)?.inputTokens).toBe(10);
    restarted.dispose();
  });

  it('resets totals when the remote file is replaced', () => {
    usage.trackRemote('remote:a', '/work', 'claude', 'env', source);
    usage.applyRemote('remote:a', reply);
    usage.applyRemote('remote:a', { ...reply, source: { ...source, identity: 'replacement' }, reset: true });
    expect(usage.getSessionUsage('remote:a')?.inputTokens).toBe(20);
  });

  it('keeps Codex cumulative checkpoints, event dates and metadata across chunks and restarts', () => {
    const key = 'remote:codex';
    const counters = (input: number, output: number) => ({ input_tokens: input, cached_input_tokens: input / 2, output_tokens: output, reasoning_output_tokens: output / 2, total_tokens: input + output });
    const event = (timestamp: string, input: number, output: number) => JSON.stringify({ type: 'event_msg', timestamp, payload: { type: 'token_count', info: {
      total_token_usage: counters(input, output), last_token_usage: counters(20, 4), model_context_window: 1000,
    } } }) + '\n';
    usage.trackRemote(key, '/work', 'codex', 'env', source);
    const context = JSON.stringify({ type: 'turn_context', timestamp: '2026-09-06T23:59:00Z', payload: { model: 'gpt-5', effort: 'high' } }) + '\n';
    usage.applyRemote(key, { ...reply, offset: 100, text: context + event('2026-09-06T23:59:00Z', 20, 4) });
    const restarted = new UsageService();
    restarted.start();
    expect(restarted.trackRemote(key, '/work', 'codex', 'env', source)).toEqual({ offset: 100, identity: 'inode' });
    restarted.applyRemote(key, { ...reply, offset: 200, text: event('2026-09-07T00:01:00Z', 20, 4) });
    restarted.applyRemote(key, { ...reply, offset: 300, text: event('2026-09-07T00:02:00Z', 40, 8) });
    const result = restarted.getSessionUsage(key)!;
    expect(result).toMatchObject({ inputTokens: 20, cacheReadTokens: 20, outputTokens: 8, reasoningTokens: 4, messageCount: 2, currentModel: 'gpt-5', currentReasoningEffort: 'high', contextWindowTokens: 1000, contextUsedTokens: 24, observedAt: '2026-09-07T00:02:00Z', dayTiming: 'event' });
    expect(result.daily?.map(d => [d.date, d.outputTokens])).toEqual([['2026-09-07', 4], ['2026-09-06', 4]]);
    restarted.applyRemote(key, { ...reply, offset: 50, reset: true, text: event('2026-09-07T00:03:00Z', 40, 8) });
    expect(restarted.getSessionUsage(key)).toMatchObject({ outputTokens: 8, messageCount: 1, currentReasoningEffort: null });
    restarted.dispose();
  });

  it('preserves legacy remote totals until a successful full reread migrates them', async () => {
    usage.trackRemote('remote:legacy', '/work', 'claude', 'env', source);
    usage.applyRemote('remote:legacy', reply);
    const saved = getDb().usageSummaries[0];
    delete saved.usageSchemaVersion;
    delete saved.dayTiming;
    delete saved.daily;
    const restarted = new UsageService();
    restarted.start();
    await restarted.refresh('remote:legacy');
    expect(restarted.getSessionUsage('remote:legacy')).toMatchObject({ inputTokens: 20, dayTiming: 'legacy' });
    expect(getDb().usageSummaries[0].usageSchemaVersion).toBeUndefined();
    expect(restarted.trackRemote('remote:legacy', '/work', 'claude', 'env', source)).toEqual({ offset: 0, identity: '' });
    restarted.applyRemote('remote:legacy', { ...reply, reset: true });
    expect(restarted.getSessionUsage('remote:legacy')).toMatchObject({ inputTokens: 20, messageCount: 1, dayTiming: 'event' });
    expect(restarted.getSessionUsage('remote:legacy')?.daily?.[0].date).toBe('2026-09-07');
    expect(getDb().usageSummaries[0].usageSchemaVersion).toBe(3);
    restarted.dispose();
  });

  it('counts a Claude message once when its lines arrive in separate reads, also after a restart', () => {
    const key = 'remote:claude';
    const line = (id: string, output: number) => JSON.stringify({ type: 'assistant', timestamp: '2026-12-30T10:00:00Z',
      message: { id, model: 'claude-sonnet-4', usage: { input_tokens: 2, output_tokens: output } } }) + '\n';
    usage.trackRemote(key, '/work', 'claude', 'env', source);
    usage.applyRemote(key, { ...reply, offset: 100, text: line('msg_1', 40) });
    usage.applyRemote(key, { ...reply, offset: 200, text: line('msg_1', 40) });
    const restarted = new UsageService();
    try {
      expect(restarted.trackRemote(key, '/work', 'claude', 'env', source)).toEqual({ offset: 200, identity: 'inode' });
      restarted.applyRemote(key, { ...reply, offset: 300, text: line('msg_1', 40) + line('msg_2', 5) });
      expect(restarted.getSessionUsage(key)).toMatchObject({ outputTokens: 45, inputTokens: 4, messageCount: 2 });
    } finally { restarted.dispose(); }
  });

  it('ignores a read already under way when a rebuild is requested, then starts over', () => {
    const key = 'remote:reprice';
    const priced = message.replace('claude-sonnet-4', 'claude-sonnet-4-5');
    usage.trackRemote(key, '/work', 'claude', 'env', source);
    usage.applyRemote(key, { ...reply, text: priced });
    usage.trackRemote(key, '/work', 'claude', 'env', source);
    usage.getSessionUsage(key)!.models[0].pricingBasis = 'approximate';
    usage.repriceApproximate();

    usage.applyRemote(key, { ...reply, offset: 300, text: priced });
    expect(usage.getSessionUsage(key)).toMatchObject({ inputTokens: 20, parsedByteOffset: 200 });

    expect(usage.trackRemote(key, '/work', 'claude', 'env', source)).toEqual({ offset: 0, identity: '' });
    usage.applyRemote(key, { ...reply, offset: 300, reset: true, text: priced + priced });
    expect(usage.getSessionUsage(key)).toMatchObject({ inputTokens: 40, parsedByteOffset: 300 });
    expect(usage.getSessionUsage(key)!.models[0].pricingBasis).toBe('exact');
  });

  it('shares a connection per workspace and separates different workspaces', async () => {
    const connect = vi.fn(async () => connection(vi.fn(async () => ({ status: 'pending' as const }))));
    remote = new RemoteUsageService(connect, usage);
    remote.start(options('a'));
    remote.start(options('b'));
    remote.start({ ...options('c'), workspace: 'different-workspace' });
    await vi.advanceTimersByTimeAsync(0);
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it('does a final read after an exit during an in-flight poll, then closes the connection', async () => {
    let finish!: (value: RemoteUsageReply) => void;
    const poll = vi.fn()
      .mockResolvedValueOnce({ status: 'ready', source })
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue({ ...reply, text: message, offset: 400 });
    const close = vi.fn();
    remote = new RemoteUsageService(async () => connection(poll, close), usage);
    remote.start(options());
    await vi.advanceTimersByTimeAsync(0);
    remote.stop('pane');
    finish(reply);
    await vi.advanceTimersByTimeAsync(250);
    expect(poll).toHaveBeenCalledTimes(3);
    expect(usage.getAll().byEnvironment?.[0].totalTokens).toBe(46);
    expect(close).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(poll).toHaveBeenCalledTimes(3);
  });

  it('closes a late connection and ignores late replies after disposal', async () => {
    let connected!: (value: RemoteUsageConnection) => void;
    const poll = vi.fn();
    const close = vi.fn();
    remote = new RemoteUsageService(() => new Promise(resolve => { connected = resolve; }), usage);
    remote.start(options());
    remote.dispose();
    connected(connection(poll, close));
    await vi.advanceTimersByTimeAsync(0);
    expect(close).toHaveBeenCalledOnce();
    expect(poll).not.toHaveBeenCalled();
    expect(usage.getAll().totalCost).toBe(0);
  });

  it('keeps a healthy CLI collecting when another CLI on the same environment cannot read its files', async () => {
    const poll = vi.fn(async (request: { marker: string; cursor?: unknown }) => {
      if (request.marker === 'broken') throw new Error('unreadable');
      return request.cursor ? reply : { status: 'ready' as const, source };
    });
    remote = new RemoteUsageService(async () => connection(poll), usage);
    const healthy = options('healthy');
    remote.start(options('broken'));
    remote.start(healthy);
    await vi.advanceTimersByTimeAsync(0);
    expect(healthy.onStatus).toHaveBeenLastCalledWith('collecting');
    expect(usage.getAll().byEnvironment?.[0].totalTokens).toBe(23);
  });

  it.each([
    ['keeps the reader when one session gets an error reply', 'reply', 1],
    ['replaces a reader that has died', 'dead', 2],
    ['replaces a reader that stopped answering', 'timeout', 2],
  ] as const)('%s', async (_name, kind, connects) => {
    const poll = vi.fn(async (request: { marker: string; cursor?: unknown }) => {
      if (request.marker === 'broken') throw new RemoteProbeRequestError('failed', kind);
      return request.cursor ? { ...reply, text: '' } : { status: 'ready' as const, source };
    });
    const close = vi.fn();
    const connect = vi.fn(async () => connection(poll, close));
    remote = new RemoteUsageService(connect, usage);
    const broken = options('broken');
    const healthy = options('healthy');
    remote.start(broken);
    remote.start(healthy);
    await vi.advanceTimersByTimeAsync(0);
    expect(broken.onStatus).toHaveBeenLastCalledWith('unavailable');
    expect(healthy.onStatus).toHaveBeenLastCalledWith('collecting');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(connect).toHaveBeenCalledTimes(connects);
    expect(close).toHaveBeenCalledTimes(kind === 'reply' ? 0 : 2);
  });

  it('does not remove a successor group when a cancelled connection completes late', async () => {
    let finish!: (value: RemoteUsageConnection) => void;
    const poll = vi.fn(async () => ({ status: 'pending' as const }));
    const close = vi.fn();
    const connect = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue({ poll, close });
    remote = new RemoteUsageService(connect, usage);
    remote.start(options('old'));
    remote.dispose();
    remote.start(options('new'));
    finish({ poll: vi.fn(), close: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    remote.stop('new');
    await vi.advanceTimersByTimeAsync(0);
    expect(close).toHaveBeenCalledOnce();
  });

  it('merges remote Claude subagent chunks even when the parent transcript offset is unchanged', () => {
    const key = 'remote:claude-sub';
    const subMessage = JSON.stringify({
      type: 'assistant',
      timestamp: '2026-09-07T10:05:00Z',
      message: { id: 'msg-sub', model: 'claude-haiku-4-5', usage: { input_tokens: 50, output_tokens: 12 } },
    }) + '\n';
    usage.trackRemote(key, '/work', 'claude', 'env', source);
    usage.applyRemote(key, { ...reply, offset: 200, text: message });
    expect(usage.getSessionUsage(key)).toMatchObject({ inputTokens: 20, outputTokens: 3, currentModel: 'claude-sonnet-4' });

    // Parent offset stays at 200, subagent adds new tokens; parent currentModel stays unchanged
    usage.applyRemote(key, {
      status: 'ready',
      source,
      offset: 200,
      text: '',
      reset: false,
      subagents: [{ id: 'agent-1.jsonl', identity: 'sub-id-1', offset: 140, reset: false, text: subMessage, more: false }],
    });
    expect(usage.getSessionUsage(key)).toMatchObject({ inputTokens: 70, outputTokens: 15, currentModel: 'claude-sonnet-4', messageCount: 2 });
    expect(usage.getRemoteSubagentCursors(key)).toEqual({ 'agent-1.jsonl': { offset: 140, identity: 'sub-id-1' } });
  });

  it('tracks remote Antigravity usage and child chunks via applyRemote', () => {
    const key = 'remote:agy-1';
    const agyStep = JSON.stringify({
      type: 'PLANNER_RESPONSE',
      response_id: 'r1',
      model: 'gemini-4-neon-xhigh',
      input_tokens: 100,
      cache_read_tokens: 400,
      output_tokens: 25,
      created_at: '2026-12-01T10:00:00Z',
    }) + '\n';
    const childStep = JSON.stringify({
      type: 'PLANNER_RESPONSE',
      response_id: 'c1',
      model: 'gemini-4-carbon-low',
      input_tokens: 40,
      cache_read_tokens: 60,
      output_tokens: 10,
      created_at: '2026-12-01T10:01:00Z',
    }) + '\n';

    usage.trackRemote(key, '/work', 'antigravity', 'env', source);
    usage.applyRemote(key, {
      status: 'ready',
      source,
      offset: 180,
      text: agyStep,
      reset: false,
      subagents: [{ id: '22222222-2222-4222-8222-222222222222', identity: 'child-1', offset: 120, reset: false, text: childStep, more: false }],
    });
    expect(usage.getSessionUsage(key)).toMatchObject({
      cliTool: 'antigravity',
      inputTokens: 140,
      cacheReadTokens: 460,
      outputTokens: 35,
      currentModel: 'gemini-4-neon-xhigh',
      contextUsedTokens: 500,
      messageCount: 2,
    });
  });
});
