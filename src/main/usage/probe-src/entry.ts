import type {
  RemoteAntigravitySubagentRequest,
  RemoteCodexExecRequest,
  RemoteGitDiffRequest,
  RemoteHealthRequest,
  RemoteSubagentRequest,
  RemoteUsageRequest,
} from '../remote-protocol';
import { MAX_CHUNK, type ProbeRequestBase } from './common';
import { handleCodexExecs } from './codex-exec';
import { handleGitDiff } from './git';
import { handleHealth } from './health';
import { handleAntigravitySubagents, handleClaudeSubagents } from './subagents';
import { handleUsage } from './usage';

const MARKER = '__TETHER_USAGE__';

function handle(next: ProbeRequestBase): Record<string, unknown> {
  try {
    if (next.op === 'subagents' || next.op === 'subagent-transcript') {
      return handleClaudeSubagents(next as RemoteSubagentRequest) as unknown as Record<string, unknown>;
    }
    if (next.op === 'codex-execs' || next.op === 'codex-exec-transcript') {
      return handleCodexExecs(next as RemoteCodexExecRequest) as unknown as Record<string, unknown>;
    }
    if (next.op === 'antigravity-subagents' || next.op === 'antigravity-subagent-transcript') {
      return handleAntigravitySubagents(next as RemoteAntigravitySubagentRequest) as unknown as Record<string, unknown>;
    }
    if (next.op === 'health') {
      return handleHealth(next as RemoteHealthRequest) as unknown as Record<string, unknown>;
    }
    if (next.op === 'git-diff') {
      return handleGitDiff(next as RemoteGitDiffRequest) as unknown as Record<string, unknown>;
    }
    return handleUsage(next as RemoteUsageRequest) as unknown as Record<string, unknown>;
  } catch {
    // Never forward filesystem errors, paths, environment values, or transcript text.
    return { error: 'remote-read-failed' };
  }
}

function emit(reply: Record<string, unknown>, id?: number): void {
  process.stdout.write(MARKER + JSON.stringify(id === undefined ? reply : { ...reply, id }) + '\n');
}

function runResident(): void {
  const readyToken = process.env.TETHER_PROBE_READY;
  if (readyToken) process.stdout.write(MARKER + JSON.stringify({ ready: readyToken }) + '\n');
  let buffered = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    buffered += chunk;
    let cut: number;
    while ((cut = buffered.indexOf('\n')) >= 0) {
      const line = buffered.slice(0, cut);
      buffered = buffered.slice(cut + 1);
      if (!line) continue;
      let id: number | undefined;
      try {
        const next = JSON.parse(Buffer.from(line, 'base64').toString('utf8')) as ProbeRequestBase;
        id = next.id;
        emit(handle(next), id);
      } catch {
        emit({ error: 'remote-read-failed' }, id);
      }
    }
    if (buffered.length > MAX_CHUNK) {
      buffered = '';
      emit({ error: 'remote-read-failed' });
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

if (process.argv[1]) {
  const reply = handle(JSON.parse(Buffer.from(process.argv[1], 'base64').toString('utf8')) as ProbeRequestBase);
  emit(reply);
  if (reply.error) process.exitCode = 1;
} else {
  runResident();
}
