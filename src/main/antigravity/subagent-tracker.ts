import type { ChildAgentList, ChildAgentTranscript } from '../../shared/child-agents';
import { EMPTY_CHILD_AGENT_LIST } from '../../shared/child-agents';
import type { CliToolId } from '../../shared/types';
import {
  ChangeBroadcaster,
  CoalescedRunner,
  Debounce,
  SingleTimer,
} from '../transcripts/child-tracker-support';
import { listAntigravitySubagents, readAntigravityChildTranscript } from './subagents';

const FAST_POLL_MS = 2_500;
const DISCOVERY_POLL_MS = 10_000;
const DEBOUNCE_MS = 750;

export interface AntigravityTrackedSession {
  cliTool: CliToolId;
  nativeSessionId: string | null;
  local: boolean;
  alive: boolean;
}

export interface AntigravitySubagentTrackerDeps {
  resolve(sessionId: string): AntigravityTrackedSession | null;
  isEnabled(): boolean;
  home?: () => string;
}

interface Entry {
  list: ChildAgentList;
  expanded: boolean;
  poll: SingleTimer;
  debounce: Debounce;
  runner: CoalescedRunner;
}

/**
 * Tracks child conversations spawned by local Antigravity CLI sessions.
 * Reuses the shared child-tracker primitives (single-flight refresh, debounce,
 * change-only broadcast) so polling stays cheap and stops once a session exits.
 */
export class AntigravitySubagentTracker {
  private deps: AntigravitySubagentTrackerDeps | null = null;
  private readonly entries = new Map<string, Entry>();
  private readonly broadcaster = new ChangeBroadcaster<ChildAgentList>(EMPTY_CHILD_AGENT_LIST);

  configure(deps: AntigravitySubagentTrackerDeps): void {
    this.deps = deps;
  }

  onUpdate(listener: (sessionId: string, list: ChildAgentList) => void): () => void {
    return this.broadcaster.subscribe(listener);
  }

  async list(sessionId: string): Promise<ChildAgentList> {
    if (!this.deps?.resolve(sessionId)) return EMPTY_CHILD_AGENT_LIST;
    const entry = this.entryFor(sessionId);
    await entry.runner.request();
    return entry.list;
  }

  has(sessionId: string, agentId: string): boolean {
    return this.entries.get(sessionId)?.list.agents.some(agent => agent.id === agentId) ?? false;
  }

  notify(sessionId: string): void {
    const ref = this.deps?.resolve(sessionId);
    if (!ref || !this.isEligible(ref)) return;
    const entry = this.entryFor(sessionId);
    entry.debounce.trigger(() => { void entry.runner.request(); });
  }

  setExpanded(sessionId: string, expanded: boolean): void {
    if (!this.deps?.resolve(sessionId)) return;
    const entry = this.entryFor(sessionId);
    if (entry.expanded === expanded) return;
    entry.expanded = expanded;
    void entry.runner.request();
  }

  resetExpanded(): void {
    for (const entry of this.entries.values()) {
      if (!entry.expanded) continue;
      entry.expanded = false;
      void entry.runner.request();
    }
  }

  async getTranscript(sessionId: string, agentId: string): Promise<ChildAgentTranscript | null> {
    if (!this.deps?.resolve(sessionId)) return null;
    const entry = this.entryFor(sessionId);
    await entry.runner.request();
    const agent = entry.list.agents.find(item => item.id === agentId);
    if (!agent) return null;
    return readAntigravityChildTranscript(agent, this.deps.home?.());
  }

  untrack(sessionId: string): void {
    const entry = this.entries.get(sessionId);
    if (!entry) return;
    entry.poll.clear();
    entry.debounce.cancel();
    this.entries.delete(sessionId);
    this.broadcaster.forget(sessionId);
  }

  dispose(): void {
    for (const id of [...this.entries.keys()]) this.untrack(id);
    this.broadcaster.clear();
  }

  private isEligible(ref: AntigravityTrackedSession): boolean {
    return !!this.deps?.isEnabled() && ref.cliTool === 'antigravity' && ref.local && !!ref.nativeSessionId;
  }

  private entryFor(sessionId: string): Entry {
    let entry = this.entries.get(sessionId);
    if (!entry) {
      entry = {
        list: EMPTY_CHILD_AGENT_LIST,
        expanded: false,
        poll: new SingleTimer(),
        debounce: new Debounce(DEBOUNCE_MS),
        runner: new CoalescedRunner(
          () => this.refresh(sessionId),
          () => this.entries.get(sessionId) === entry,
        ),
      };
      this.entries.set(sessionId, entry);
    }
    return entry;
  }

  private async refresh(sessionId: string): Promise<void> {
    const deps = this.deps;
    const entry = this.entries.get(sessionId);
    if (!deps || !entry) return;
    entry.poll.clear();

    const ref = deps.resolve(sessionId);
    if (!ref) {
      this.untrack(sessionId);
      return;
    }

    if (!this.isEligible(ref)) {
      entry.list = EMPTY_CHILD_AGENT_LIST;
      this.broadcaster.publish(sessionId, EMPTY_CHILD_AGENT_LIST);
      return;
    }

    const list = listAntigravitySubagents(ref.nativeSessionId!, deps.home?.());
    entry.list = list;
    this.broadcaster.publish(sessionId, list);

    if (!ref.alive || this.entries.get(sessionId) !== entry) return;
    const anyRunning = list.agents.some(agent => agent.state === 'running');
    const delay = anyRunning || entry.expanded ? FAST_POLL_MS : DISCOVERY_POLL_MS;
    entry.poll.arm(delay, () => { void entry.runner.request(); });
  }
}

export const antigravitySubagentTracker = new AntigravitySubagentTracker();
