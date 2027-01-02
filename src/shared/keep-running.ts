/**
 * Claude Code can run a conversation in its own background service and show it
 * in a terminal on request (`claude --bg`, `claude attach`). A session that
 * keeps running uses that, so closing Tether only closes the view.
 */

/** Why a session that should keep running was started the normal way instead. */
export type KeepRunningIssue = 'environment' | 'root' | 'untrusted' | 'failed';

/** Claude's short name for a background session: the start of its conversation id. */
const BACKGROUND_ID_RE = /^[0-9a-f]{8}$/;

export function isBackgroundId(value: unknown): value is string {
  return typeof value === 'string' && BACKGROUND_ID_RE.test(value);
}

export const KEEP_RUNNING_ISSUE_TEXT: Record<KeepRunningIssue, string> = {
  environment: 'It has environment variables, which Claude Code does not keep apart between background sessions.',
  root: 'Claude Code skips permissions as root only for sessions in a terminal.',
  untrusted: 'Claude Code has not been allowed to work in this folder yet. Answer its question, then start the session again.',
  failed: 'Claude Code could not start it in the background. It may need an update.',
};
