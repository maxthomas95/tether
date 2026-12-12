import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hasChangelogPlaceholders, localBranchExists, parseSha256Sums, verifySha256Sums } from './release.mjs';

test('checks exact local release refs across platforms and distinguishes Git errors', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'tether branch test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  const branch = 'release/v0.8.0-beta.1';
  assert.throws(() => localBranchExists(branch, join(cwd, 'missing')));
  git('init', '-q');
  git('-c', 'user.name=Tether', '-c', 'user.email=test@example.invalid', 'commit', '--no-gpg-sign', '--allow-empty', '-m', 'fixture');
  git('tag', branch);
  assert.equal(localBranchExists(branch, cwd), false);
  git('branch', branch);
  assert.equal(localBranchExists(branch, cwd), true);
});

const shaA = 'a'.repeat(64);
const shaB = 'b'.repeat(64);

test('parses SHA256SUMS with CRLF line endings', () => {
  const checksums = parseSha256Sums(`${shaA}  Tether-1.2.3-Setup.exe\r\n${shaB}  Tether-1.2.3-portable.zip\r\n`);
  assert.deepEqual([...checksums], [
    ['Tether-1.2.3-Setup.exe', shaA],
    ['Tether-1.2.3-portable.zip', shaB],
  ]);
});

test('rejects malformed or duplicate SHA256SUMS entries', () => {
  assert.throws(() => parseSha256Sums('not a checksum\n'), /line 1 is invalid/);
  assert.throws(() => parseSha256Sums(`${shaA}  duplicate.exe\n${shaB}  duplicate.exe\n`), /more than once/);
});

test('verifies every listed SHA256SUMS file', t => {
  const directory = mkdtempSync(join(tmpdir(), 'tether-release-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, 'asset.bin'), 'release artifact');
  const sha = '133cfccb5b503cf4040c95f3dfad56d07c1574283a1e39066b594f6ee33711ba';
  assert.equal(verifySha256Sums(directory, `${sha}  asset.bin\n`).get('asset.bin'), sha);
  assert.throws(() => verifySha256Sums(directory, `${shaA}  asset.bin\n`), /SHA256 mismatch/);
  assert.throws(() => verifySha256Sums(directory, `${sha}  missing.bin\n`), /file is missing/);
});

test('detects placeholders only in the new release section', () => {
  const changelog = [
    '# Changelog',
    '',
    '## [1.2.3] — today',
    '',
    '### New Features',
    '- _(fill in)_',
    '',
    '## [1.2.2] — yesterday',
    '',
    '- _(fill in)_',
  ].join('\r\n');
  assert.equal(hasChangelogPlaceholders(changelog, '1.2.3'), true);
  assert.equal(hasChangelogPlaceholders(changelog, '1.2.2'), true);
  assert.equal(hasChangelogPlaceholders(changelog.replace('## [1.2.3] — today\r\n\r\n### New Features\r\n- _(fill in)_', '## [1.2.3] — today\r\n\r\n### New Features\r\n- Completed release note'), '1.2.3'), false);
});
