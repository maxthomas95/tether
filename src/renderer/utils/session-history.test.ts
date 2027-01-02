import { describe, expect, it } from 'vitest';
import {
  previousFocusedSession,
  pruneSessionHistory,
  recordSessionFocus,
} from './session-history';

describe('session focus MRU history', () => {
  it('toggles back and forth between the two most recently focused sessions', () => {
    const valid = new Set(['a', 'b', 'c']);
    let history: readonly string[] = [];
    history = recordSessionFocus(history, 'a');
    history = recordSessionFocus(history, 'b');

    expect(previousFocusedSession(history, 'b', valid)).toBe('a');

    history = recordSessionFocus(history, 'a');
    expect(previousFocusedSession(history, 'a', valid)).toBe('b');
  });

  it('falls back to older sessions when the immediate previous session is removed', () => {
    let history: readonly string[] = [];
    history = recordSessionFocus(history, 'a');
    history = recordSessionFocus(history, 'b');
    history = recordSessionFocus(history, 'c');

    const remaining = new Set(['a', 'c']);
    history = pruneSessionHistory(history, remaining);
    expect(history).toEqual(['c', 'a']);
    expect(previousFocusedSession(history, 'c', remaining)).toBe('a');
  });

  it('returns null when only the current session or no valid session is in history', () => {
    const single = new Set(['a']);
    const history = recordSessionFocus([], 'a');
    expect(previousFocusedSession(history, 'a', single)).toBeNull();
    expect(previousFocusedSession([], null, single)).toBeNull();
  });

  it('preserves array reference when recording null or the already-top session', () => {
    const history = recordSessionFocus([], 'a');
    expect(recordSessionFocus(history, null)).toBe(history);
    expect(recordSessionFocus(history, 'a')).toBe(history);
    expect(pruneSessionHistory(history, new Set(['a']))).toBe(history);
  });

  it('deduplicates re-focused sessions and bounds history length', () => {
    let history: readonly string[] = [];
    for (let i = 0; i < 80; i++) {
      history = recordSessionFocus(history, `s-${i}`);
    }
    expect(history).toHaveLength(64);
    expect(history[0]).toBe('s-79');

    history = recordSessionFocus(history, 's-50');
    expect(history[0]).toBe('s-50');
    expect(history.filter(id => id === 's-50')).toHaveLength(1);
    expect(history).toHaveLength(64);
  });
});
