import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() } }));

import { encodeCwdForClaude, listTranscripts, readTranscriptCwd, scanAllTranscripts } from './transcripts';

const ID = (n: number) => `0000000${n}-aaaa-bbbb-cccc-dddddddddddd`;
const CWD = path.join(os.tmpdir(), 'work', 'app');

let home: string;
function write(project: string, name: string, lines: unknown[] | string, mtimeSeconds?: number) {
  const dir = path.join(home, 'projects', project);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof lines === 'string' ? lines : lines.map(l => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n'));
  if (mtimeSeconds !== undefined) fs.utimesSync(file, mtimeSeconds, mtimeSeconds);
  return file;
}
const user = (content: unknown) => ({ type: 'user', message: { role: 'user', content } });

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-claude-list-'));
  process.env.CLAUDE_CONFIG_DIR = home;
});
afterEach(() => {
  delete process.env.CLAUDE_CONFIG_DIR;
  fs.rmSync(home, { recursive: true, force: true });
});

describe('listTranscripts', () => {
  const project = () => encodeCwdForClaude(CWD);

  it('lists conversations newest first with the first typed prompt as preview', () => {
    write(project(), `${ID(1)}.jsonl`, [{ type: 'summary' }, user([{ type: 'tool_result' }]), user('   '), 'not json', '{broken', user('  fix the login bug  '), user('second prompt')], 1_000);
    write(project(), `${ID(2)}.jsonl`, [user('x'.repeat(250))], 2_000);
    write(project(), `${ID(3)}.jsonl`, [user([{ type: 'text' }])], 3_000);

    const rows = listTranscripts(CWD);
    expect(rows.map(r => r.id)).toEqual([ID(3), ID(2), ID(1)]);
    expect(rows[2]).toMatchObject({ preview: 'fix the login bug', cliTool: 'claude', mtime: new Date(1_000_000).toISOString() });
    expect(rows[2].sourcePath).toBe(path.join(home, 'projects', project(), `${ID(1)}.jsonl`));
    expect(rows[1].preview).toBe(`${'x'.repeat(200)}…`);
    expect(rows[0].preview).toBe('');
  });

  it('skips non-transcript entries and honours the limit', () => {
    write(project(), `${ID(1)}.jsonl`, [user('a')], 1_000);
    write(project(), `${ID(2)}.jsonl`, [user('b')], 2_000);
    write(project(), 'notes.jsonl', [user('stray')]);
    write(project(), `${ID(4)}.txt`, 'other');
    fs.mkdirSync(path.join(home, 'projects', project(), `${ID(5)}.jsonl`));
    expect(listTranscripts(CWD).map(r => r.id)).toEqual([ID(2), ID(1)]);
    expect(listTranscripts(CWD, 1).map(r => r.id)).toEqual([ID(2)]);
  });

  it('returns nothing for a directory with no transcripts or an invalid cwd', () => {
    expect(listTranscripts(CWD)).toEqual([]);
    expect(listTranscripts('..')).toEqual([]);
  });

  it('shows an empty preview for an unreadable transcript', () => {
    const file = write(project(), `${ID(1)}.jsonl`, [user('hidden')]);
    const open = vi.spyOn(fs, 'openSync').mockImplementation(() => { throw new Error('EACCES'); });
    try {
      expect(listTranscripts(CWD)).toMatchObject([{ id: ID(1), preview: '' }]);
      expect(readTranscriptCwd(file)).toBeNull();
    } finally {
      open.mockRestore();
    }
  });
});

describe('scanAllTranscripts', () => {
  it('finds every transcript across project folders without reading contents', () => {
    const a = write('C--repo-a', `${ID(1)}.jsonl`, 'abc', 1_000);
    write('C--repo-b', `${ID(2)}.jsonl`, '', 2_000);
    write('C--repo-b', 'stray.jsonl', '');
    write('C--repo-b', `${ID(3)}.json`, '');
    fs.writeFileSync(path.join(home, 'projects', 'loose-file.jsonl'), '');

    const rows = scanAllTranscripts().sort((x, y) => x.sessionId.localeCompare(y.sessionId));
    expect(rows).toEqual([
      { filePath: a, projectDirName: 'C--repo-a', sessionId: ID(1), size: 3, mtimeMs: 1_000_000 },
      expect.objectContaining({ projectDirName: 'C--repo-b', sessionId: ID(2), size: 0 }),
    ]);
  });

  it('returns nothing when Claude has no projects folder', () => {
    expect(scanAllTranscripts()).toEqual([]);
  });

  it('skips project folders and files that cannot be read', () => {
    write('C--repo-a', `${ID(1)}.jsonl`, 'x');
    write('C--repo-b', `${ID(2)}.jsonl`, 'y');
    const realReaddir = fs.readdirSync;
    const realStat = fs.statSync;
    const readdir = vi.spyOn(fs, 'readdirSync').mockImplementation(((dir: fs.PathLike, opts?: unknown) => {
      if (String(dir).endsWith('C--repo-a')) throw new Error('EACCES');
      return (realReaddir as (d: fs.PathLike, o?: unknown) => unknown)(dir, opts);
    }) as typeof fs.readdirSync);
    const stat = vi.spyOn(fs, 'statSync').mockImplementation(((file: fs.PathLike, opts?: unknown) => {
      if (String(file).includes(ID(2))) throw new Error('ENOENT');
      return (realStat as (f: fs.PathLike, o?: unknown) => unknown)(file, opts);
    }) as typeof fs.statSync);
    try {
      expect(scanAllTranscripts()).toEqual([]);
      expect(listTranscripts('C:/repo/b')).toEqual([]);
    } finally {
      readdir.mockRestore();
      stat.mockRestore();
    }
  });
});
