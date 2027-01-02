import type { ChildAgentInfo, ChildAgentList, ChildAgentTranscript } from '../../shared/child-agents';
import { EMPTY_CHILD_AGENT_LIST } from '../../shared/child-agents';
import type {
  RemoteAntigravitySubagentReply,
  RemoteAntigravitySubagentRequest,
  RemoteProbeTarget,
} from '../usage/remote-protocol';
import { remoteProbeChannels } from '../usage/remote-probe-channels';
import { HeldChannel, capViewers } from '../transcripts/remote-viewer';
import { parseAntigravityChildTranscriptText } from './subagents';

const MAX_TRANSCRIPT_ROUNDS = 8;
const MAX_VIEWER_READERS = 8;
const MAX_VIEWER_TEXT = 4 * 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RemoteAntigravitySubagentCaller {
  call(request: RemoteAntigravitySubagentRequest): Promise<RemoteAntigravitySubagentReply>;
  release(): void;
}

export interface RemoteAntigravitySubagentSession {
  target: RemoteProbeTarget;
  sessionId: string;
}

export interface RemoteAntigravitySubagentSource {
  setAlive(alive: boolean): void;
  refresh(): Promise<ChildAgentList>;
  transcript(agent: ChildAgentInfo): Promise<ChildAgentTranscript | null>;
  releaseTranscript(agentId: string): void;
  close(): void;
}

interface ViewerBuffer {
  offset: number;
  text: string;
  truncated: boolean;
}

function shiftIso(iso: string, skewMs: number): string {
  if (skewMs === 0) return iso;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? iso : new Date(ms + skewMs).toISOString();
}

/**
 * Remote child-agent reader for SSH and Coder Antigravity sessions.
 * Shares the host's single resident probe via `remoteProbeChannels`.
 */
export class RemoteAntigravitySubagentReader implements RemoteAntigravitySubagentSource {
  private readonly held: HeldChannel<RemoteAntigravitySubagentCaller>;
  private readonly viewers = new Map<string, ViewerBuffer>();

  constructor(
    private readonly session: RemoteAntigravitySubagentSession,
    openChannel: () => RemoteAntigravitySubagentCaller,
    private readonly now: () => number = Date.now,
  ) {
    this.held = new HeldChannel(openChannel);
  }

  setAlive(alive: boolean): void {
    this.held.setAlive(alive);
  }

  private base(op: RemoteAntigravitySubagentRequest['op']): RemoteAntigravitySubagentRequest {
    const { target, sessionId } = this.session;
    return {
      op,
      cli: 'antigravity',
      sessionId,
      workingDir: target.workingDir,
      ...(target.home ? { home: target.home } : {}),
      ...(target.antigravityHome ? { antigravityHome: target.antigravityHome } : {}),
    };
  }

  async refresh(): Promise<ChildAgentList> {
    const reply = await this.held.use(channel => channel.call(this.base('antigravity-subagents')));
    if (this.held.isClosed) return EMPTY_CHILD_AGENT_LIST;
    if (reply.op !== 'antigravity-subagents') throw new Error('Unexpected remote Antigravity subagent reply');
    if (!reply.found || !reply.sqliteAvailable) return EMPTY_CHILD_AGENT_LIST;

    const skew = this.now() - reply.now;
    const agents: ChildAgentInfo[] = reply.agents.map(item => ({
      source: 'antigravity-subagent',
      id: item.id,
      agentType: item.agentType,
      description: item.description,
      model: item.model,
      background: false,
      depth: item.depth,
      parentId: item.parentId,
      state: item.state,
      startedAt: shiftIso(item.startedAt, skew),
      lastActivityAt: shiftIso(item.lastActivityAt, skew),
      tokens: item.tokens,
    }));
    return { agents, total: reply.total };
  }

  private applyViewerReply(
    viewer: ViewerBuffer,
    reply: { offset: number; text: string; reset?: boolean },
  ): void {
    if (reply.reset) {
      viewer.text = '';
      viewer.truncated = false;
    }
    viewer.offset = reply.offset;
    if (!reply.text) return;
    const combined = viewer.text + reply.text;
    if (combined.length > MAX_VIEWER_TEXT) {
      viewer.text = combined.slice(-MAX_VIEWER_TEXT);
      viewer.truncated = true;
    } else {
      viewer.text = combined;
    }
  }

  async transcript(agent: ChildAgentInfo): Promise<ChildAgentTranscript | null> {
    if (!UUID_RE.test(agent.id)) return null;
    let viewer = this.viewers.get(agent.id);
    if (!viewer) {
      viewer = { offset: 0, text: '', truncated: false };
      this.viewers.set(agent.id, viewer);
      capViewers(this.viewers, MAX_VIEWER_READERS);
    }

    for (let round = 0; round < MAX_TRANSCRIPT_ROUNDS && !this.held.isClosed; round++) {
      const reply = await this.held.use(channel => channel.call({
        ...this.base('antigravity-subagent-transcript'),
        agentId: agent.id,
        offset: viewer.offset,
      }));
      if (this.held.isClosed || this.viewers.get(agent.id) !== viewer) break;
      if (reply.op !== 'antigravity-subagent-transcript') throw new Error('Unexpected remote Antigravity transcript reply');
      if (!reply.found) {
        this.viewers.delete(agent.id);
        return null;
      }
      this.applyViewerReply(viewer, reply);
      if (!reply.more) break;
    }

    return parseAntigravityChildTranscriptText(agent, viewer.text, viewer.truncated);
  }

  releaseTranscript(agentId: string): void {
    this.viewers.delete(agentId);
  }

  close(): void {
    if (this.held.isClosed) return;
    this.viewers.clear();
    this.held.close();
  }
}

export function openRemoteAntigravitySubagentSource(
  session: RemoteAntigravitySubagentSession,
): RemoteAntigravitySubagentSource {
  return new RemoteAntigravitySubagentReader(session, () => remoteProbeChannels.acquire(session.target));
}
