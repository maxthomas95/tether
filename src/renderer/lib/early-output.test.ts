import { describe, expect, it } from 'vitest';
import { EarlyOutput } from './early-output';

describe('EarlyOutput', () => {
  it('returns held output once, in order, for its own session', () => {
    const early = new EarlyOutput();
    early.hold('a', '1');
    early.hold('b', 'x');
    early.hold('a', '2');
    expect(early.take('a')).toBe('12');
    expect(early.take('a')).toBe('');
    expect(early.take('b')).toBe('x');
  });

  it('ignores output that arrives after the terminal was opened', () => {
    const early = new EarlyOutput();
    early.take('a');
    early.hold('a', 'late');
    expect(early.take('a')).toBe('');
  });

  it('drops the oldest sessions when many never get a terminal', () => {
    const early = new EarlyOutput();
    for (let i = 0; i < 40; i++) early.hold(`s${i}`, 'x');
    expect(early.take('s0')).toBe('');
    expect(early.take('s39')).toBe('x');
  });
});
