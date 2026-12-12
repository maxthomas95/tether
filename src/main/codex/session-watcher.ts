import { createRecentCodexSessionLister, normalizeCwd } from './transcripts';
import { createLogger } from '../logger';
import { detectNewSession, makeReleaseClaim, type DetectHandle } from '../session/detect-new-session';

const log = createLogger('codex-watcher');

// Ids already claimed by a running Tether session, so two concurrent codex
// detections in the same cwd don't both latch onto the same new transcript.
const claimedIds = new Set<string>();

interface PendingDetection {
  cwd: string;
  startedAt: number;
}

/** Detections still waiting, so a new rollout goes to the pane that most plausibly started it. */
const pending = new Set<PendingDetection>();

/**
 * Codex records a session's start a moment after its process spawns, which is
 * just before a detection begins. A rollout that started earlier than this
 * before the detection belongs to some other Codex process.
 */
const START_SLACK_MS = 2_000;

export type CodexDetectHandle = DetectHandle;

export interface CodexDetectOptions {
  workingDir: string;
  /** Poll cadence in ms for the first minute. Default 500. */
  pollIntervalMs?: number;
  /** Poll cadence in ms after the first minute. Default 5_000. */
  idlePollIntervalMs?: number;
  /** Give up after this many ms. Default: keep waiting until cancelled or final-checked. */
  timeoutMs?: number;
  /** Codex home to read (tests). Defaults to `CODEX_HOME` or `~/.codex`. */
  codexHome?: string;
}

/**
 * The pending detection a rollout that started at `startedAtMs` belongs to:
 * the latest one in that folder to begin no later than the rollout did.
 */
function ownerOf(cwd: string, startedAtMs: number): PendingDetection | undefined {
  let owner: PendingDetection | undefined;
  for (const detection of pending) {
    if (detection.cwd !== cwd || detection.startedAt - START_SLACK_MS > startedAtMs) continue;
    if (!owner || detection.startedAt > owner.startedAt) owner = detection;
  }
  return owner;
}

/**
 * Watch the Codex sessions directory for a new jsonl transcript created in
 * `workingDir` after this call, so Tether latches onto the id the running CLI
 * is actually using — not just "the most recent transcript in the folder",
 * which can belong to a different session.
 *
 * Codex mints the id at launch but only writes the rollout once the first
 * prompt is sent, which can be minutes or hours later. So this waits until the
 * file appears or the handle is cancelled or final-checked (the CLI exited),
 * polling less often after the first minute. Rollouts from `codex exec` runs
 * and spawned agent threads in the same folder are ignored, as are sessions
 * that started before this one.
 */
export function detectNewCodexSession(opts: CodexDetectOptions): CodexDetectHandle {
  const { workingDir, pollIntervalMs, idlePollIntervalMs = 5_000, timeoutMs = Number.POSITIVE_INFINITY } = opts;
  const self: PendingDetection = { cwd: normalizeCwd(workingDir), startedAt: Date.now() };
  const listRecent = createRecentCodexSessionLister(workingDir, self.startedAt, opts.codexHome);
  const preexisting = listRecent().map(t => t.id);
  pending.add(self);
  const handle = detectNewSession({
    list: () => listRecent().filter(row => {
      const startedAt = Date.parse(row.mtime);
      return Number.isNaN(startedAt) || ownerOf(self.cwd, startedAt) === self;
    }),
    claimedIds,
    preexistingIds: preexisting,
    pollIntervalMs,
    idlePollIntervalMs,
    timeoutMs,
    logger: log,
    logLabel: 'codex',
    logContext: { workingDir },
  });
  void handle.promise.finally(() => pending.delete(self));
  return handle;
}

/**
 * Claim an id the session learned another way (a Codex hook), so no watcher
 * hands the same conversation to a second pane. False if it is already taken.
 */
export function claimCodexSessionId(id: string): boolean {
  if (claimedIds.has(id)) return false;
  claimedIds.add(id);
  return true;
}

/**
 * Release a claimed codex session id so it becomes available to future
 * detections again (e.g. after the owning session is removed).
 */
export const releaseCodexSessionClaim = makeReleaseClaim(claimedIds);
