import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn() }) }));

import { detectNewAntigravitySession, releaseAntigravitySessionClaim } from './session-watcher';
import { antigravityTranscriptExists, listAntigravityTranscripts } from './transcripts';

const id = (n: number) => `${n}1111111-2222-4333-8444-555555555555`;
let home: string;
let cwd: string;

interface Row { id: string; title?: string; preview?: string; folder?: string; modified?: string; steps?: number; parent?: string; file?: boolean }

/** The columns Tether reads, as 1.6.7 creates them. */
function save(...rows: Row[]) {
  const db = new DatabaseSync(path.join(home, 'conversation_summaries.db'));
  db.exec(`CREATE TABLE IF NOT EXISTS conversation_summaries (conversation_id text, title text NOT NULL DEFAULT "", preview text NOT NULL DEFAULT "",
    step_count integer NOT NULL DEFAULT 0, last_modified_time datetime NOT NULL, workspace_uris text NOT NULL,
    parent_conversation_id text NOT NULL DEFAULT "", PRIMARY KEY (conversation_id))`);
  for (const row of rows) {
    db.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      row.id, row.title ?? '', row.preview ?? '', row.steps ?? 2, row.modified ?? '2027-01-02 03:24:30.9575503+00:00',
      JSON.stringify([pathToFileURL(row.folder ?? cwd).href]), row.parent ?? '');
    if (row.file !== false) fs.writeFileSync(path.join(home, 'conversations', `${row.id}.db`), '');
  }
  db.close();
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-agy-'));
  cwd = path.join(home, 'my project');
  fs.mkdirSync(path.join(home, 'conversations'));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe('Antigravity conversations', () => {
  it('lists the folder’s conversations, newest first, by title or first prompt', () => {
    save(
      { id: id(1), preview: 'first\n prompt' },
      { id: id(2), title: 'Named', preview: 'other', modified: '2027-01-02 05:00:00+00:00' },
      { id: id(3), preview: 'elsewhere', folder: path.join(home, 'other') },
    );
    expect(listAntigravityTranscripts(cwd, 50, home)).toEqual([
      { id: id(2), mtime: '2027-01-02T05:00:00.000Z', preview: 'Named', cliTool: 'antigravity', sourcePath: path.join(home, 'conversations', `${id(2)}.db`) },
      expect.objectContaining({ id: id(1), mtime: '2027-01-02T03:24:30.957Z', preview: 'first prompt' }),
    ]);
    expect(listAntigravityTranscripts(cwd, 1, home)).toHaveLength(1);
  });

  it('leaves out subagents, unfinished entries and deleted conversations', () => {
    save({ id: id(1), parent: id(9) }, { id: id(2), steps: 0 }, { id: id(3), file: false });
    expect(listAntigravityTranscripts(cwd, 50, home)).toEqual([]);
  });

  it('has no history when the index is missing or unreadable', () => {
    expect(listAntigravityTranscripts(cwd, 50, home)).toEqual([]);
    fs.writeFileSync(path.join(home, 'conversation_summaries.db'), 'not a database');
    expect(listAntigravityTranscripts(cwd, 50, home)).toEqual([]);
  });

  it('checks a saved id against the conversation files only', () => {
    save({ id: id(1), folder: path.join(home, 'other') });
    expect(antigravityTranscriptExists(id(1), home)).toBe(true);
    expect(antigravityTranscriptExists(id(2), home)).toBe(false);
    fs.writeFileSync(path.join(home, 'outside.db'), '');
    expect(antigravityTranscriptExists('../outside', home)).toBe(false);
  });
});

describe('Antigravity id detection without hooks', () => {
  it('takes the next new conversation in the folder, once', async () => {
    save({ id: id(1) });
    const first = detectNewAntigravitySession({ workingDir: cwd, pollIntervalMs: 5, home });
    save({ id: id(2), folder: path.join(home, 'other') }, { id: id(3) });
    await expect(first.promise).resolves.toBe(id(3));

    const second = detectNewAntigravitySession({ workingDir: cwd, pollIntervalMs: 5, home });
    second.finalCheck();
    await expect(second.promise).resolves.toBeNull();
    releaseAntigravitySessionClaim(id(3));
  });
});
