import { afterEach, describe, expect, it, vi } from 'vitest';
import { playNotificationChime, resetChimeContextForTests } from './notification-chime';

function fakeAudioContext(state: AudioContextState = 'running') {
  const oscillators: Array<{ freq: number[]; start: number[]; stop: number[] }> = [];
  const resume = vi.fn(async () => {});
  const ctx = {
    state,
    currentTime: 1,
    destination: {},
    resume,
    createOscillator: vi.fn(() => {
      const record = { freq: [] as number[], start: [] as number[], stop: [] as number[] };
      oscillators.push(record);
      return {
        type: 'sine',
        frequency: { setValueAtTime: (value: number) => record.freq.push(value) },
        connect: vi.fn(),
        start: (at: number) => record.start.push(at),
        stop: (at: number) => record.stop.push(at),
      };
    }),
    createGain: vi.fn(() => ({
      gain: {
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
    })),
  } as unknown as AudioContext;
  return { ctx, oscillators, resume };
}

afterEach(() => resetChimeContextForTests());

describe('playNotificationChime', () => {
  it('schedules a two-note ascending chime for waiting and a single warm tone for finished', () => {
    const waiting = fakeAudioContext();
    expect(playNotificationChime('waiting', () => waiting.ctx)).toBe(true);
    expect(waiting.oscillators.map(o => o.freq[0])).toEqual([659.25, 880]);

    const finished = fakeAudioContext();
    expect(playNotificationChime('finished', () => finished.ctx)).toBe(true);
    expect(finished.oscillators.map(o => o.freq[0])).toEqual([523.25]);
  });

  it('resumes a suspended AudioContext before scheduling tones', () => {
    const suspended = fakeAudioContext('suspended');
    expect(playNotificationChime('waiting', () => suspended.ctx)).toBe(true);
    expect(suspended.resume).toHaveBeenCalledOnce();
  });

  it('returns false gracefully when Web Audio is unavailable or throws', () => {
    expect(playNotificationChime('waiting', () => null)).toBe(false);
    expect(playNotificationChime('finished', () => { throw new Error('blocked'); })).toBe(false);
  });
});
