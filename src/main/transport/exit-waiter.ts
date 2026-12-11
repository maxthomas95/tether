/**
 * Tracks whether a spawned PTY process has really exited, independently of
 * the transport's exit callbacks (dispose() clears those). Shutdown awaits it
 * so the app does not quit while native PTY teardown is still in flight.
 */
export class ExitWaiter {
  private exited = true;
  private resolveExit: (() => void) | null = null;
  private exitPromise: Promise<void> = Promise.resolve();

  /** Call right after a process was spawned. */
  arm(): void {
    this.exited = false;
    this.exitPromise = new Promise<void>(resolve => { this.resolveExit = resolve; });
  }

  /** Arms the waiter for a freshly spawned process and listens for its exit. */
  track(process: { onExit(listener: () => void): unknown }): void {
    this.arm();
    process.onExit(() => this.markExited());
  }

  /** Call from the native process's own exit handler. */
  markExited(): void {
    this.exited = true;
    this.resolveExit?.();
    this.resolveExit = null;
  }

  /** Resolves true once the process exited, or false after timeoutMs. */
  wait(timeoutMs: number): Promise<boolean> {
    if (this.exited) return Promise.resolve(true);
    return new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), timeoutMs);
      timer.unref?.();
      void this.exitPromise.then(() => {
        clearTimeout(timer);
        resolve(true);
      });
    });
  }
}
