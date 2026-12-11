import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExitWaiter } from './exit-waiter';

describe('ExitWaiter', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('resolves immediately when nothing was spawned', async () => {
    await expect(new ExitWaiter().wait(10)).resolves.toBe(true);
  });

  it('resolves true when the process exits before the timeout', async () => {
    const waiter = new ExitWaiter();
    waiter.arm();
    const pending = waiter.wait(1000);
    waiter.markExited();
    await expect(pending).resolves.toBe(true);
    await expect(waiter.wait(1000)).resolves.toBe(true);
  });

  it('tracks a process through its exit listener', async () => {
    let listener: (() => void) | undefined;
    const waiter = new ExitWaiter();
    waiter.track({ onExit: (cb: () => void) => { listener = cb; } });
    const pending = waiter.wait(1000);
    listener?.();
    await expect(pending).resolves.toBe(true);
  });

  it('resolves false when the process outlives the timeout', async () => {
    vi.useFakeTimers();
    const waiter = new ExitWaiter();
    waiter.arm();
    const pending = waiter.wait(500);
    await vi.advanceTimersByTimeAsync(500);
    await expect(pending).resolves.toBe(false);
  });
});
