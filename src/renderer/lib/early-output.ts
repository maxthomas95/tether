const MAX_SESSIONS = 32;
const MAX_CHARS = 1024 * 1024;

/**
 * Keeps output that arrives before its session has a terminal. A session's
 * first bytes can reach the window before the reply that names the session, and
 * they include ConPTY's startup query and input modes, so they cannot be lost.
 */
export class EarlyOutput {
  private readonly held = new Map<string, string>();
  private readonly opened = new Set<string>();

  hold(sessionId: string, data: string): void {
    // Late output of a session whose terminal is already gone is not wanted.
    if (this.opened.has(sessionId)) return;
    const current = this.held.get(sessionId) ?? '';
    if (current.length + data.length > MAX_CHARS) return;
    this.held.set(sessionId, current + data);
    // A launch that failed never gets a terminal; do not keep its output forever.
    if (this.held.size > MAX_SESSIONS) this.held.delete(this.held.keys().next().value!);
  }

  /** Call once the session's terminal exists. Returns what to write first. */
  take(sessionId: string): string {
    const data = this.held.get(sessionId) ?? '';
    this.held.delete(sessionId);
    this.opened.add(sessionId);
    return data;
  }
}
