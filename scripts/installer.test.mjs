import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { expandCatalog, readCatalog, releases, validatePath } from './installer-catalog.mjs';

test('the embedded inventory covers the reviewed Windows releases and only their own versions', () => {
  const inventories = readCatalog();
  assert.deepEqual([...inventories.keys()], Object.keys(releases).map(tag => tag.slice(1).split('-')[0]));
  assert.equal(inventories.size, 30);
  for (const [version, files] of inventories) {
    assert.equal(files.get('Update.exe'), files.get('app-' + version + '/squirrel.exe'));
    assert.ok(files.has('app-' + version + '/resources/app.asar'));
    assert.ok(!files.has('data.json'));
  }
  assert.equal(inventories.get('0.8.1').size, 508);
  assert.equal(inventories.get('0.7.0').size, 4309);
});

test('manifest paths cannot address another directory, a link target, stream, device or wildcard', () => {
  for (const path of ['../profile', 'app/../../escape', 'C:/path', '/root', '\\\\share', 'dir\\escape',
    'app.exe:stream', 'file.', 'data/CON.txt', 'folder /x', 'x//y', 'app/*', 'x\ny']) {
    assert.throws(() => validatePath(path), /Unsafe/);
  }
});

test('duplicate, unknown, cross-version and incomplete identities are refused', () => {
  const entry = name => [name, 'a'.repeat(64), '1'];
  const expand = (...names) => expandCatalog({ versions: ['0.8.1'], records: names.map(entry) });
  assert.throws(() => expand('Tether.exe', 'TETHER.EXE'), /Invalid file identity/);
  assert.throws(() => expand('app-0.8.0/Tether.exe'), /Unexpected legacy layout/);
  assert.throws(() => expand('data.json'), /Unexpected legacy layout/);
  assert.throws(() => expandCatalog({ versions: ['../'], records: [] }), /Invalid legacy version/);
});

test('setup never runs a legacy command or recursively deletes a destination', () => {
  const script = ['Tether', 'paths', 'legacy'].map(name =>
    readFileSync(new URL('../installer/' + name + '.iss', import.meta.url), 'utf8')).join('\n');
  assert.doesNotMatch(script, /DelTree\(|\[UninstallDelete\]|\[InstallDelete\]|taskkill/i);
  assert.match(script, /PrivilegesRequired=lowest/);
  assert.match(script, /CloseApplications=no/);
  assert.match(script, /CheckDigest\(Name, Line\);\s+if not DeleteFile\(Name\)/);
  assert.match(script, /--tether-setup-check "--user-data-dir=/);
  assert.equal(script.match(/\bExec\(/g)?.length, 1);
});

test('the Tether that setup launches can still follow user-made junctions', () => {
  // A per-user Setup passes Redirection Guard to every process it starts,
  // including the Finish-page launch, and from there to every terminal.
  const setup = readFileSync(new URL('../installer/Tether.iss', import.meta.url), 'utf8');
  assert.match(setup, /^RedirectionGuard=no\r?$/m);
});

test('taskbar pins move to the new copy before the old launcher is removed', () => {
  const setup = readFileSync(new URL('../installer/Tether.iss', import.meta.url), 'utf8');
  assert.match(setup, /ssPostInstall then begin\s+RepairPins\(ExpandConstant\('\{app\}'\), LegacyVersion\);\s+RetireLegacy;/);
});
