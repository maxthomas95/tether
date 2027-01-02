/**
 * Program Status Protocol (OSC 7501): a program in the terminal says what it is
 * doing in its own words, so Tether does not have to infer it. Claude Code,
 * Codex and Antigravity send it, and it crosses SSH because it travels in the PTY stream.
 *
 * https://www.superlogical.com/rex/docs/build/program-status
 *
 * This only reads a copy of the stream. xterm.js ignores sequences it does not
 * know, so nothing is filtered on the way to the screen.
 */

export type ProgramState = 'idle' | 'working' | 'done' | 'blocked' | 'error';
export type ProgramBlockKind = 'permission' | 'question' | 'auth';

export interface ProgramStatus {
  state: ProgramState;
  kind?: ProgramBlockKind;
  /** Short text from the program, safe to show as plain text. */
  message?: string;
}

export interface ProgramStatusFeed {
  /** A report added, replaced or removed a record. */
  changed: boolean;
  /** The program asked whether this terminal supports the protocol. */
  queried: boolean;
}

// Built from char codes so the source contains no literal control characters.
const ESC = String.fromCodePoint(0x1b);
const BEL = String.fromCodePoint(0x07);

/** The one thing this protocol ever writes back, and only to answer a query. */
export const PROGRAM_STATUS_REPLY =
  `${ESC}]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth${ESC}\\`;

const REPORT_PREFIX = '7501;';
/** A shell drawing its next prompt: whatever ran before it has ended. */
const SHELL_PROMPT_PREFIX = '133;A';
const MAX_SEQUENCE = 4096;
const MAX_KEY = 16;
const MAX_APP = 32;
const MAX_ID = 128;
const MAX_RECORDS = 256;
const MAX_TEXT = { msg: { encoded: 2732, decoded: 2048 }, title: { encoded: 256, decoded: 192 } } as const;

const KEY_RE = /^[a-z]+$/;
const VALUE_RE = /^[\w.,+/=-]*$/;
const ID_RE = /^[\w.+-]{1,32}(?:\/[\w.+-]{1,32}){0,7}$/;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const CONTROL_RE = /\p{Cc}/u;
/** Bidirectional overrides, zero-width and other invisible characters. */
const INVISIBLE_RE = /\p{Cf}/gu;

const STATES: ReadonlySet<string> = new Set<ProgramState>(['idle', 'working', 'done', 'blocked', 'error']);
const KINDS: ReadonlySet<string> = new Set<ProgramBlockKind>(['permission', 'question', 'auth']);

const ROOT = '';

type Report = { id: string; clear: true } | { id: string; clear: false; status: ProgramStatus };

/** `undefined` breaks the rules, which discards the whole report. */
function decodeText(encoded: string, limits: { encoded: number; decoded: number }): string | undefined {
  if (encoded.length > limits.encoded || !BASE64_RE.test(encoded)) return undefined;
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > limits.decoded) return undefined;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return CONTROL_RE.test(text) ? undefined : text.replace(INVISIBLE_RE, '').trim();
  } catch {
    return undefined;
  }
}

function parsePairs(body: string): Map<string, string> | null {
  const pairs = new Map<string, string>();
  for (const part of body.split(':')) {
    const split = part.indexOf('=');
    if (split < 0) continue;
    const key = part.slice(0, split).trim();
    const value = part.slice(split + 1).trim();
    if (!KEY_RE.test(key) || !VALUE_RE.test(value)) continue;
    if (key.length > MAX_KEY) return null;
    pairs.set(key, value);
  }
  return pairs;
}

function parseReport(body: string): Report | null {
  const pairs = parsePairs(body);
  if (!pairs || (pairs.get('app')?.length ?? 0) > MAX_APP) return null;

  const id = pairs.get('id') ?? ROOT;
  if (pairs.has('id') && (id.length > MAX_ID || !ID_RE.test(id))) return null;

  const texts: Partial<Record<'msg' | 'title', string>> = {};
  for (const key of ['msg', 'title'] as const) {
    const encoded = pairs.get(key);
    if (encoded === undefined) continue;
    const text = decodeText(encoded, MAX_TEXT[key]);
    if (text === undefined) return null;
    texts[key] = text;
  }

  const state = pairs.get('state');
  if (state === 'clear') return { id, clear: true };
  if (!state || !STATES.has(state)) return null;

  const status: ProgramStatus = { state: state as ProgramState };
  const kind = pairs.get('kind');
  if (state === 'blocked' && kind && KINDS.has(kind)) status.kind = kind as ProgramBlockKind;
  const message = texts.msg || texts.title;
  if (message) status.message = message;
  return { id, clear: false, status };
}

/** Reads one session's output and keeps the status its program last reported. */
export class ProgramStatusReader {
  /** Least recently updated first. */
  private readonly records = new Map<string, ProgramStatus>();
  /** The start of a sequence whose end has not arrived yet. */
  private pending = '';

  feed(data: string): ProgramStatusFeed {
    const result: ProgramStatusFeed = { changed: false, queried: false };
    if (!this.pending && !data.includes(ESC)) return result;
    const text = this.pending + data;
    this.pending = '';

    let at = text.indexOf(ESC);
    while (at !== -1) {
      const next = this.readSequence(text, at, result);
      if (next === null) {
        this.pending = text.slice(at);
        break;
      }
      at = text.indexOf(ESC, next);
    }
    return result;
  }

  /** The program has said something that still stands. */
  get hasStatus(): boolean {
    return this.records.size > 0;
  }

  /**
   * The session as a whole. The protocol leaves this to the terminal: a block
   * anywhere needs the user, and work anywhere means the program is not done.
   */
  summary(): ProgramStatus | null {
    if (this.records.size === 0) return null;
    const newestFirst = [...this.records.values()].reverse();
    const root = this.records.get(ROOT);
    return (root?.state === 'blocked' ? root : undefined)
      ?? newestFirst.find(status => status.state === 'blocked')
      ?? (root?.state === 'working' ? root : undefined)
      ?? newestFirst.find(status => status.state === 'working')
      ?? root
      ?? newestFirst[0];
  }

  /** Returns where to continue, or null when the sequence is still incomplete. */
  private readSequence(text: string, at: number, result: ProgramStatusFeed): number | null {
    if (at + 1 >= text.length) return null;
    const introducer = text[at + 1];
    if (introducer === 'c') {
      // RIS, a full terminal reset.
      this.removeWhere(() => true, result);
      return at + 2;
    }
    if (introducer !== ']') return at + 1;

    const body = at + 2;
    if (text.startsWith(SHELL_PROMPT_PREFIX, body)) {
      this.removeWhere(status => status.state === 'working' || status.state === 'blocked', result);
      return body;
    }
    if (!text.startsWith(REPORT_PREFIX, body)) {
      const rest = text.slice(body, body + SHELL_PROMPT_PREFIX.length);
      const maybeCut = body + rest.length === text.length
        && (REPORT_PREFIX.startsWith(rest) || SHELL_PROMPT_PREFIX.startsWith(rest));
      return maybeCut ? null : body;
    }
    return this.readReport(text, at, result);
  }

  private readReport(text: string, at: number, result: ProgramStatusFeed): number | null {
    const start = at + 2 + REPORT_PREFIX.length;
    const bell = text.indexOf(BEL, start);
    const escape = text.indexOf(ESC, start);
    const end = Math.min(bell === -1 ? Infinity : bell, escape === -1 ? Infinity : escape);
    // No terminator yet, or only the first half of one.
    if (end === Infinity || (end === escape && end + 1 >= text.length)) {
      return text.length - at > MAX_SEQUENCE ? start : null;
    }
    // Any other escape abandons the sequence, as it would in the terminal.
    if (end === escape && text[end + 1] !== '\\') return end;
    const after = end === escape ? end + 2 : end + 1;
    if (after - at <= MAX_SEQUENCE) this.apply(text.slice(start, end), result);
    return after;
  }

  private apply(body: string, result: ProgramStatusFeed): void {
    if (body.trim() === '?') {
      result.queried = true;
      return;
    }
    const report = parseReport(body);
    if (!report) return;
    const { id } = report;
    if (report.clear) {
      this.removeWhere((_status, key) => id === ROOT || key === id || key.startsWith(`${id}/`), result);
      return;
    }
    // Re-insert, so that the map stays ordered by last update.
    this.records.delete(id);
    this.records.set(id, report.status);
    if (this.records.size > MAX_RECORDS) {
      const oldest = this.records.keys().next().value;
      if (oldest !== undefined) this.records.delete(oldest);
    }
    result.changed = true;
  }

  private removeWhere(matches: (status: ProgramStatus, id: string) => boolean, result: ProgramStatusFeed): void {
    for (const [id, status] of this.records) {
      if (!matches(status, id)) continue;
      this.records.delete(id);
      result.changed = true;
    }
  }
}
