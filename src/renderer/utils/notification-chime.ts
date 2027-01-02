/**
 * Gentle, synthesized Web Audio chimes for attention transitions.
 * Zero bundled audio files and safe to call in headless/test environments.
 */
export type ChimeKind = 'waiting' | 'finished';

interface ToneStep {
  frequency: number;
  offsetSec: number;
  durationSec: number;
  peakGain: number;
}

const CHIME_PATTERNS: Record<ChimeKind, readonly ToneStep[]> = {
  // Needs you: calm ascending two-note fifth/fourth feel (E5 -> A5).
  waiting: [
    { frequency: 659.25, offsetSec: 0, durationSec: 0.13, peakGain: 0.065 },
    { frequency: 880, offsetSec: 0.095, durationSec: 0.2, peakGain: 0.075 },
  ],
  // Finished: single soft warm settling note (C5).
  finished: [
    { frequency: 523.25, offsetSec: 0, durationSec: 0.22, peakGain: 0.055 },
  ],
};

let sharedContext: AudioContext | null = null;

function defaultCreateContext(): AudioContext | null {
  const ctor = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
    ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!ctor) return null;
  if (!sharedContext || sharedContext.state === 'closed') {
    sharedContext = new ctor();
  }
  return sharedContext;
}

/** Play a subtle chime. Returns true when audio nodes were scheduled. */
export function playNotificationChime(
  kind: ChimeKind,
  createContext: () => AudioContext | null = defaultCreateContext,
): boolean {
  try {
    const ctx = createContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => {});
    }

    const base = ctx.currentTime;
    for (const step of CHIME_PATTERNS[kind]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(step.frequency, base + step.offsetSec);

      const start = base + step.offsetSec;
      const attackEnd = start + 0.015;
      const end = start + step.durationSec;

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(step.peakGain, attackEnd);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(end + 0.01);
    }
    return true;
  } catch {
    return false;
  }
}

export function resetChimeContextForTests(): void {
  sharedContext = null;
}
