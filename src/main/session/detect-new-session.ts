import type { TranscriptInfo } from '../../shared/types';
import type { createLogger } from '../logger';

type Logger = ReturnType<typeof createLogger>;

export interface DetectNewSessionOptions {
  /** Returns transcripts visible in the relevant cwd at this moment. */
  list(): TranscriptInfo[] | Promise<TranscriptInfo[]>;
  /** Module-level claim set so concurrent detections in the same cwd don't collide. */
  claimedIds: Set<string>;
  /**
   * If true, snapshot the existing ids on the first tick rather than at call
   * time. Use this when listing is async/expensive and the snapshot cost
   * itself would slow the spawn path.
   */
  snapshotOnFirstTick?: boolean;
  /** Initial snapshot when `snapshotOnFirstTick` is false (default). Required in that mode. */
  preexistingIds?: Iterable<string>;
  pollIntervalMs?: number;
  /** Once `idleAfterMs` has passed without a match, poll this often instead. Default: `pollIntervalMs`. */
  idlePollIntervalMs?: number;
  /** Default 60_000. Only used with `idlePollIntervalMs`. */
  idleAfterMs?: number;
  /** Give up after this long without a match. Default 60_000; `Infinity` waits for `cancel` or `finalCheck`. */
  timeoutMs?: number;
  logger: Logger;
  logLabel: string;
  logContext?: Record<string, unknown>;
}

export interface DetectHandle {
  promise: Promise<string | null>;
  cancel(): void;
  /** The CLI exited: look once more now, then give up if nothing new appeared. */
  finalCheck(): void;
}

/**
 * Generic "watch for a new session id" poller used by all CLI watchers.
 * Each tick lists current transcripts, filters out the ones that existed
 * before we started + ones already claimed, and resolves with the earliest
 * candidate by mtime (= the first new session that appeared after spawn —
 * which is the one this transport just started).
 */
export function detectNewSession(opts: DetectNewSessionOptions): DetectHandle {
  const {
    list,
    claimedIds,
    pollIntervalMs = 500,
    idlePollIntervalMs = pollIntervalMs,
    idleAfterMs = 60_000,
    timeoutMs = 60_000,
    logger,
    logLabel,
    logContext,
    snapshotOnFirstTick = false,
    preexistingIds,
  } = opts;

  let settled = false;
  let timer: NodeJS.Timeout | null = null;
  let finish: (id: string | null) => void = () => {};
  let runPoll: () => void = () => {};
  let reading = false;
  let finalRequested = false;

  let preexisting: Set<string> | null = snapshotOnFirstTick
    ? null
    : new Set(preexistingIds ?? []);

  const promise = new Promise<string | null>((resolve) => {
    finish = (id) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(id);
    };
    const start = Date.now();
    const poll = async () => {
      if (settled) return;
      const isFinal = finalRequested;
      let items: TranscriptInfo[];
      reading = true;
      try {
        items = await list();
      } finally {
        reading = false;
      }
      // A stop can happen while an asynchronous directory read is in flight.
      if (settled) return;
      if (preexisting === null) {
        preexisting = new Set(items.map(t => t.id));
      } else {
        const candidates = items.filter(t => !preexisting!.has(t.id) && !claimedIds.has(t.id));
        if (candidates.length > 0) {
          // Earliest-by-mtime = the first session that appeared after we
          // started, which is the one this transport spawned.
          candidates.sort((a, b) => a.mtime.localeCompare(b.mtime));
          const found = candidates[0].id;
          claimedIds.add(found);
          logger.info(`Captured ${logLabel} session id`, { ...logContext, id: found });
          finish(found);
          return;
        }
      }

      if (isFinal) {
        logger.info(`No ${logLabel} session id appeared before the CLI exited`, logContext);
        finish(null);
        return;
      }
      if (finalRequested) {
        // The exit came while this read was in flight: take one fresh look.
        runPoll();
        return;
      }
      const elapsed = Date.now() - start;
      if (elapsed > timeoutMs) {
        logger.warn(`${logLabel} session id detection timed out`, logContext);
        finish(null);
        return;
      }
      timer = setTimeout(runPoll, elapsed >= idleAfterMs ? idlePollIntervalMs : pollIntervalMs);
    };
    runPoll = () => {
      void poll().catch(() => {
        if (settled) return;
        // Transcript reads are passive metadata. A failure must not affect
        // the CLI process or leave the detection handle pending forever.
        logger.warn(`${logLabel} session id detection failed`, logContext);
        finish(null);
      });
    };
    runPoll();
  });

  return {
    promise,
    cancel: () => finish(null),
    finalCheck: () => {
      if (settled || finalRequested) return;
      finalRequested = true;
      // A read in flight started before the exit; it takes the fresh look itself.
      if (reading) return;
      if (timer) clearTimeout(timer);
      timer = null;
      runPoll();
    },
  };
}

export function makeReleaseClaim(claimedIds: Set<string>) {
  return (id: string | null | undefined): void => {
    if (id) claimedIds.delete(id);
  };
}
