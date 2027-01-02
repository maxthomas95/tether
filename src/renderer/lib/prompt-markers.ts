import type { IDecoration, IMarker, Terminal } from '@xterm/xterm';

export type Osc133Event =
  | { kind: 'prompt-start' }
  | { kind: 'command-end'; exitCode: number };

export interface PromptOverviewColors {
  promptColor: string;
  errorColor: string;
}

interface TrackedPrompt {
  marker: IMarker;
  decoration?: IDecoration;
  failed: boolean;
}

const MAX_PROMPT_MARKERS = 500;

/**
 * Parse a standard OSC 133 shell-integration payload (`A` prompt start,
 * `D[;exitCode]` command completion). Never parses or mutates visible text.
 */
export function parseOsc133(data: string): Osc133Event | null {
  const trimmed = data.trim();
  if (!trimmed) return null;
  if (trimmed === 'A' || trimmed.startsWith('A;')) {
    return { kind: 'prompt-start' };
  }
  if (trimmed === 'D') {
    return { kind: 'command-end', exitCode: 0 };
  }
  if (trimmed.startsWith('D;')) {
    const rest = trimmed.slice(2).split(';', 1)[0].trim();
    const parsed = rest === '' ? 0 : Number.parseInt(rest, 10);
    return { kind: 'command-end', exitCode: Number.isFinite(parsed) ? parsed : 0 };
  }
  return null;
}

export type PromptJumpTarget =
  | { kind: 'line'; line: number }
  | { kind: 'bottom' };

export function pickPromptJumpTarget(
  markerLines: readonly number[],
  viewportY: number,
  baseY: number,
  cursorY: number,
  direction: 'prev' | 'next',
): PromptJumpTarget | null {
  const sorted = Array.from(new Set(markerLines.filter(line => line >= 0))).sort((a, b) => a - b);
  if (sorted.length === 0) return null;

  const atBottom = viewportY >= baseY;
  const cursorLine = baseY + cursorY;

  if (direction === 'prev') {
    const anchor = atBottom ? Math.min(viewportY, cursorLine) : viewportY;
    const candidates = atBottom
      ? sorted.filter(line => line < cursorLine)
      : sorted.filter(line => line < anchor);
    if (candidates.length === 0) return null;
    const chosen = candidates[candidates.length - 1];
    if (chosen === viewportY) {
      return candidates.length >= 2 ? { kind: 'line', line: candidates[candidates.length - 2] } : null;
    }
    return { kind: 'line', line: chosen };
  }

  const next = sorted.find(line => line > viewportY);
  if (next !== undefined) return { kind: 'line', line: next };
  return !atBottom ? { kind: 'bottom' } : null;
}

/**
 * Passive per-terminal OSC 133 marker & overview-ruler tracker.
 * Holds weak-like xterm markers that auto-prune on scrollback eviction.
 */
export class PromptMarkerTracker {
  private readonly entries: TrackedPrompt[] = [];

  recordOsc133(terminal: Terminal, data: string, colors: PromptOverviewColors): void {
    const event = parseOsc133(data);
    if (!event) return;
    if (terminal.buffer.active.type !== 'normal') return;

    if (event.kind === 'prompt-start') {
      this.addPromptMarker(terminal, colors.promptColor);
      return;
    }
    if (event.kind === 'command-end' && event.exitCode !== 0) {
      this.markLatestFailed(terminal, colors.errorColor);
    }
  }

  private addPromptMarker(terminal: Terminal, color: string): void {
    if (typeof terminal.registerMarker !== 'function') return;
    const marker = terminal.registerMarker(0);
    if (!marker) return;

    const decoration = this.attachOverviewTick(terminal, marker, color, 'left');
    const entry: TrackedPrompt = { marker, decoration, failed: false };
    marker.onDispose(() => {
      const idx = this.entries.indexOf(entry);
      if (idx >= 0) this.entries.splice(idx, 1);
      try { entry.decoration?.dispose(); } catch { /* already disposed */ }
    });
    this.entries.push(entry);

    while (this.entries.length > MAX_PROMPT_MARKERS) {
      const oldest = this.entries.shift();
      if (oldest) this.disposeEntry(oldest);
    }
  }

  private markLatestFailed(terminal: Terminal, errorColor: string): void {
    const latest = this.entries[this.entries.length - 1];
    if (!latest || latest.marker.isDisposed || latest.failed) return;
    latest.failed = true;
    try { latest.decoration?.dispose(); } catch { /* ignore */ }
    latest.decoration = this.attachOverviewTick(terminal, latest.marker, errorColor, 'right');
  }

  private attachOverviewTick(
    terminal: Terminal,
    marker: IMarker,
    color: string,
    position: 'left' | 'right',
  ): IDecoration | undefined {
    if (typeof terminal.registerDecoration !== 'function') return undefined;
    try {
      return terminal.registerDecoration({
        marker,
        overviewRulerOptions: { color, position },
      });
    } catch {
      return undefined;
    }
  }

  jump(terminal: Terminal, direction: 'prev' | 'next'): boolean {
    const lines = this.entries
      .filter(entry => !entry.marker.isDisposed && entry.marker.line >= 0)
      .map(entry => entry.marker.line);
    const buf = terminal.buffer.active;
    const target = pickPromptJumpTarget(lines, buf.viewportY, buf.baseY, buf.cursorY, direction);
    if (target === null) return false;
    if (target.kind === 'bottom') {
      terminal.scrollToBottom();
    } else {
      terminal.scrollToLine(Math.max(0, target.line));
    }
    return true;
  }

  dispose(): void {
    for (const entry of [...this.entries]) {
      this.disposeEntry(entry);
    }
    this.entries.length = 0;
  }

  private disposeEntry(entry: TrackedPrompt): void {
    try { entry.decoration?.dispose(); } catch { /* ignore */ }
    try { entry.marker.dispose(); } catch { /* ignore */ }
  }
}
