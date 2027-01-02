import { useEffect, useState, useSyncExternalStore } from 'react';

/** The current time, re-read once a second while `active`, so "running 2m" counts up. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

const SHARED_TICK_MS = 10_000;
const listeners = new Set<() => void>();
let sharedNow = Date.now();
let sharedTimer: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  sharedNow = Date.now();
  sharedTimer ??= setInterval(() => {
    sharedNow = Date.now();
    for (const notify of listeners) notify();
  }, SHARED_TICK_MS);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    clearInterval(sharedTimer);
    sharedTimer = undefined;
  };
}

/** The current time to within ten seconds. Every caller shares one timer, so each session row can show an age. */
export function useSharedNow(): number {
  return useSyncExternalStore(subscribe, () => sharedNow);
}
