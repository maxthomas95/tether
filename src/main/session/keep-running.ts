import { execFile } from 'node:child_process';
import { isBackgroundId, type KeepRunningIssue } from '../../shared/keep-running';
import { tokenizeCliArgEntries } from '../transport/cli-args';
import { hasDangerousSkipPermissions } from '../transport/root-sandbox';
import type { SessionTransport } from '../transport/types';
import { resolveWindowsLaunch } from '../transport/win-binary-resolver';

/**
 * Sessions that outlive Tether, run by Claude Code's own background service.
 *
 * The service gives every session the environment it was itself started with, so
 * a session's own variables would reach other sessions and not this one. Only
 * sessions without any are started this way.
 */

const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** `backgrounded · 1a2b3c4d · name`, in any encoding of the dot. */
const STARTED_RE = /^backgrounded [^0-9a-f]*([0-9a-f]{8})\b/m;
/** A background session edits the folder it was started in, like every other session in Tether. */
const SETTINGS = JSON.stringify({ worktree: { bgIsolation: 'none' } });
/** The first start also starts Claude's background service. */
const START_TIMEOUT_MS = 60_000;
const QUERY_TIMEOUT_MS = 20_000;
const REMOTE_STOP_TIMEOUT_MS = 40_000;
const MAX_NAME = 80;

export interface BackgroundSession {
  id: string;
  sessionId: string;
  /** False once it was stopped. Opening it again continues the conversation. */
  running: boolean;
}

export function findKeepRunningIssue(options: {
  env: Record<string, string>;
  cliArgs: string[];
  asRoot: boolean;
}): KeepRunningIssue | undefined {
  if (Object.keys(options.env).length > 0) return 'environment';
  if (options.asRoot && hasDangerousSkipPermissions(options.cliArgs)) return 'root';
  return undefined;
}

/** Everything after `claude --bg`, except which conversation to continue. */
export function backgroundArgs(label: string, cliArgs: string[]): string[] {
  const own = tokenizeCliArgEntries(cliArgs);
  const name = label.replace(/\p{C}/gu, ' ').trim().replace(/^-+/, '').slice(0, MAX_NAME);
  return [
    ...(name ? ['--name', name] : []),
    // Claude reads one --settings; the user's own wins.
    ...(own.some(arg => arg === '--settings' || arg.startsWith('--settings=')) ? [] : ['--settings', SETTINGS]),
    ...own,
  ];
}

export function parseBackgroundStart(output: string): string | null {
  return STARTED_RE.exec(output)?.[1] ?? null;
}

/** Finds one session in the output of `claude agents --json --all`. */
export function findBackgroundSession(json: string, id: string): BackgroundSession | null {
  let entries: unknown;
  try { entries = JSON.parse(json); } catch { return null; }
  if (!Array.isArray(entries)) return null;
  const entry = entries.find((item): item is Record<string, unknown> => !!item && typeof item === 'object' && (item as Record<string, unknown>).id === id);
  if (!entry || typeof entry.sessionId !== 'string' || !SESSION_ID_RE.test(entry.sessionId)) return null;
  return { id, sessionId: entry.sessionId, running: typeof entry.pid === 'number' };
}

interface CommandResult { code: number | null; output: string }
export type RunClaude = (args: string[], timeoutMs: number) => Promise<CommandResult>;

/** Runs the Claude CLI on this machine without a terminal. */
export function localClaude(binary: string, cwd: string): RunClaude {
  return (args, timeoutMs) => {
    const plan = process.platform === 'win32' ? resolveWindowsLaunch(binary) : { kind: 'direct' as const, file: binary, args: [] };
    // A batch file would need the arguments quoted for cmd.exe; those sessions start normally.
    if (plan.kind !== 'direct') return Promise.resolve({ code: null, output: '' });
    return new Promise(resolve => {
      const child = execFile(plan.file, [...(plan.args ?? []), ...args], { cwd, timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
        (error, stdout, stderr) => {
          const code = error ? (typeof error.code === 'number' ? error.code : null) : 0;
          resolve({ code, output: code === 0 ? stdout : `${stdout}\n${stderr}` });
        });
      child.stdin?.end();
    });
  };
}

export async function findLocalSession(run: RunClaude, id: string): Promise<BackgroundSession | null> {
  const { code, output } = await run(['agents', '--json', '--all'], QUERY_TIMEOUT_MS);
  return code === 0 ? findBackgroundSession(output, id) : null;
}

export async function startLocalSession(
  run: RunClaude,
  options: { resumeId?: string; args: string[] },
): Promise<BackgroundSession | KeepRunningIssue> {
  const resume = options.resumeId ? ['--resume', options.resumeId] : [];
  const { code, output } = await run(['--bg', ...resume, ...options.args], START_TIMEOUT_MS);
  const id = code === 0 ? parseBackgroundStart(output) : null;
  if (!id) return /not trusted/i.test(output) ? 'untrusted' : 'failed';
  const started = await findLocalSession(run, id);
  if (started) return started;
  // Without its conversation id Tether could not find it again.
  await run(['stop', id], QUERY_TIMEOUT_MS);
  return 'failed';
}

/** Finds the session to show, or starts one. An issue means the session has to run normally. */
export async function openLocalSession(run: RunClaude, options: {
  backgroundId?: string;
  resumeId?: string;
  args: string[];
  issue?: KeepRunningIssue;
}): Promise<BackgroundSession | KeepRunningIssue> {
  const existing = options.backgroundId ? await findLocalSession(run, options.backgroundId) : null;
  return existing ?? options.issue ?? startLocalSession(run, options);
}

export async function stopLocalSession(run: RunClaude, id: string): Promise<void> {
  const { code } = await run(['stop', id], QUERY_TIMEOUT_MS);
  if (code === 0) return;
  const { code: listed, output } = await run(['agents', '--json', '--all'], QUERY_TIMEOUT_MS);
  // Gone from Claude's own list means there is nothing left to stop.
  if (listed !== 0 || findBackgroundSession(output, id)?.running) throw new Error('Claude Code did not stop it');
}

/** Arguments: Claude binary, background id. Succeeds when the session has ended or no longer exists. */
export const STOP_SCRIPT = '"$1" stop "$2" || { l=$("$1" agents --json --all) && ! printf %s "$l" | grep -q "\\"$2\\""; }';

/**
 * Ends a session on a remote machine through a connection of its own. The
 * terminal's may be gone, and only a login like the session's finds its CLI and
 * runs as its user.
 */
export function stopRemoteSession(transport: SessionTransport, options: { workingDir: string; binary: string; id: string }): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The machine did not answer in time')), REMOTE_STOP_TIMEOUT_MS);
    transport.onExit(({ exitCode, signal }) => {
      clearTimeout(timer);
      if (exitCode === 0) resolve();
      else reject(new Error(signal ?? 'Claude Code did not stop it'));
    });
    transport.start({
      workingDir: options.workingDir, env: {}, cols: 80, rows: 24, cliTool: 'custom', exitAfterCommand: true,
      command: { file: 'sh', args: ['-c', STOP_SCRIPT, 'tether-stop', options.binary, options.id] },
    }).catch((error: unknown) => {
      clearTimeout(timer);
      reject(error instanceof Error ? error : new Error(String(error)));
    });
  }).finally(() => transport.dispose());
}

export type KeepRunningReport = { id: string; sessionId: string } | { issue: KeepRunningIssue };

const ESC = String.fromCodePoint(0x1b);
const BEL = String.fromCodePoint(0x07);
const MARKER = `${ESC}]777;TETHER_KEEP=`;
const MAX_MARKER = 128;
/** The marker comes before anything Claude draws, after a login message at most. */
const MAX_SCANNED = 256 * 1024;

/**
 * Reads what the launch script on a remote machine reports, once, from a copy of
 * the stream. Nothing is removed: terminals ignore a sequence they do not know.
 */
export class KeepRunningReportReader {
  private pending = '';
  private scanned = 0;
  private done = false;

  feed(data: string): KeepRunningReport | null {
    if (this.done) return null;
    this.scanned += data.length;
    const text = this.pending + data;
    const at = text.indexOf(MARKER);
    const end = at < 0 ? -1 : text.indexOf(BEL, at);
    if (end >= 0) {
      this.done = true;
      return parseReport(text.slice(at + MARKER.length, end));
    }
    if (this.scanned > MAX_SCANNED) this.done = true;
    this.pending = this.done ? '' : text.slice(at >= 0 && text.length - at <= MAX_MARKER ? at : -MARKER.length);
    return null;
  }
}

function parseReport(body: string): KeepRunningReport | null {
  const [id, detail = ''] = body.split(';');
  if (id === 'none') return { issue: detail === 'untrusted' ? 'untrusted' : 'failed' };
  return isBackgroundId(id) && SESSION_ID_RE.test(detail) ? { id, sessionId: detail.toLowerCase() } : null;
}
