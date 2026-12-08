import type { ChildAgentInfo, ChildAgentList, ChildAgentTranscript } from '../../shared/child-agents';
import { EMPTY_CHILD_AGENT_LIST } from '../../shared/child-agents';
import type { CliToolId } from '../../shared/types';
import type { RemoteProbeTarget } from '../usage/remote-protocol';
import {
  ChangeBroadcaster,
  CoalescedRunner,
  Debounce,
  ReaderPool,
  SingleTimer,
} from '../transcripts/child-tracker-support';
import {
  CodexRolloutReader,
  CodexTranscriptReader,
  buildCodexExecTranscript,
  findRolloutByThreadId,
  isValidThreadId,
  toCodexExecChildInfo,
  type CodexExecHookInfo,
} from './exec-rollouts';
import type { RemoteCodexExecSource } from './remote-exec';

const FAST_POLL_MS = 2_500;
/** A run that is running with no file to follow: a slow tick lets a lost Stop age out. */
const SLOW_POLL_MS = 10_000;
const DEBOUNCE_MS = 750;
const LOOKUP_RETRY_MS = 5_000;
/** A remote session has no hooks to announce a run, so its runs are looked for on this tick. */
const DISCOVERY_POLL_MS = 5_000;
const BACKLOG_POLL_MS = 250;

let viewClaims = 0;
/**
 * A run that has not written a rollout this long after its first hook is
 * treated as ephemeral. It also bounds how long a hook-announced run with no
 * file keeps the fast poll going: a lost Stop must not hold it for the session.
 */
const ROLLOUT_GIVE_UP_MS = 60_000;
const MAX_TRANSCRIPT_READERS = 8;
const MAX_CHILDREN = 50;

const RUNNING_TYPES: ReadonlySet<string> = new Set([
  'session_start', 'turn_start', 'tool_complete', 'permission_prompt', 'compact_start', 'compact_complete',
]);
const DONE_TYPES: ReadonlySet<string> = new Set(['turn_complete', 'turn_interrupted', 'session_end']);

const EMPTY_TRANSCRIPT = { prompt: null, entries: [], result: null, truncated: false };

export const NO_ROLLOUT_NOTE = 'No rollout file was found for this run (for example codex exec --ephemeral), '
  + 'so only what the hooks reported is shown.';

/** What the tracker needs to know about a session; supplied by the session layer. */
export interface ExecTrackedSession {
  cliTool: CliToolId;
  /** Local runs are announced by Codex hooks and read from this machine's rollouts. */
  local: boolean;
  /** Where a remote session's runs are read (SSH and Coder); its runs are found through the resident reader. */
  remote?: RemoteProbeTarget;
  alive: boolean;
}

export interface CodexExecTrackerDeps {
  resolve(sessionId: string): ExecTrackedSession | null;
  isEnabled(): boolean;
  codexHome(): string;
  /** Opens the reader for a remote session; without it remote sessions show no runs. */
  openRemote?(target: RemoteProbeTarget, marker: string): RemoteCodexExecSource;
  now?(): number;
}

export interface CodexExecHookEvent {
  type: string;
  payload?: Record<string, unknown>;
}

interface Child {
  threadId: string;
  firstSeenMs: number;
  hook: CodexExecHookInfo | null;
  reader: CodexRolloutReader | null;
  rolloutSearchedAt: number;
  rolloutGaveUp: boolean;
}

interface Entry {
  children: Map<string, Child>;
  remote: RemoteCodexExecSource | null;
  /** Remote runs whose viewer is open, by the claim of the latest open; a load that outlived its open stops before reading. */
  viewing: Map<string, number>;
  list: ChildAgentList;
  expanded: boolean;
  poll: SingleTimer;
  debounce: Debounce;
  refresh: CoalescedRunner;
}

function boundedString(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value ? value.slice(0, max) : undefined;
}

/**
 * Lists the `codex exec` runs a local Claude session started through its Bash
 * tool. Codex's lifecycle hooks are installed globally and a child inherits
 * the Claude pane's Tether env, so a run reports as that session with
 * `source: 'codex'`; those events identify the run (keyed by Codex thread id)
 * and give running/done. The rollout file under the Codex home, found by that
 * exact thread id, supplies the prompt, model, effort, tokens and the viewer's
 * digest. There is no inference from transcripts: a run whose hooks Codex did
 * not run (not trusted via /hooks, or tracking off) is simply not listed.
 *
 * Nothing here reads the terminal or touches the parent session's status.
 */
export class CodexExecTracker {
  private deps: CodexExecTrackerDeps | null = null;
  private readonly entries = new Map<string, Entry>();
  private readonly updates = new ChangeBroadcaster<ChildAgentList>(EMPTY_CHILD_AGENT_LIST);
  /** One incremental viewer reader per open run; dropped when its viewer closes. */
  private readonly transcripts = new ReaderPool(MAX_TRANSCRIPT_READERS, () => new CodexTranscriptReader());

  configure(deps: CodexExecTrackerDeps): void {
    this.deps = deps;
  }

  onUpdate(listener: (sessionId: string, list: ChildAgentList) => void): () => void {
    return this.updates.subscribe(listener);
  }

  /** Refresh now and return the result. */
  async list(sessionId: string): Promise<ChildAgentList> {
    const ref = this.deps?.resolve(sessionId);
    if (!ref || !this.isEligible(ref)) return EMPTY_CHILD_AGENT_LIST;
    const entry = this.entryFor(sessionId);
    await entry.refresh.request();
    return entry.list;
  }

  has(sessionId: string, threadId: string): boolean {
    const entry = this.entries.get(sessionId);
    if (!entry) return false;
    return entry.remote ? entry.list.agents.some(a => a.id === threadId) : entry.children.has(threadId);
  }

  /**
   * A Codex lifecycle hook arrived tagged with this Claude session. Subagent
   * events, and any event a Codex subagent sends inside a run, are not
   * children of the Claude session and are ignored.
   */
  ingest(sessionId: string, event: CodexExecHookEvent): void {
    const deps = this.deps;
    const ref = deps?.resolve(sessionId);
    if (!deps || !ref || !this.isEligible(ref)) return;
    const payload = event.payload ?? {};
    const threadId = boundedString(payload.toolSessionId, 256);
    if (!isValidThreadId(threadId)) return;
    // codex-rs/hooks/src/schema.rs: `agent_id` is set only on events fired inside a Codex subagent
    // (and required on SubagentStart/Stop); SessionStart, SessionEnd, Stop and Interrupt never carry it.
    if (event.type === 'subagent_start' || event.type === 'subagent_stop') return;
    if (boundedString(payload.agentId, 256)) return;
    const state = RUNNING_TYPES.has(event.type) ? 'running' : DONE_TYPES.has(event.type) ? 'done' : null;
    if (!state) return;

    const now = (deps.now ?? Date.now)();
    const parsedAt = typeof payload.at === 'string' ? Date.parse(payload.at) : Number.NaN;
    const at = Number.isNaN(parsedAt) ? now : parsedAt;
    const entry = this.entryFor(sessionId);
    const child = entry.children.get(threadId) ?? this.addChild(entry, threadId, now);
    // Each hook is its own process, so two can arrive out of order.
    if (child.hook && at < child.hook.lastAtMs) return;
    const model = boundedString(payload.model, 128) ?? child.hook?.model;
    child.hook = {
      state,
      firstAtMs: child.hook ? Math.min(child.hook.firstAtMs, at) : at,
      lastAtMs: at,
      ...(model ? { model } : {}),
    };
    this.notify(sessionId);
  }

  /** The renderer went away or reloaded, so nothing it had open is open any more. */
  resetExpanded(): void {
    this.transcripts.clear();
    for (const entry of this.entries.values()) {
      entry.remote?.releaseAllTranscripts();
      entry.viewing.clear();
      if (!entry.expanded) continue;
      entry.expanded = false;
      void entry.refresh.request();
    }
  }

  releaseTranscript(sessionId: string, threadId: string): void {
    this.transcripts.release(`${sessionId}:${threadId}`);
    const entry = this.entries.get(sessionId);
    entry?.viewing.delete(threadId);
    entry?.remote?.releaseTranscript(threadId);
  }

  /** A state event touched this session; refresh soon. */
  notify(sessionId: string): void {
    const ref = this.deps?.resolve(sessionId);
    if (!ref || !this.isEligible(ref)) return;
    const { debounce, refresh } = this.entryFor(sessionId);
    debounce.trigger(() => { void refresh.request(); });
  }

  /** The sidebar list for this session was opened or closed. */
  setExpanded(sessionId: string, expanded: boolean): void {
    const entry = this.deps?.resolve(sessionId) ? this.entryFor(sessionId) : null;
    if (!entry || entry.expanded === expanded) return;
    entry.expanded = expanded;
    void entry.refresh.request();
  }

  untrack(sessionId: string): void {
    this.transcripts.releasePrefix(`${sessionId}:`);
    const entry = this.entries.get(sessionId);
    if (!entry) return;
    this.closeRemote(entry);
    entry.poll.clear();
    entry.debounce.cancel();
    this.updates.forget(sessionId);
    this.entries.delete(sessionId);
  }

  async getTranscript(sessionId: string, threadId: string): Promise<ChildAgentTranscript | null> {
    const deps = this.deps;
    if (!deps || !isValidThreadId(threadId)) return null;
    const ref = deps.resolve(sessionId);
    if (!ref || !this.isEligible(ref)) return null;
    const entry = this.entryFor(sessionId);
    if (!ref.local) return this.getRemoteTranscript(entry, threadId);
    // Claimed before awaiting so a release that arrives meanwhile is not undone.
    const reader = this.transcripts.claim(`${sessionId}:${threadId}`);
    await entry.refresh.request();
    const child = entry.children.get(threadId);
    const agent = entry.list.agents.find(a => a.id === threadId);
    if (!child || !agent) return null;
    if (!child.reader) {
      // The viewer is a reason to look again even after giving up.
      child.rolloutGaveUp = false;
      child.rolloutSearchedAt = 0;
      await this.locateRollout(child, deps);
    }
    if (!child.reader) return buildCodexExecTranscript(agent, EMPTY_TRANSCRIPT, NO_ROLLOUT_NOTE);
    reader.attach(child.reader.file);
    const parsed = await reader.refresh();
    return parsed ? buildCodexExecTranscript(agent, parsed) : buildCodexExecTranscript(agent, EMPTY_TRANSCRIPT, NO_ROLLOUT_NOTE);
  }

  private async getRemoteTranscript(entry: Entry, threadId: string): Promise<ChildAgentTranscript | null> {
    // Claimed before awaiting: a release, or a reopen, that arrives meanwhile wins.
    const claim = ++viewClaims;
    entry.viewing.set(threadId, claim);
    await entry.refresh.request();
    const agent = entry.list.agents.find(a => a.id === threadId);
    if (!agent || !entry.remote || entry.viewing.get(threadId) !== claim) return null;
    const parsed = await entry.remote.transcript(threadId, { toEnd: agent.state === 'done' });
    return parsed ? buildCodexExecTranscript(agent, parsed) : buildCodexExecTranscript(agent, EMPTY_TRANSCRIPT, NO_ROLLOUT_NOTE);
  }

  /** Hidden rows keep the runs already found: a finished run cannot be found again once its writer is gone. */
  private suspendRemote(entry: Entry): void {
    entry.viewing.clear();
    try { entry.remote?.suspend(); } catch { /* releasing a reader must not break tracking */ }
  }

  private closeRemote(entry: Entry): void {
    try { entry.remote?.close(); } catch { /* releasing a reader must not break tracking */ }
    entry.remote = null;
  }

  dispose(): void {
    this.transcripts.clear();
    for (const id of [...this.entries.keys()]) this.untrack(id);
    this.updates.clear();
  }

  private isEligible(ref: ExecTrackedSession): boolean {
    return !!this.deps?.isEnabled() && ref.cliTool === 'claude' && (ref.local || (!!ref.remote && !!this.deps.openRemote));
  }

  private entryFor(sessionId: string): Entry {
    let entry = this.entries.get(sessionId);
    if (!entry) {
      const created: Entry = {
        children: new Map(),
        remote: null,
        viewing: new Map(),
        list: EMPTY_CHILD_AGENT_LIST,
        expanded: false,
        poll: new SingleTimer(),
        debounce: new Debounce(DEBOUNCE_MS),
        refresh: new CoalescedRunner(() => this.doRefresh(sessionId, created), () => this.entries.get(sessionId) === created),
      };
      this.entries.set(sessionId, created);
      entry = created;
    }
    return entry;
  }

  private addChild(entry: Entry, threadId: string, now: number): Child {
    const child: Child = {
      threadId, firstSeenMs: now, hook: null, reader: null, rolloutSearchedAt: 0, rolloutGaveUp: false,
    };
    entry.children.set(threadId, child);
    if (entry.children.size > MAX_CHILDREN) this.evictOldest(entry);
    return child;
  }

  /** Drop the oldest child that is not the one just added. */
  private evictOldest(entry: Entry): void {
    let oldest: Child | null = null;
    let oldestAt = Number.POSITIVE_INFINITY;
    const newest = [...entry.children.values()].at(-1);
    for (const child of entry.children.values()) {
      if (child === newest) continue;
      const at = child.hook?.lastAtMs ?? child.firstSeenMs;
      if (at < oldestAt) { oldest = child; oldestAt = at; }
    }
    if (!oldest) return;
    entry.children.delete(oldest.threadId);
  }

  private async doRefresh(sessionId: string, entry: Entry): Promise<void> {
    const deps = this.deps;
    if (!deps) return;
    entry.poll.clear();
    const ref = deps.resolve(sessionId);
    if (!ref) { this.untrack(sessionId); return; }

    try {
      if (!this.isEligible(ref)) {
        this.suspendRemote(entry);
        this.publish(sessionId, entry, EMPTY_CHILD_AGENT_LIST);
        return;
      }
      if (!ref.local && ref.remote) {
        await this.refreshRemote(sessionId, entry, ref, ref.remote, deps);
      } else {
        const now = (deps.now ?? Date.now)();
        for (const child of entry.children.values()) await this.readChild(child, deps);
        this.publish(sessionId, entry, this.buildList(entry, ref, now));
      }
    } catch {
      // The files are Codex's and can change under us; the next tick retries.
      // A pane that has ended gets no next tick, so its rows stop running now.
      if (!ref.local && !ref.alive && entry.list.agents.some(a => a.state === 'running')) {
        this.publish(sessionId, entry, { ...entry.list, agents: entry.list.agents.map(a => ({ ...a, state: 'done' as const })) });
      }
    }
    // Turned off while a read was out, whether it worked or not: nothing will poll again to let go.
    if (entry.remote && !this.isEligible(deps.resolve(sessionId) ?? ref)) {
      this.suspendRemote(entry);
      this.publish(sessionId, entry, EMPTY_CHILD_AGENT_LIST);
      return;
    }
    this.schedule(sessionId, entry, ref);
  }

  private async refreshRemote(
    sessionId: string,
    entry: Entry,
    ref: ExecTrackedSession,
    target: RemoteProbeTarget,
    deps: CodexExecTrackerDeps,
  ): Promise<void> {
    entry.remote ??= deps.openRemote?.(target, sessionId) ?? null;
    if (!entry.remote) return;
    entry.remote.setAlive(ref.alive);
    const runs = await entry.remote.refresh();
    const now = (deps.now ?? Date.now)();
    const infos = runs.map(run => toCodexExecChildInfo({
      threadId: run.threadId, scan: run.scan, rolloutMtimeMs: run.mtimeMs, hook: null, live: run.live, nowMs: now, alive: ref.alive,
    }));
    infos.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt) || a.id.localeCompare(b.id));
    this.publish(sessionId, entry, { agents: infos, total: infos.length });
  }

  private async locateRollout(child: Child, deps: CodexExecTrackerDeps): Promise<void> {
    const now = (deps.now ?? Date.now)();
    if (child.reader || child.rolloutGaveUp || now - child.rolloutSearchedAt < LOOKUP_RETRY_MS) return;
    child.rolloutSearchedAt = now;
    const file = await findRolloutByThreadId(child.threadId, deps.codexHome(), child.hook?.firstAtMs ?? child.firstSeenMs, now);
    if (file) child.reader = new CodexRolloutReader(file);
    else if (now - child.firstSeenMs > ROLLOUT_GIVE_UP_MS) child.rolloutGaveUp = true;
  }

  private async readChild(child: Child, deps: CodexExecTrackerDeps): Promise<void> {
    if (!child.reader) await this.locateRollout(child, deps);
    if (child.reader && !(await child.reader.refresh())) child.reader = null;
  }

  private buildList(entry: Entry, ref: ExecTrackedSession, now: number): ChildAgentList {
    const infos: ChildAgentInfo[] = [...entry.children.values()].map(child => toCodexExecChildInfo({
      threadId: child.threadId,
      scan: child.reader?.scan ?? null,
      rolloutMtimeMs: child.reader?.mtimeMs ?? null,
      hook: child.hook,
      nowMs: now,
      alive: ref.alive,
    }));
    infos.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt) || a.id.localeCompare(b.id));
    return { agents: infos, total: infos.length };
  }

  private schedule(sessionId: string, entry: Entry, ref: ExecTrackedSession): void {
    // An ended pane looks for no new runs, but finishes reading the ones it has.
    if (!ref.local && !ref.alive && entry.remote?.backlog && this.deps?.isEnabled() && this.entries.get(sessionId) === entry) {
      entry.poll.arm(BACKLOG_POLL_MS, () => { void entry.refresh.request(); });
      return;
    }
    if (!ref.alive || !this.deps?.isEnabled() || this.entries.get(sessionId) !== entry) return;
    if (!ref.local) {
      this.scheduleRemote(entry);
      return;
    }
    let fast = entry.expanded;
    let slow = false;
    for (const agent of entry.list.agents) {
      if (agent.state !== 'running') continue;
      const child = entry.children.get(agent.id);
      // A file to follow, or one still expected (give-up bounds this to a minute).
      // A hook-only run has nothing to poll; a slow tick lets a lost Stop age out.
      if (child && (child.reader || !child.rolloutGaveUp)) fast = true;
      else slow = true;
    }
    const delay = fast ? FAST_POLL_MS : slow ? SLOW_POLL_MS : null;
    if (delay === null) return;
    entry.poll.arm(delay, () => { void entry.refresh.request(); });
  }

  /** A remote session is polled for as long as it lives: nothing else would announce its next run. */
  private scheduleRemote(entry: Entry): void {
    if (!entry.remote) return;
    const busy = entry.expanded || entry.list.agents.some(a => a.state === 'running');
    let delay = busy ? FAST_POLL_MS : DISCOVERY_POLL_MS;
    if (entry.remote.backlog) delay = BACKLOG_POLL_MS;
    entry.poll.arm(delay, () => { void entry.refresh.request(); });
  }

  private publish(sessionId: string, entry: Entry, list: ChildAgentList): void {
    entry.list = list;
    this.updates.publish(sessionId, list);
  }
}

export const codexExecTracker = new CodexExecTracker();
