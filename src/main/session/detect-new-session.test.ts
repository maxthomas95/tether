import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TranscriptInfo } from '../../shared/types';
import { createLogger } from '../logger';
import { detectNewSession } from './detect-new-session';

const transcript = (id: string, mtime = '2026-10-04T00:00:00Z'): TranscriptInfo => ({ id, mtime, preview: '' });
const logger = createLogger('detect-test');
const options = { claimedIds: new Set<string>(), logger, logLabel: 'test', pollIntervalMs: 50, timeoutMs: 100 };

afterEach(() => vi.useRealTimers());

describe('session transcript detection', () => {
  it('settles cancellation between polls and releases the timer', async () => {
    vi.useFakeTimers();
    const list = vi.fn().mockResolvedValue([]);
    const handle = detectNewSession({ ...options, list });
    await vi.advanceTimersByTimeAsync(0);
    handle.cancel();
    handle.cancel();
    await expect(handle.promise).resolves.toBeNull();
    await vi.advanceTimersByTimeAsync(500);
    expect(list).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not claim a transcript returned after cancellation', async () => {
    let complete!: (items: TranscriptInfo[]) => void;
    const claimedIds = new Set<string>();
    const handle = detectNewSession({ ...options, claimedIds, list: () => new Promise(resolve => { complete = resolve; }) });
    handle.cancel();
    await expect(handle.promise).resolves.toBeNull();
    complete([transcript('late')]);
    await Promise.resolve();
    expect(claimedIds.size).toBe(0);
  });

  it('ignores a read rejection that arrives after cancellation', async () => {
    let reject!: (error: Error) => void;
    const handle = detectNewSession({ ...options, list: () => new Promise((_resolve, fail) => { reject = fail; }) });
    handle.cancel();
    reject(new Error('late read failure'));
    await expect(handle.promise).resolves.toBeNull();
  });

  it.each(['synchronous', 'asynchronous'])('settles a %s read failure without rejecting', async (kind) => {
    const list = kind === 'synchronous'
      ? () => { throw new Error('read failed'); }
      : () => Promise.reject(new Error('read failed'));
    await expect(detectNewSession({ ...options, list }).promise).resolves.toBeNull();
  });

  it('handles a read failure on a scheduled poll', async () => {
    vi.useFakeTimers();
    const list = vi.fn().mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('read failed'));
    const handle = detectNewSession({ ...options, list });
    await vi.advanceTimersByTimeAsync(50);
    await expect(handle.promise).resolves.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('claims the earliest unclaimed new transcript after the initial snapshot', async () => {
    vi.useFakeTimers();
    const claimedIds = new Set(['other']);
    const list = vi.fn().mockResolvedValueOnce([transcript('existing')]).mockResolvedValueOnce([
      transcript('existing'), transcript('other'), transcript('later', '2026-10-04T00:00:02Z'), transcript('first'),
    ]);
    const handle = detectNewSession({ ...options, claimedIds, list, snapshotOnFirstTick: true });
    await vi.advanceTimersByTimeAsync(50);
    await expect(handle.promise).resolves.toBe('first');
    expect(claimedIds.has('first')).toBe(true);
  });

  it('settles a timeout without scheduling more reads', async () => {
    vi.useFakeTimers();
    const handle = detectNewSession({ ...options, list: () => [], preexistingIds: ['old'] });
    await vi.advanceTimersByTimeAsync(150);
    await expect(handle.promise).resolves.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('polls at the idle cadence after idleAfterMs and never times out with an infinite timeout', async () => {
    vi.useFakeTimers();
    const list = vi.fn(() => [] as TranscriptInfo[]);
    const handle = detectNewSession({
      ...options, list, preexistingIds: [], pollIntervalMs: 100, idlePollIntervalMs: 1_000, idleAfterMs: 1_000, timeoutMs: Infinity,
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(list).toHaveBeenCalledTimes(11);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(list).toHaveBeenCalledTimes(21);
    handle.cancel();
    await expect(handle.promise).resolves.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('takes one more look on a final check, then gives up', async () => {
    vi.useFakeTimers();
    const list = vi.fn(() => [] as TranscriptInfo[]);
    const handle = detectNewSession({ ...options, list, preexistingIds: [], timeoutMs: Infinity });
    await vi.advanceTimersByTimeAsync(10);
    handle.finalCheck();
    handle.finalCheck();
    await expect(handle.promise).resolves.toBeNull();
    expect(list).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('claims a transcript that the final look finds', async () => {
    vi.useFakeTimers();
    const list = vi.fn().mockReturnValueOnce([]).mockReturnValueOnce([transcript('written-before-exit')]);
    const handle = detectNewSession({ ...options, list, preexistingIds: [], timeoutMs: Infinity });
    await vi.advanceTimersByTimeAsync(10);
    handle.finalCheck();
    await expect(handle.promise).resolves.toBe('written-before-exit');
  });

  it('reads again after a read that was in flight when the final check came', async () => {
    let complete!: (items: TranscriptInfo[]) => void;
    const list = vi.fn()
      .mockReturnValueOnce(new Promise<TranscriptInfo[]>(resolve => { complete = resolve; }))
      .mockResolvedValueOnce([transcript('fresh')]);
    const handle = detectNewSession({ ...options, list, preexistingIds: [], timeoutMs: Infinity });
    handle.finalCheck();
    expect(list).toHaveBeenCalledOnce();
    complete([]);
    await expect(handle.promise).resolves.toBe('fresh');
    expect(list).toHaveBeenCalledTimes(2);
  });
});
