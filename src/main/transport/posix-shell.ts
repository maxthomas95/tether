import type { CliToolId } from '../../shared/types';
import { buildCliArgsForTool } from '../../shared/cli-tools';
import {
  quotePosixEnvAssignment,
  quotePosixPathPreservingHome,
  quotePosixShellArg,
} from '../../shared/shell-quote';
import { tokenizeCliArgEntries } from './cli-args';

export { quotePosixShellArg };

// Preserve a leading ~ so the remote login shell can expand it.
export function quoteRemotePath(value: string): string {
  return quotePosixPathPreservingHome(value);
}

export function buildEnvAssignments(env: Record<string, string> = {}): string[] {
  return Object.entries(env)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '')
    .map(([name, value]) => quotePosixEnvAssignment(name, value));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Claude writes no transcript until the first message, and /resume or /clear
// moves the pane to another id, so a saved id can have no history. A bare
// --resume then dead-ends the pane; --session-id keeps the same id instead.
const CLAUDE_TRANSCRIPT_CHECK =
  'for f in "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/projects/*/"$1".jsonl; do [ -f "$f" ] && exit 0; done; exit 1';

function claudeResumeFlag(id: string, env: Record<string, string> = {}): string {
  const scopedEnv = buildEnvAssignments({ HOME: env.HOME, CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR });
  const check = [
    ...(scopedEnv.length > 0 ? ['env', ...scopedEnv] : []),
    'sh', '-c', quotePosixShellArg(CLAUDE_TRANSCRIPT_CHECK), 'tether-resume-check', quotePosixShellArg(id),
  ].join(' ');
  return `"$(${check} && printf %s --resume || printf %s --session-id)"`;
}

/** What a remote machine needs to open a session that keeps running there. */
export interface RemoteKeepRunning {
  /** The background session to reopen, if there was one. */
  id?: string;
  /** The conversation to continue when that one is gone. */
  resumeId?: string;
  /** False when a new background session must not be started. */
  start: boolean;
  /** Arguments for `claude --bg`. */
  args: string[];
}

const KEEP_RUNNING_FAILED = 97;

/**
 * Arguments: Claude binary, background id, conversation id, 1 to allow a start,
 * then the arguments for a start. Reports the session to Tether, then shows it.
 * Exits with 97, before showing anything, when the session has to run normally.
 */
export const KEEP_RUNNING_SCRIPT = [
  'c=$1 id=$2 sid=$3 start=$4 why=failed; shift 4',
  'known() {',
  String.raw`  "$c" agents --json --all 2>/dev/null </dev/null | tr -d '\n' | tr '}' '\n' | grep "\"id\": *\"$id\"" |`,
  String.raw`    sed -n 's/.*"sessionId": *"\([0-9a-fA-F-]*\)".*/\1/p' | head -n 1`,
  '}',
  'show() {',
  '  s=$(known)',
  '  [ -n "$s" ] || return 0',
  String.raw`  printf '\033]777;TETHER_KEEP=%s;%s\007' "$id" "$s"`,
  '  "$c" attach "$id"',
  '  exit $?',
  '}',
  '[ -z "$id" ] || show',
  'if [ "$start" = 1 ]; then',
  '  has=',
  '  for f in "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/projects/*/"$sid".jsonl; do [ ! -f "$f" ] || has=1; done',
  '  [ -n "$has" ] || sid=',
  '  out=$("$c" --bg ${sid:+--resume "$sid"} "$@" </dev/null 2>&1)',
  String.raw`  id=$(printf '%s\n' "$out" | sed -n 's/^backgrounded [^0-9a-f]*\([0-9a-f]\{8\}\).*/\1/p' | head -n 1)`,
  '  case $out in *"not trusted"*) why=untrusted ;; esac',
  '  if [ -n "$id" ]; then show; "$c" stop "$id" >/dev/null 2>&1; fi',
  'fi',
  String.raw`printf '\033]777;TETHER_KEEP=none;%s\007' "$why"`,
  `exit ${KEEP_RUNNING_FAILED}`,
].join('\n');

function keepRunningCommand(keep: RemoteKeepRunning, binary: string): string {
  return ['sh', '-c', KEEP_RUNNING_SCRIPT, 'tether-keep', binary, keep.id ?? '', keep.resumeId ?? '', keep.start ? '1' : '0', ...keep.args]
    .map(quotePosixShellArg).join(' ');
}

type RemoteCliOptions = Parameters<typeof buildRemoteCliCommand>[0];

/** The command line that starts the session's CLI, with its variables. */
export function buildRemoteLaunchCommand(options: RemoteCliOptions & { keepRunning?: RemoteKeepRunning }, env: Record<string, string> = {}): string {
  const assignments = buildEnvAssignments(env);
  const cli = buildRemoteCliCommand(options);
  const normal = assignments.length > 0 ? `env ${assignments.join(' ')} ${cli}` : cli;
  if (!options.keepRunning || options.command) return normal;
  const keep = keepRunningCommand(options.keepRunning, options.binaryName || 'claude');
  return `{ ${keep}; [ "$?" -ne ${KEEP_RUNNING_FAILED} ] || ${normal}; }`;
}

export function buildRemoteCliCommand(options: {
  command?: { file: string; args: string[] };
  binaryName?: string;
  cliTool?: CliToolId;
  cliArgs?: string[];
  env?: Record<string, string>;
  toolSessionId?: string | null;
  resumeToolSessionId?: string | null;
  claudeSessionId?: string | null;
  resumeClaudeSessionId?: string | null;
}): string {
  if (options.command) {
    return [options.command.file, ...options.command.args].map(quotePosixShellArg).join(' ');
  }
  const resumeToolSessionId = options.resumeToolSessionId || options.resumeClaudeSessionId;
  const toolSessionId = options.toolSessionId || options.claudeSessionId;
  const toolArgs = buildCliArgsForTool(options.cliTool || 'claude', options.cliArgs || [], {
    resumeToolSessionId,
    toolSessionId,
  });
  const argv = [
    options.binaryName || 'claude',
    ...tokenizeCliArgEntries(toolArgs),
  ];
  const words = argv.map(quotePosixShellArg);
  const resumeFlagAt = argv.length - 2;
  if ((options.cliTool || 'claude') === 'claude' && resumeToolSessionId && UUID_RE.test(resumeToolSessionId)
    && argv[resumeFlagAt] === '--resume' && argv[resumeFlagAt + 1] === resumeToolSessionId) {
    words[resumeFlagAt] = claudeResumeFlag(resumeToolSessionId, options.env);
  }
  return words.join(' ');
}
