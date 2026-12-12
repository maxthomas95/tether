import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claimCodexSessionId, detectNewCodexSession, releaseCodexSessionClaim, type CodexDetectHandle } from './session-watcher';

vi.mock('../logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }) }));

const LAUNCH = new Date(2026, 11, 11, 12, 0, 0);
let codexHome: string;
let workingDir: string;
const handles: CodexDetectHandle[] = [];

function rollout(id: string, startedAt: Date, extra: Record<string, unknown> = {}, cwd = workingDir): string {
  const dir = path.join(codexHome, 'sessions', String(startedAt.getFullYear()),
    String(startedAt.getMonth() + 1).padStart(2, '0'), String(startedAt.getDate()).padStart(2, '0'));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `rollout-${id}.jsonl`);
  fs.writeFileSync(file, `${JSON.stringify({
    timestamp: new Date().toISOString(),
    type: 'session_meta',
    payload: { id, timestamp: startedAt.toISOString(), cwd, source: 'vscode', originator: 'codex-tui', ...extra },
  })}\n`);
  return file;
}

function detect(options: { workingDir?: string } = {}): CodexDetectHandle {
  const handle = detectNewCodexSession({ workingDir: options.workingDir ?? workingDir, codexHome });
  handles.push(handle);
  return handle;
}

const later = (ms: number) => new Date(Date.now() + ms);

beforeEach(() => {
  vi.useFakeTimers({ now: LAUNCH });
  codexHome = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-codex-watch-'));
  workingDir = path.join(codexHome, 'repo');
});

afterEach(() => {
  for (const handle of handles.splice(0)) handle.cancel();
  vi.useRealTimers();
  fs.rmSync(codexHome, { recursive: true, force: true });
});

describe('Codex session id detection', () => {
  it('keeps waiting past a minute for the rollout Codex writes on the first prompt', async () => {
    rollout('old-session', new Date(LAUNCH.getTime() - 3_600_000));
    const handle = detect();
    // Codex minted the id at launch; the file only appears when the prompt is sent.
    const minted = later(800);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    rollout('01a267e6-0000-7000-8000-000000000001', minted);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(handle.promise).resolves.toBe('01a267e6-0000-7000-8000-000000000001');
  });

  it('ignores codex exec runs and spawned agent threads in the same folder', async () => {
    const handle = detect();
    await vi.advanceTimersByTimeAsync(1_000);
    rollout('exec-run', later(0), { source: 'exec', originator: 'codex_exec' });
    rollout('agent-thread', later(0), { source: { subagent: { thread_spawn: {} } }, parent_thread_id: 'parent' });
    await vi.advanceTimersByTimeAsync(1_000);
    rollout('pane-thread', later(0));
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(handle.promise).resolves.toBe('pane-thread');
  });

  it('ignores sessions in other folders and sessions that started before this one', async () => {
    const handle = detect();
    await vi.advanceTimersByTimeAsync(1_000);
    rollout('other-folder', later(0), {}, path.join(codexHome, 'elsewhere'));
    // A Codex started earlier in another terminal, whose first prompt comes now.
    rollout('started-earlier', new Date(LAUNCH.getTime() - 60_000));
    await vi.advanceTimersByTimeAsync(60_000);
    rollout('pane-thread-2', later(0));
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(handle.promise).resolves.toBe('pane-thread-2');
  });

  it('gives a new rollout to the latest pane in the folder that started before it', async () => {
    const first = detect();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    const second = detect();
    // The second pane gets its first prompt before the first pane does.
    rollout('second-thread', later(900));
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(second.promise).resolves.toBe('second-thread');
    rollout('first-thread', new Date(LAUNCH.getTime() + 700));
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(first.promise).resolves.toBe('first-thread');
  });

  it('looks once more when the CLI exits, then stops', async () => {
    const quiet = detect();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    quiet.finalCheck();
    await expect(quiet.promise).resolves.toBeNull();

    const prompted = detect();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    rollout('prompted-then-quit', later(0));
    prompted.finalCheck();
    await expect(prompted.promise).resolves.toBe('prompted-then-quit');
  });

  it('skips an id a hook already claimed for another pane', async () => {
    expect(claimCodexSessionId('hooked-thread')).toBe(true);
    expect(claimCodexSessionId('hooked-thread')).toBe(false);
    const handle = detect();
    await vi.advanceTimersByTimeAsync(1_000);
    rollout('hooked-thread', later(0));
    await vi.advanceTimersByTimeAsync(10_000);
    handle.finalCheck();
    await expect(handle.promise).resolves.toBeNull();
    releaseCodexSessionClaim('hooked-thread');
  });
});
