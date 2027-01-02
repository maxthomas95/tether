import { listAntigravityConversationIds, listAntigravityTranscripts } from './transcripts';
import { createLogger } from '../logger';
import { detectNewSession, makeReleaseClaim, type DetectHandle } from '../session/detect-new-session';

const log = createLogger('antigravity-watcher');

/** Ids already taken by a pane, so two watchers in one folder don't share a conversation. */
const claimedIds = new Set<string>();

/**
 * Learn a new conversation's id when no hook can report it. Antigravity saves
 * nothing until the first prompt, which can be hours away, so this waits until
 * the pane is removed or its CLI exits.
 */
export function detectNewAntigravitySession(opts: { workingDir: string; pollIntervalMs?: number; home?: string }): DetectHandle {
  const { workingDir, pollIntervalMs, home } = opts;
  return detectNewSession({
    list: () => listAntigravityTranscripts(workingDir, Number.MAX_SAFE_INTEGER, home),
    claimedIds,
    preexistingIds: listAntigravityConversationIds(home),
    pollIntervalMs,
    idlePollIntervalMs: 5_000,
    timeoutMs: Number.POSITIVE_INFINITY,
    logger: log,
    logLabel: 'antigravity',
    logContext: { workingDir },
  });
}

export const releaseAntigravitySessionClaim = makeReleaseClaim(claimedIds);
