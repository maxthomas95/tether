import type {
  RemoteCodexExecListReply,
  RemoteCodexExecReply,
  RemoteCodexExecRequest,
  RemoteCodexExecThread,
  RemoteProbeTarget,
} from '../usage/remote-protocol';
import { remoteProbeChannels } from '../usage/remote-probe-channels';
import { HeldChannel, capViewers, createRemoteViewer, takeRemoteViewerChunk, type RemoteViewerState } from '../transcripts/remote-viewer';
import {
  createCodexExecScan,
  createCodexTranscriptState,
  finishCodexTranscript,
  foldCodexExecText,
  foldCodexTranscriptLines,
  type CodexExecScan,
  type CodexTranscriptState,
  type ParsedCodexExecTranscript,
} from './exec-rollouts';

const MAX_TRANSCRIPT_ROUNDS = 12;
/** A finished run is read to its end; this only stops a reply that never advances. */
const MAX_FINISHED_ROUNDS = 400;
const MAX_VIEWER_READERS = 8;
/** Round-trip jitter below this is not taken as the remote clock moving. */
const SKEW_TOLERANCE_MS = 5_000;

export interface RemoteCodexExecCaller {
  call(request: RemoteCodexExecRequest): Promise<RemoteCodexExecReply>;
  release(): void;
}

export interface RemoteCodexExecSession {
  target: RemoteProbeTarget;
  /** The session's TETHER_USAGE_SESSION_ID, which every process it starts inherits. */
  marker: string;
}

/** One `codex exec` run of a remote session, as its row needs it. */
export interface RemoteCodexExecRun {
  threadId: string;
  /** The exec thread folded together with its Codex subagents (a review's reviewer). */
  scan: CodexExecScan;
  /** Newest rollout write of the run, on this machine's clock. */
  mtimeMs: number;
  /** A process of the session still holds one of the run's rollouts open. */
  live: boolean;
}

/** The trackers' view of a remote session's runs; tests replace it. */
export interface RemoteCodexExecSource {
  backlog: boolean;
  setAlive(alive: boolean): void;
  refresh(): Promise<RemoteCodexExecRun[]>;
  /** `toEnd`: the run has finished, so read to the end of its file before answering. */
  transcript(threadId: string, opts?: { toEnd?: boolean }): Promise<ParsedCodexExecTranscript | null>;
  releaseTranscript(threadId: string): void;
  releaseAllTranscripts(): void;
  /** Hidden: let go of the host reader and open viewers, but keep the runs found so far. */
  suspend(): void;
  close(): void;
}

interface ThreadState {
  id: string;
  kind: 'exec' | 'subagent';
  runId?: string;
  review: boolean;
  path: string;
  live: boolean;
  offset: number;
  /** The file's size when the writer was first seen gone; a later resume elsewhere is not this run. */
  end?: number;
  scan: CodexExecScan;
  /** Remote time shifted onto this machine's clock. */
  mtimeMs: number;
}

interface ViewerState extends RemoteViewerState<CodexTranscriptState> {
  /** The thread being read, which is the run's reviewer when it has one. */
  threadId: string;
  path: string;
}

/**
 * Combine a run's exec thread with its subagent threads. `codex exec review`
 * hands the whole review to one subagent, so the exec thread alone carries no
 * prompt, model or tokens; the row takes those from the subagents and adds up
 * the tokens of all of them, which is what the run spent.
 */
export function mergeRunScan(exec: CodexExecScan, children: CodexExecScan[]): CodexExecScan {
  const merged = structuredClone(exec);
  for (const child of children) {
    merged.firstPrompt ??= child.firstPrompt;
    merged.model ??= child.model;
    merged.effort ??= child.effort;
    merged.tokens.input += child.tokens.input;
    merged.tokens.output += child.tokens.output;
    merged.tokens.cacheRead += child.tokens.cacheRead;
    merged.tokens.cacheWrite += child.tokens.cacheWrite;
    if (child.startedAt && (!merged.startedAt || Date.parse(child.startedAt) < Date.parse(merged.startedAt))) merged.startedAt = child.startedAt;
    if (child.lastActivityAt && (!merged.lastActivityAt || Date.parse(child.lastActivityAt) > Date.parse(merged.lastActivityAt))) {
      merged.lastActivityAt = child.lastActivityAt;
    }
  }
  return merged;
}

function shiftIso(iso: string | null, skew: number): string | null {
  if (!iso || skew === 0) return iso;
  const at = Date.parse(iso);
  return Number.isNaN(at) ? iso : new Date(at + skew).toISOString();
}

/**
 * The `codex exec` runs one remote Claude session started, read through the
 * host's resident reader. A run is discovered only while its process is alive
 * (see listCodexExecs in the probe); this side then keeps its rollout paths
 * and byte offsets, so the row stays and is read to the end after the process
 * exits. As with the subagent reader, an offset moves only together with the
 * fold of the lines it covers.
 */
export class RemoteCodexExecReader implements RemoteCodexExecSource {
  private readonly threads = new Map<string, ThreadState>();
  private readonly viewers = new Map<string, ViewerState>();
  private readonly held: HeldChannel<RemoteCodexExecCaller>;
  /** This machine's clock minus the remote's; null until the first listing. */
  private skew: number | null = null;
  backlog = false;

  constructor(
    private readonly session: RemoteCodexExecSession,
    openChannel: () => RemoteCodexExecCaller,
    private readonly now: () => number = Date.now,
  ) {
    this.held = new HeldChannel(openChannel);
  }

  setAlive(alive: boolean): void {
    this.held.setAlive(alive);
  }

  private call(request: RemoteCodexExecRequest): Promise<RemoteCodexExecReply> {
    return this.held.use(channel => channel.call(request));
  }

  private base(op: RemoteCodexExecRequest['op']): RemoteCodexExecRequest {
    const { target, marker } = this.session;
    return {
      op, cli: 'codex', marker, workingDir: target.workingDir,
      ...(target.home ? { home: target.home } : {}),
      ...(target.codexHome ? { codexHome: target.codexHome } : {}),
    };
  }

  async refresh(): Promise<RemoteCodexExecRun[]> {
    const known: NonNullable<RemoteCodexExecRequest['known']> = {};
    for (const t of this.threads.values()) {
      known[t.id] = { path: t.path, offset: t.offset, prompt: !!t.scan.firstPrompt, ...(!t.live && t.end !== undefined ? { end: t.end } : {}) };
    }
    let reply: RemoteCodexExecReply;
    try {
      reply = await this.call({ ...this.base('codex-execs'), known });
    } catch (error) {
      this.backlog = false;
      throw error;
    }
    if (this.held.isClosed) return [];
    if (reply.op !== 'codex-execs') throw new Error('Unexpected remote codex exec reply');
    this.apply(reply);
    return this.runs();
  }

  private apply(reply: RemoteCodexExecListReply): void {
    this.backlog = reply.more;
    // Each sample also holds that call's round trip; keeping the estimate until
    // it is off by more than jitter keeps unchanged rows from moving every poll.
    const sample = this.now() - reply.now;
    if (this.skew === null || Math.abs(sample - this.skew) > SKEW_TOLERANCE_MS) this.skew = sample;
    const keep = new Set<string>();
    for (const t of reply.threads) {
      keep.add(t.id);
      this.applyThread(t, this.skew);
    }
    for (const id of this.threads.keys()) if (!keep.has(id)) this.threads.delete(id);
    for (const id of this.viewers.keys()) if (!this.threads.has(id)) this.viewers.delete(id);
  }

  private applyThread(t: RemoteCodexExecThread, skew: number): void {
    let state = this.threads.get(t.id);
    if (!state || t.reset || state.path !== t.path) {
      state = { id: t.id, kind: t.kind, review: false, path: t.path, live: false, offset: 0, scan: createCodexExecScan(), mtimeMs: 0 };
      this.threads.set(t.id, state);
    }
    if (t.text) {
      const work = structuredClone(state.scan);
      foldCodexExecText(work, t.text);
      state.scan = work;
    }
    state.offset = t.offset;
    state.kind = t.kind;
    state.runId = t.runId;
    state.review = t.review === true;
    state.live = t.live;
    const stopping = !t.live && state.end === undefined;
    if (t.live) state.end = undefined;
    else if (stopping) state.end = t.size;
    // A stopped run keeps the time it stopped, whatever a later resume writes.
    if (t.live || stopping || !state.mtimeMs) state.mtimeMs = t.mtimeMs + skew;
  }

  private runs(): RemoteCodexExecRun[] {
    const runs: RemoteCodexExecRun[] = [];
    for (const exec of this.threads.values()) {
      if (exec.kind !== 'exec') continue;
      const children = [...this.threads.values()].filter(t => t.kind === 'subagent' && t.runId === exec.id);
      const scan = mergeRunScan(exec.scan, children.map(c => c.scan));
      scan.startedAt = shiftIso(scan.startedAt, this.skew ?? 0);
      scan.lastActivityAt = shiftIso(scan.lastActivityAt, this.skew ?? 0);
      runs.push({
        threadId: exec.id,
        scan,
        mtimeMs: Math.max(exec.mtimeMs, ...children.map(c => c.mtimeMs)),
        live: exec.live || children.some(c => c.live),
      });
    }
    return runs;
  }

  /** The thread the viewer follows: the run's reviewer when it has one, since that is where the work is. */
  private viewerThread(runId: string): ThreadState | null {
    const exec = this.threads.get(runId);
    if (!exec || exec.kind !== 'exec') return null;
    for (const t of this.threads.values()) if (t.kind === 'subagent' && t.runId === runId && t.review) return t;
    return exec;
  }

  async transcript(threadId: string, opts: { toEnd?: boolean } = {}): Promise<ParsedCodexExecTranscript | null> {
    const thread = this.viewerThread(threadId);
    if (!thread) return null;
    const viewer = this.viewerFor(threadId, thread);
    // A running run is polled again by the viewer; a finished one is not, so its
    // answer at the end of the file has to be read now.
    const rounds = opts.toEnd ? MAX_FINISHED_ROUNDS : MAX_TRANSCRIPT_ROUNDS;
    const stop = !thread.live && thread.end !== undefined ? { end: thread.end } : {};
    for (let round = 0; round < rounds && !this.held.isClosed; round++) {
      const from = viewer.offset;
      const reply = await this.call({ ...this.base('codex-exec-transcript'), threadId: viewer.threadId, path: viewer.path, offset: from, ...stop });
      if (this.held.isClosed || this.viewers.get(threadId) !== viewer) break;
      if (reply.op !== 'codex-exec-transcript') throw new Error('Unexpected remote codex exec reply');
      if (!reply.found) { this.viewers.delete(threadId); return null; }
      takeRemoteViewerChunk(viewer, reply, createCodexTranscriptState, foldCodexTranscriptLines);
      if (!reply.more || (viewer.offset === from && !reply.reset)) break;
    }
    return finishCodexTranscript(viewer.state);
  }

  /** The open viewer for a run, started again when the run's viewer thread changed. */
  private viewerFor(runId: string, thread: ThreadState): ViewerState {
    const held = this.viewers.get(runId);
    if (held?.threadId === thread.id && held.path === thread.path) return held;
    const viewer: ViewerState = { ...createRemoteViewer(createCodexTranscriptState), threadId: thread.id, path: thread.path };
    this.viewers.set(runId, viewer);
    capViewers(this.viewers, MAX_VIEWER_READERS);
    return viewer;
  }

  releaseTranscript(threadId: string): void {
    this.viewers.delete(threadId);
  }

  releaseAllTranscripts(): void {
    this.viewers.clear();
  }

  suspend(): void {
    this.viewers.clear();
    this.held.setAlive(false);
  }

  close(): void {
    if (this.held.isClosed) return;
    this.threads.clear();
    this.viewers.clear();
    this.held.close();
  }
}

/** A reader for one session, drawing on the shared resident process for its host. */
export function openRemoteCodexExecSource(session: RemoteCodexExecSession): RemoteCodexExecSource {
  return new RemoteCodexExecReader(session, () => remoteProbeChannels.acquire(session.target));
}
