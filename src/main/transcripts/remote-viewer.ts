import { TRANSCRIPT_HEAD_BYTES, TRANSCRIPT_TAIL_BYTES, type DigestState } from './incremental-lines';

interface Releasable {
  release(): void;
}

/**
 * A session's hold on its host's resident reader. The reader stays open while
 * the session is alive, however long it sits idle: letting go between bursts
 * would log in again (a sudo, on an elevated host) for every burst. A finished
 * session lets go; a call it still makes (the viewer) takes the hold only for
 * that call.
 */
export class HeldChannel<C extends Releasable> {
  private channel: C | null = null;
  private inFlight = 0;
  private alive = true;
  private closed = false;

  constructor(private readonly open: () => C) {}

  get isClosed(): boolean {
    return this.closed;
  }

  setAlive(alive: boolean): void {
    this.alive = alive;
    if (!alive) this.letGo();
  }

  async use<T>(call: (channel: C) => Promise<T>): Promise<T> {
    if (this.closed) throw new Error('Remote usage reader unavailable');
    this.channel ??= this.open();
    this.inFlight++;
    try {
      return await call(this.channel);
    } finally {
      this.inFlight--;
      if (!this.alive || this.closed) this.letGo();
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.letGo();
  }

  private letGo(): void {
    if (this.inFlight > 0 || !this.channel) return;
    const channel = this.channel;
    this.channel = null;
    channel.release();
  }
}

/** What a remote viewer has digested of one file, and where to continue. */
export interface RemoteViewerState<S extends DigestState> {
  state: S;
  offset: number;
  started: boolean;
  /** The next chunk starts mid-line (after a jump to the tail); drop its first fragment. */
  dropFragment: boolean;
}

export interface RemoteViewerChunk {
  text: string;
  offset: number;
  size: number;
  reset?: boolean;
}

export function createRemoteViewer<S extends DigestState>(create: () => S): RemoteViewerState<S> {
  return { state: create(), offset: 0, started: false, dropFragment: false };
}

/**
 * Fold one chunk into a viewer, the same way the local viewer reads a file: a
 * long file is its first lines (the task) plus its last 8 MB (the latest work),
 * then only appended bytes. Raw text is never kept.
 */
export function takeRemoteViewerChunk<S extends DigestState>(
  viewer: RemoteViewerState<S>,
  reply: RemoteViewerChunk,
  create: () => S,
  fold: (state: S, text: string) => void,
): void {
  if (reply.reset) {
    viewer.state = create();
    viewer.started = false;
    viewer.dropFragment = false;
  }
  let text = reply.text;
  if (viewer.dropFragment) {
    text = text.slice(text.indexOf('\n') + 1);
    viewer.dropFragment = false;
  }
  if (!viewer.started) {
    viewer.started = true;
    const tailStart = reply.size - TRANSCRIPT_TAIL_BYTES;
    if (reply.size > TRANSCRIPT_HEAD_BYTES + TRANSCRIPT_TAIL_BYTES && reply.offset < tailStart) {
      // Too long to read whole: keep the task from the start, skip the middle.
      const head = create();
      fold(head, text);
      viewer.state.prompt = head.prompt;
      viewer.state.skippedMiddle = true;
      viewer.offset = tailStart;
      viewer.dropFragment = true;
      return;
    }
  }
  fold(viewer.state, text);
  viewer.offset = reply.offset;
}

/** Keep at most `max` open viewers, dropping the oldest. */
export function capViewers<V>(viewers: Map<string, V>, max: number): void {
  while (viewers.size > max) {
    const oldest = viewers.keys().next().value;
    if (oldest === undefined) break;
    viewers.delete(oldest);
  }
}
