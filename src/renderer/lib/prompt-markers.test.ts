import { describe, expect, it, vi } from 'vitest';
import type { IDecoration, IMarker, Terminal } from '@xterm/xterm';
import {
  PromptMarkerTracker,
  parseOsc133,
  pickPromptJumpTarget,
} from './prompt-markers';

describe('parseOsc133', () => {
  it('parses prompt-start (A) and command-end (D) sequences with exit codes', () => {
    expect(parseOsc133('A')).toEqual({ kind: 'prompt-start' });
    expect(parseOsc133('A;aid=42')).toEqual({ kind: 'prompt-start' });
    expect(parseOsc133('D')).toEqual({ kind: 'command-end', exitCode: 0 });
    expect(parseOsc133('D;0')).toEqual({ kind: 'command-end', exitCode: 0 });
    expect(parseOsc133('D;2;err=1')).toEqual({ kind: 'command-end', exitCode: 2 });
    expect(parseOsc133('B')).toBeNull();
    expect(parseOsc133('C')).toBeNull();
    expect(parseOsc133('')).toBeNull();
  });
});

describe('pickPromptJumpTarget', () => {
  it('jumps cleanly across prompts and back to bottom when moving forward', () => {
    const prompts = [5, 20, 42, 60];
    expect(pickPromptJumpTarget(prompts, 50, 50, 10, 'prev')).toEqual({ kind: 'line', line: 42 });
    expect(pickPromptJumpTarget(prompts, 42, 50, 10, 'prev')).toEqual({ kind: 'line', line: 20 });
    expect(pickPromptJumpTarget(prompts, 20, 50, 10, 'prev')).toEqual({ kind: 'line', line: 5 });
    expect(pickPromptJumpTarget(prompts, 5, 50, 10, 'prev')).toBeNull();
    expect(pickPromptJumpTarget(prompts, 20, 50, 10, 'next')).toEqual({ kind: 'line', line: 42 });
    expect(pickPromptJumpTarget(prompts, 42, 50, 10, 'next')).toEqual({ kind: 'line', line: 60 });
    expect(pickPromptJumpTarget(prompts, 48, 50, 10, 'next')).toEqual({ kind: 'line', line: 60 });
    expect(pickPromptJumpTarget([5, 20], 20, 50, 10, 'next')).toEqual({ kind: 'bottom' });
    expect(pickPromptJumpTarget([5, 20], 50, 50, 10, 'next')).toBeNull();
  });
});

describe('PromptMarkerTracker', () => {
  function fakeTerminal(bufferType: 'normal' | 'alternate' = 'normal') {
    const state = { viewportY: 40, baseY: 40, cursorY: 5, nextLine: 10 };
    const decorations: Array<{ color: string; position: string; disposed: boolean }> = [];
    const scrollToLine = vi.fn((line: number) => { state.viewportY = line; });
    const scrollToBottom = vi.fn(() => { state.viewportY = state.baseY; });

    const terminal = {
      buffer: {
        active: {
          get type() { return bufferType; },
          get viewportY() { return state.viewportY; },
          get baseY() { return state.baseY; },
          get cursorY() { return state.cursorY; },
        },
      },
      registerMarker: vi.fn(() => {
        const line = state.nextLine;
        state.nextLine += 15;
        let onDisposeCb: (() => void) | null = null;
        let disposed = false;
        const marker: IMarker = {
          id: line,
          get line() { return disposed ? -1 : line; },
          get isDisposed() { return disposed; },
          onDispose: (cb) => { onDisposeCb = cb; return { dispose: () => {} }; },
          dispose: () => {
            if (disposed) return;
            disposed = true;
            onDisposeCb?.();
          },
        };
        return marker;
      }),
      registerDecoration: vi.fn((opts: { overviewRulerOptions?: { color?: string; position?: string } }) => {
        const rec = {
          color: opts.overviewRulerOptions?.color ?? '',
          position: opts.overviewRulerOptions?.position ?? '',
          disposed: false,
        };
        decorations.push(rec);
        return {
          dispose: () => { rec.disposed = true; },
        } as unknown as IDecoration;
      }),
      scrollToLine,
      scrollToBottom,
    } as unknown as Terminal;

    return { terminal, state, decorations, scrollToLine, scrollToBottom };
  }

  it('records prompt markers, tints failed commands, and jumps between them', () => {
    const tracker = new PromptMarkerTracker();
    const fake = fakeTerminal();
    const colors = { promptColor: '#5fa8ff', errorColor: '#f87171' };

    tracker.recordOsc133(fake.terminal, 'A', colors); // line 10
    tracker.recordOsc133(fake.terminal, 'D;1', colors); // marks line 10 failed
    tracker.recordOsc133(fake.terminal, 'A', colors); // line 25

    expect(fake.decorations).toHaveLength(3);
    expect(fake.decorations[0].disposed).toBe(true);
    expect(fake.decorations[1]).toMatchObject({ color: '#f87171', position: 'right', disposed: false });
    expect(fake.decorations[2]).toMatchObject({ color: '#5fa8ff', position: 'left', disposed: false });

    expect(tracker.jump(fake.terminal, 'prev')).toBe(true);
    expect(fake.scrollToLine).toHaveBeenLastCalledWith(25);
    expect(tracker.jump(fake.terminal, 'prev')).toBe(true);
    expect(fake.scrollToLine).toHaveBeenLastCalledWith(10);
    expect(tracker.jump(fake.terminal, 'next')).toBe(true);
    expect(fake.scrollToLine).toHaveBeenLastCalledWith(25);
    expect(tracker.jump(fake.terminal, 'next')).toBe(true);
    expect(fake.scrollToBottom).toHaveBeenCalledOnce();

    tracker.dispose();
  });

  it('ignores OSC 133 while on the alternate screen buffer', () => {
    const tracker = new PromptMarkerTracker();
    const fake = fakeTerminal('alternate');
    tracker.recordOsc133(fake.terminal, 'A', { promptColor: '#5fa8ff', errorColor: '#f87171' });
    expect(fake.terminal.registerMarker).not.toHaveBeenCalled();
  });
});
