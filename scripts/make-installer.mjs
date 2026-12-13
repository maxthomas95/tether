import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { readCatalog, sha256, validatePath } from './installer-catalog.mjs';

const run = (exe, args) => execFileSync(exe, args, { windowsHide: true, stdio: 'inherit' });

async function compiler(scratch) {
  // Install the pinned compiler in portable mode only for this build.
  const name = 'innosetup-7.1.1-x64.exe';
  const url = 'https://github.com/jrsoftware/issrc/releases/download/is-7_1_1/' + name;
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error('Inno Setup download failed: ' + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (sha256(bytes) !== '8a5a6711c3766a6e5fb74f280ba0e3551e719ce94538d901fdbd1f8f9920b3f0') {
    throw new Error('Inno Setup compiler download failed SHA-256 verification');
  }
  const installer = join(scratch, name);
  writeFileSync(installer, bytes, { flag: 'wx' });
  const target = join(scratch, 'compiler');
  run(installer, ['/PORTABLE=1', '/CURRENTUSER', '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-', '/DIR=' + target]);
  return join(target, 'ISCC.exe');
}

function payload(root) {
  const files = new Map();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    if (!entry.isFile()) throw new Error('Unexpected link in packaged application');
    const full = join(entry.parentPath, entry.name);
    const name = relative(root, full).split(sep).join('/');
    validatePath(name);
    files.set(name, sha256(readFileSync(full)));
  }
  return files;
}

function writeManifest(dir, name, files) {
  const lines = [...files].map(([file, digest]) => digest + ' ' + file.replaceAll('/', '\\'));
  writeFileSync(join(dir, name + '.txt'), lines.join('\r\n') + '\r\n', 'ascii');
}

async function makeSetup() {
  const root = resolve('out', 'Tether-win32-x64');
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid installer version');
  run(process.execPath, ['scripts/verify-package.mjs']);
  const manifests = readCatalog();
  const scratch = mkdtempSync(join(tmpdir(), 'tether-inno-'));
  try {
    const dir = join(scratch, 'manifests');
    mkdirSync(dir);
    for (const [legacy, files] of manifests) writeManifest(dir, 'legacy-' + legacy, files);
    writeManifest(dir, 'payload', payload(root));
    writeFileSync(join(scratch, 'installed.txt'), 'Tether Windows setup ' + version + '\r\n');
    run(await compiler(scratch), [
      '/Qp', '/DVersion=' + version, '/DScratch=' + scratch, '/DPackage=' + root,
      '/DLegacyVersions=|' + [...manifests.keys()].join('|') + '|', resolve('installer', 'Tether.iss'),
    ]);
  } finally {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (process.platform === 'win32') await makeSetup();
