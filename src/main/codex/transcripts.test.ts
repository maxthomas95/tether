import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { describe, expect, it, afterEach } from 'vitest';
import { codexTranscriptExists, createRecentCodexSessionLister, listCodexTranscripts } from './transcripts';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-codex-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('codex transcript discovery', () => {
  it('lists Codex sessions for the selected working directory', () => {
    const codexHome = makeTempDir();
    const workingDir = path.join(codexHome, 'repo');
    const otherDir = path.join(codexHome, 'other');
    fs.mkdirSync(path.join(codexHome, 'sessions', '2026', '04', '13'), { recursive: true });

    const sessionPath = path.join(codexHome, 'sessions', '2026', '04', '13', 'rollout-2026-04-13T10-00-00-session-a.jsonl');
    fs.writeFileSync(sessionPath, [
      JSON.stringify({
        timestamp: '2026-04-13T10:00:00.000Z',
        type: 'session_meta',
        payload: { id: 'session-a', timestamp: '2026-04-13T10:00:00.000Z', cwd: workingDir },
      }),
      JSON.stringify({ type: 'turn' }),
    ].join('\n'));

    const otherPath = path.join(codexHome, 'sessions', '2026', '04', '13', 'rollout-2026-04-13T11-00-00-session-b.jsonl');
    fs.writeFileSync(otherPath, JSON.stringify({
      timestamp: '2026-04-13T11:00:00.000Z',
      type: 'session_meta',
      payload: { id: 'session-b', timestamp: '2026-04-13T11:00:00.000Z', cwd: otherDir },
    }));

    fs.writeFileSync(path.join(codexHome, 'history.jsonl'), JSON.stringify({
      session_id: 'session-a',
      text: 'Implement Codex support for Tether',
    }));

    const rows = listCodexTranscripts(workingDir, 50, codexHome);

    expect(rows).toEqual([
      expect.objectContaining({
        id: 'session-a',
        cliTool: 'codex',
        preview: 'Implement Codex support for Tether',
        sourcePath: sessionPath,
      }),
    ]);
    expect(codexTranscriptExists(workingDir, 'session-a', codexHome)).toBe(true);
    expect(codexTranscriptExists(workingDir, 'session-b', codexHome)).toBe(false);
  });

  it('reads a session_meta line longer than one 64 KiB chunk', () => {
    const codexHome = makeTempDir();
    const workingDir = path.join(codexHome, 'repo');
    const dir = path.join(codexHome, 'sessions', '2026', '12', '11');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'rollout-long.jsonl'), [
      JSON.stringify({
        type: 'session_meta',
        payload: { id: 'long-meta', timestamp: '2026-12-11T10:00:00.000Z', cwd: workingDir, base_instructions: { text: 'é'.repeat(80 * 1024) } },
      }),
      JSON.stringify({ type: 'turn' }),
    ].join('\n'));

    expect(listCodexTranscripts(workingDir, 50, codexHome).map(row => row.id)).toEqual(['long-meta']);
  });
});

describe('recent Codex session listing', () => {
  function writeRollout(codexHome: string, date: [string, string, string], name: string, payload: Record<string, unknown>, newline = true) {
    const dir = path.join(codexHome, 'sessions', ...date);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `rollout-${name}.jsonl`);
    fs.writeFileSync(file, JSON.stringify({ type: 'session_meta', payload }) + (newline ? '\n' : ''));
    return file;
  }

  it('lists interactive sessions in the folder from date folders no older than a day before the launch', () => {
    const codexHome = makeTempDir();
    const cwd = path.join(codexHome, 'repo');
    const since = new Date(2026, 11, 11, 9, 0, 0).getTime();
    const base = { cwd, timestamp: '2026-12-11T15:00:00.000Z' };
    writeRollout(codexHome, ['2026', '12', '11'], 'tui', { ...base, id: 'tui', source: 'vscode' });
    writeRollout(codexHome, ['2026', '12', '10'], 'yesterday', { ...base, id: 'yesterday', source: 'cli' });
    writeRollout(codexHome, ['2026', '12', '11'], 'legacy', { ...base, id: 'legacy' });
    writeRollout(codexHome, ['2026', '12', '09'], 'too-old', { ...base, id: 'too-old', source: 'cli' });
    writeRollout(codexHome, ['2026', '11', '30'], 'old-month', { ...base, id: 'old-month', source: 'cli' });
    writeRollout(codexHome, ['2026', '12', '11'], 'exec', { ...base, id: 'exec', source: 'exec', originator: 'codex_exec' });
    writeRollout(codexHome, ['2026', '12', '11'], 'agent', { ...base, id: 'agent', source: { subagent: {} }, parent_thread_id: 'tui' });
    writeRollout(codexHome, ['2026', '12', '11'], 'mcp', { ...base, id: 'mcp', source: 'mcp' });
    writeRollout(codexHome, ['2026', '12', '11'], 'elsewhere', { ...base, id: 'elsewhere', cwd: path.join(codexHome, 'other') });

    const ids = createRecentCodexSessionLister(cwd, since, codexHome)().map(row => row.id);
    expect(ids.sort((a, b) => a.localeCompare(b))).toEqual(['legacy', 'tui', 'yesterday']);
  });

  it('reads a rollout again once a first line that was still being written grows', () => {
    const codexHome = makeTempDir();
    const cwd = path.join(codexHome, 'repo');
    const payload = { id: 'growing', cwd, timestamp: '2026-12-11T15:00:00.000Z', source: 'vscode' };
    const file = writeRollout(codexHome, ['2026', '12', '11'], 'growing', payload, false);
    const full = JSON.stringify({ type: 'session_meta', payload });
    fs.writeFileSync(file, full.slice(0, 40));
    const list = createRecentCodexSessionLister(cwd, new Date(2026, 11, 11, 9).getTime(), codexHome);

    expect(list()).toEqual([]);
    fs.writeFileSync(file, `${full}\n`);
    expect(list()).toEqual([expect.objectContaining({ id: 'growing', mtime: payload.timestamp, sourcePath: file })]);
  });
});
