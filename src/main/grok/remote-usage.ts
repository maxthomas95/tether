import { createLogger } from '../logger';
import { OUTPUT_MARKER, remoteShells } from '../remote-files/remote-shell';
import { RemoteAuthError, isRemoteAuthFailed, onRemoteAuthCleared } from '../usage/remote-auth-state';
import { BACKOFF_MS } from '../usage/remote-probe-channels';
import type { RemoteUsageSource } from '../usage/remote-protocol';
import { usageService } from '../usage/usage-service';
import { parseGrokUsageJson } from './usage-reader';

const log = createLogger('grok-remote-usage');
const POLL_MS = 10_000;
const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Prints usage.json and the effort sidecar, or nothing when the conversation has not written them yet. */
export const GROK_USAGE_SCRIPT = [
  'home="$2"',
  '[ -n "$home" ] || home="${GROK_HOME:-$HOME/.grok}"',
  'root="$home/agent-host/sessions/$1"',
  String.raw`printf "%s\n" ${OUTPUT_MARKER}`,
  '[ -f "$root/usage.json" ] || exit 0',
  'cat "$root/usage.json"',
  String.raw`printf "\n%s\n" "__TETHER_GROK_EFFORT__"`,
  '[ ! -f "$root/grok-session-effort" ] || cat "$root/grok-session-effort"',
].join('; ');

export interface GrokRemoteUsageSession {
  sessionId: string;
  nativeSessionId: string;
  environmentId: string;
  workspace: string;
  workingDir: string;
  grokHome?: string;
  onStatus: (status: 'pending' | 'collecting' | 'unavailable') => void;
}

interface Entry {
  options: GrokRemoteUsageSession;
  timer?: ReturnType<typeof setTimeout>;
  running: boolean;
  /** The pane is done with this conversation: read it once more, then let go. */
  finishing: boolean;
  closed: boolean;
  /** The host refused the credentials; nothing retries until they change (remote-auth-state). */
  authFailed: boolean;
  /** Failed reads in a row; picks the backoff step. */
  failures: number;
}

export function grokRemoteUsageKey(environmentId: string, workspace: string, nativeSessionId: string): string {
  return `remote:${JSON.stringify([environmentId, workspace, 'grok', nativeSessionId])}`;
}

function effortFrom(text: string): string | null {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const effort = lines.length >= 2 ? lines[1] : lines[0];
  return effort && !effort.includes(' ') ? effort : null;
}

export function splitGrokRemotePayload(raw: string): { usage: string; effort: string | null } | null {
  const marker = '\n__TETHER_GROK_EFFORT__\n';
  const at = raw.indexOf(marker);
  if (at === -1) {
    const usage = raw.trim();
    return usage ? { usage, effort: null } : null;
  }
  const usage = raw.slice(0, at).trim();
  return usage ? { usage, effort: effortFrom(raw.slice(at + marker.length)) } : null;
}

export class GrokRemoteUsageService {
  private readonly entries = new Set<Entry>();
  private readonly stopListening: () => void;

  constructor() {
    // Credentials that were refused have changed (or a session got in): read again.
    this.stopListening = onRemoteAuthCleared(environmentId => {
      for (const entry of this.entries) {
        if (!entry.authFailed || entry.options.environmentId !== environmentId) continue;
        entry.authFailed = false;
        entry.failures = 0;
        void this.poll(entry);
      }
    });
  }

  start(options: GrokRemoteUsageSession): void {
    this.stop(options.sessionId);
    if (!SESSION_ID_RE.test(options.nativeSessionId)) {
      options.onStatus('unavailable');
      return;
    }
    const entry: Entry = { options, running: false, finishing: false, closed: false, authFailed: false, failures: 0 };
    this.entries.add(entry);
    options.onStatus('pending');
    void this.poll(entry);
  }

  /** Grok writes usage as a turn ends, so the last turn needs one more read. */
  stop(sessionId: string): void {
    for (const entry of this.entries) {
      if (entry.options.sessionId !== sessionId || entry.finishing) continue;
      entry.finishing = true;
      clearTimeout(entry.timer);
      if (entry.running) continue;
      // A host that is failing or refused the sign-in is not worth another try.
      if (entry.authFailed || entry.failures > 0) this.close(entry);
      else void this.poll(entry);
    }
  }

  dispose(): void {
    this.stopListening();
    for (const entry of this.entries) this.close(entry);
  }

  private close(entry: Entry): void {
    entry.closed = true;
    clearTimeout(entry.timer);
    this.entries.delete(entry);
  }

  private async poll(entry: Entry): Promise<void> {
    if (entry.closed || entry.running) return;
    const finalRead = entry.finishing;
    entry.running = true;
    await this.read(entry);
    entry.running = false;
    if (entry.closed) return;
    if (entry.finishing) {
      // Stopped during this read: what it saw may predate the last turn.
      if (finalRead || entry.failures > 0) this.close(entry);
      else void this.poll(entry);
      return;
    }
    if (entry.authFailed) return;
    const delay = entry.failures > 0 ? BACKOFF_MS[Math.min(entry.failures, BACKOFF_MS.length) - 1] : POLL_MS;
    entry.timer = setTimeout(() => void this.poll(entry), delay);
  }

  private async read(entry: Entry): Promise<void> {
    const { options } = entry;
    const key = grokRemoteUsageKey(options.environmentId, options.workspace, options.nativeSessionId);
    const remote: RemoteUsageSource = {
      scope: JSON.stringify([options.environmentId, options.workspace, options.grokHome ?? '']),
      nativeSessionId: options.nativeSessionId,
      path: `agent-host/sessions/${options.nativeSessionId}/usage.json`,
      identity: options.nativeSessionId,
    };
    try {
      if (isRemoteAuthFailed(options.environmentId)) throw new RemoteAuthError();
      const raw = await remoteShells.use(options.environmentId, options.workspace, shell =>
        shell.run(GROK_USAGE_SCRIPT, [options.nativeSessionId, options.grokHome ?? '']));
      if (entry.closed) return;
      const payload = splitGrokRemotePayload(raw);
      const usage = payload ? parseGrokUsageJson(payload.usage, options.nativeSessionId, options.workingDir, payload.effort) : null;
      entry.failures = 0;
      usageService.applyRemoteGrok(key, options.workingDir, options.environmentId, remote, usage);
      options.onStatus(usage ? 'collecting' : 'pending');
    } catch (err) {
      if (entry.closed) return;
      entry.failures++;
      // A refused password is never retried on a timer: each try is another
      // failed logon toward locking the account out.
      entry.authFailed = isRemoteAuthFailed(options.environmentId);
      if (!entry.authFailed) {
        log.warn('Remote Grok usage read failed', { sessionId: options.sessionId, error: err instanceof Error ? err.message : String(err) });
      }
      usageService.applyRemoteGrok(key, options.workingDir, options.environmentId, remote, null);
      options.onStatus('unavailable');
    }
  }
}

export const grokRemoteUsageService = new GrokRemoteUsageService();
