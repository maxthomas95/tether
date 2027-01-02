import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StatusClock } from './status-clock';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
afterEach(() => { vi.useRealTimers(); });

it('starts over for every new status', () => {
  const clock = new StatusClock();
  expect(clock.since).toBe(1_000_000);
  vi.advanceTimersByTime(60_000);
  clock.enter('working', false);
  expect(clock.since).toBe(1_000_000);
  clock.enter('done', false);
  expect(clock.since).toBe(1_060_000);
  // A real turn can be short, and its result is news.
  vi.advanceTimersByTime(1_000);
  clock.enter('working', false);
  clock.enter('done', false);
  expect(clock.since).toBe(1_061_000);
});

it('continues an estimated rest after a moment of output, but not after real work', () => {
  const clock = new StatusClock();
  clock.enter('rest', true);
  const rest = clock.since;
  vi.advanceTimersByTime(30_000);
  clock.enter('working', true);
  vi.advanceTimersByTime(3_500);
  clock.enter('rest', true);
  expect(clock.since).toBe(rest);
  clock.enter('working', true);
  vi.advanceTimersByTime(20_000);
  clock.enter('rest', true);
  expect(clock.since).toBe(Date.now());
});
