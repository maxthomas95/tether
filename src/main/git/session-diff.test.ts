import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { captureLocalHeadCommit, readLocalSessionDiff, splitUnifiedDiffByFile } from './session-diff';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
}

function initTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-session-diff-'));
  dirs.push(dir);
  git(dir, 'init');
  git(dir, 'config', 'user.email', 'test@tether.local');
  git(dir, 'config', 'user.name', 'Tether Test');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'line 1\nline 2\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-m', 'initial');
  return dir;
}

describe('session-diff', () => {
  it('tracks both commits since launch and uncommitted working tree edits', async () => {
    const dir = initTempRepo();
    const base = await captureLocalHeadCommit(dir);
    expect(base).toMatch(/^[0-9a-f]{40}$/);

    // Make a commit after launch
    fs.writeFileSync(path.join(dir, 'a.txt'), 'line 1\nline 2 updated\nline 3\n');
    git(dir, 'add', 'a.txt');
    git(dir, 'commit', '-m', 'second');

    // Add an untracked file in the working tree
    fs.writeFileSync(path.join(dir, 'notes.md'), '# hello\nworld\n');

    const sinceLaunch = await readLocalSessionDiff(dir, 'since-launch', base);
    expect(sinceLaunch.isRepo).toBe(true);
    expect(sinceLaunch.commitsSinceLaunch).toBe(1);
    expect(sinceLaunch.files.map(f => f.path)).toEqual(['a.txt', 'notes.md']);
    expect(sinceLaunch.files[0]).toMatchObject({ path: 'a.txt', additions: 2, deletions: 1 });
    expect(sinceLaunch.files[1]).toMatchObject({ path: 'notes.md', status: '?', additions: 3 });

    const workingOnly = await readLocalSessionDiff(dir, 'working', base);
    expect(workingOnly.commitsSinceLaunch).toBe(0);
    expect(workingOnly.files.map(f => f.path)).toEqual(['notes.md']);
  });

  it('splits multi-file unified diffs cleanly', () => {
    const map = splitUnifiedDiffByFile([
      'diff --git a/src/one.ts b/src/one.ts',
      '@@ -1 +1 @@',
      '-old',
      '+new',
      'diff --git a/src/two.ts b/src/two.ts',
      '@@ -1 +1 @@',
      '-a',
      '+b',
    ].join('\n'));
    expect([...map.keys()]).toEqual(['src/one.ts', 'src/two.ts']);
    expect(map.get('src/one.ts')).toContain('+new');
  });
});
