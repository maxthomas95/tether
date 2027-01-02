import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() } }));

import { getGrokHome, grokTranscriptExists, listGrokTranscripts } from './transcripts';

const ID = '11111111-2222-4333-8444-555555555555';
const OTHER = '22222222-2222-4333-8444-555555555555';
let home: string;
let repo: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-grok-'));
  repo = path.join(home, 'repo');
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

/** The shape Grok Build 2.0.31 writes. */
function writeSession(id: string, meta: Record<string, unknown> = {}) {
  const dir = path.join(home, 'agent-host', 'sessions', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
    schemaVersion: 1, sessionId: id, origin: 'host-native', createdAtMs: 1000, updatedAtMs: 2000,
    title: 'say hi', isArchived: false, workspacePaths: [repo], ...meta,
  }));
  return dir;
}

function writeLegacySession(id: string, groupName: string, cwdFile?: string) {
  const group = path.join(home, 'sessions', groupName);
  fs.mkdirSync(path.join(group, id), { recursive: true });
  if (cwdFile) fs.writeFileSync(path.join(group, '.cwd'), cwdFile);
  fs.writeFileSync(path.join(group, id, 'summary.json'), JSON.stringify({ session_summary: 'older chat', updated_at: '2026-09-01T00:00:00Z' }));
}

describe('Grok conversations', () => {
  it('lists the folder’s conversations newest first', () => {
    const dir = writeSession(ID, { title: 'first\n  chat' });
    writeSession(OTHER, { title: 'second chat', updatedAtMs: 5000 });
    writeSession('33333333-2222-4333-8444-555555555555', { workspacePaths: [path.join(home, 'elsewhere')] });
    expect(listGrokTranscripts(repo, 50, home)).toEqual([
      expect.objectContaining({ id: OTHER, preview: 'second chat', cliTool: 'grok' }),
      { id: ID, preview: 'first chat', mtime: new Date(2000).toISOString(), cliTool: 'grok', sourcePath: dir },
    ]);
    expect(listGrokTranscripts(repo, 1, home)).toHaveLength(1);
  });

  it('skips conversations with nothing in them, archived ones and unreadable files', () => {
    writeSession(ID, { title: undefined });
    writeSession(OTHER, { isArchived: true });
    fs.writeFileSync(path.join(writeSession('33333333-2222-4333-8444-555555555555'), 'meta.json'), '{oops');
    expect(listGrokTranscripts(repo, 50, home)).toEqual([]);
    expect(grokTranscriptExists(repo, ID, home)).toBe(false);
    expect(grokTranscriptExists(repo, OTHER, home)).toBe(true);
  });

  it.each([
    ['an encoded folder name', (): string => encodeURIComponent(repo), undefined],
    ['a .cwd file', (): string => 'long-path-abc123', (): string => repo],
  ] as const)('reads the 1.x layout from %s', (_label, groupName, cwdFile) => {
    writeLegacySession(ID, groupName(), cwdFile?.());
    expect(listGrokTranscripts(repo, 50, home)).toEqual([expect.objectContaining({ id: ID, preview: 'older chat' })]);
    expect(grokTranscriptExists(repo, ID, home)).toBe(true);
    expect(grokTranscriptExists(path.join(home, 'elsewhere'), ID, home)).toBe(false);
  });

  it('only resumes a full id saved for the same folder', () => {
    writeSession(ID);
    expect(grokTranscriptExists(repo, ID, home)).toBe(true);
    expect(grokTranscriptExists(path.join(home, 'elsewhere'), ID, home)).toBe(false);
    expect(grokTranscriptExists(repo, OTHER, home)).toBe(false);
    expect(grokTranscriptExists(repo, `../sessions/${ID}`, home)).toBe(false);
    expect(grokTranscriptExists(repo, 'say hi', home)).toBe(false);
  });

  it('uses GROK_HOME from the launch environment', () => {
    expect(getGrokHome({ GROK_HOME: home })).toBe(home);
  });
});
