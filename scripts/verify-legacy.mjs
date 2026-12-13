// Offline audit of installer/legacy.json.gz against the original published
// installers. Pass a folder of Setup files and an absolute 7-Zip executable.
// No code from a Tether release is executed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import AdmZip from 'adm-zip';
import { readCatalog, releases, sha256 } from './installer-catalog.mjs';

const [, , directory, sevenZip, ...tags] = process.argv;
if (!directory || !sevenZip || !isAbsolute(sevenZip)) {
  throw new Error('Usage: node scripts/verify-legacy.mjs <release-folder> <absolute-7z-path> [tags...]');
}

const inventories = readCatalog();
for (const tag of tags.length ? tags : Object.keys(releases)) {
  assert.ok(Object.hasOwn(releases, tag), 'Unknown release');
  const version = tag.slice(1).split('-')[0];
  const setup = join(directory, 'Tether-' + version + '-Setup.exe');
  assert.equal(sha256(readFileSync(setup)), releases[tag], 'Setup digest mismatch for ' + tag);
  const read = name => execFileSync(sevenZip, ['x', '-so', setup, name], {
    windowsHide: true, maxBuffer: 224 * 1024 * 1024,
  });
  const archive = 'tether-' + version + '-full.nupkg';
  const bytes = read(archive);
  const files = new Map([
    ['packages/' + archive, sha256(bytes)],
    ['packages/RELEASES', sha256(read('RELEASES'))],
  ]);
  const prefix = 'app-' + version + '/';
  for (const file of new AdmZip(bytes).getEntries()) {
    if (file.isDirectory || !file.entryName.startsWith('lib/net45/')) continue;
    const name = decodeURIComponent(file.entryName.slice('lib/net45/'.length));
    const relative = name === 'Tether_ExecutionStub.exe' ? 'Tether.exe' : prefix + name;
    assert.ok(!files.has(relative), 'Duplicate release entry');
    files.set(relative, sha256(file.getData()));
  }
  // The first Squirrel self-update replaces the bootstrapper with this file.
  files.set('Update.exe', files.get(prefix + 'squirrel.exe'));
  assert.deepEqual(files, inventories.get(version));
  console.log('Verified', tag, files.size, 'entries');
}
