import { createLogger } from '../logger';
import { OUTPUT_MARKER, remoteShells } from '../remote-files/remote-shell';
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
  String.raw`if [ -f "$root/usage.json" ]; then cat "$root/usage.json"; printf "\n%s\n" "__TETHER_GROK_EFFORT__";`,
  '[ -f "$root/grok-session-effort" ] && cat "$root/grok-session-effort"; fi',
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
  stopped: boolean;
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

class GrokRemoteUsageService {
  private readonly entries = new Map<string, Entry>();

  start(options: GrokRemoteUsageSession): void {
    this.stop(options.sessionId);
    if (!SESSION_ID_RE.test(options.nativeSessionId)) {
      options.onStatus('unavailable');
      return;
    }
    const entry: Entry = { options, stopped: false };
    this.entries.set(options.sessionId, entry);
    options.onStatus('pending');
    void this.poll(entry);
  }

  stop(sessionId: string): void {
    const entry = this.entries.get(sessionId);
    if (!entry) return;
    entry.stopped = true;
    clearTimeout(entry.timer);
    this.entries.delete(sessionId);
  }

  dispose(): void {
    for (const sessionId of this.entries.keys()) this.stop(sessionId);
  }

  private async poll(entry: Entry): Promise<void> {
    if (entry.stopped) return;
    const { options } = entry;
    const key = grokRemoteUsageKey(options.environmentId, options.workspace, options.nativeSessionId);
    const remote: RemoteUsageSource = {
      scope: JSON.stringify([options.environmentId, options.workspace, options.grokHome ?? '']),
      nativeSessionId: options.nativeSessionId,
      path: `agent-host/sessions/${options.nativeSessionId}/usage.json`,
      identity: options.nativeSessionId,
    };
    try {
      const raw = await remoteShells.use(options.environmentId, options.workspace, shell =>
        shell.run(GROK_USAGE_SCRIPT, [options.nativeSessionId, options.grokHome ?? '']));
      if (entry.stopped) return;
      const payload = splitGrokRemotePayload(raw);
      const usage = payload ? parseGrokUsageJson(payload.usage, options.nativeSessionId, options.workingDir, payload.effort) : null;
      usageService.applyRemoteGrok(key, options.workingDir, options.environmentId, remote, usage);
      options.onStatus(usage ? 'collecting' : 'pending');
    } catch (err) {
      if (entry.stopped) return;
      log.warn('Remote Grok usage read failed', { sessionId: options.sessionId, error: err instanceof Error ? err.message : String(err) });
      usageService.applyRemoteGrok(key, options.workingDir, options.environmentId, remote, null);
      options.onStatus('unavailable');
    }
    if (!entry.stopped) entry.timer = setTimeout(() => void this.poll(entry), POLL_MS);
  }
}

export const grokRemoteUsageService = new GrokRemoteUsageService();
