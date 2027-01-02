/**
 * Without reports from the CLI, any output counts as work, so a redraw looks
 * like a few seconds of activity. Returning to the same rest within this time
 * continues it. Must be longer than the detector's 3 second waiting timeout.
 */
const BLIP_MS = 5_000;

/**
 * When a session's visible status began. The sidebar shows it as "4m", and the
 * renderer uses it to tell a new status from one the user has already seen.
 */
export class StatusClock {
  since = Date.now();
  private phase = 'working';
  private before: { phase: string; since: number; leftAt: number } | null = null;

  enter(phase: string, estimated: boolean): void {
    if (phase === this.phase) return;
    const now = Date.now();
    const resumed = estimated && this.before?.phase === phase && now - this.before.leftAt < BLIP_MS ? this.before.since : now;
    this.before = { phase: this.phase, since: this.since, leftAt: now };
    this.phase = phase;
    this.since = resumed;
  }
}
