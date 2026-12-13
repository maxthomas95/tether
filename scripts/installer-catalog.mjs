import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const releases = JSON.parse(readFileSync(new URL('../installer/releases.json', import.meta.url), 'utf8'));

export function validatePath(name) {
  if (!/^[A-Za-z0-9._@+ /~-]+$/.test(name) || name.split('/').some(part =>
    !part || part.endsWith('.') || part.endsWith(' ') || /^(con|prn|nul|aux|com\d|lpt\d)(\.|$)/i.test(part))) {
    throw new Error('Unsafe installer file name: ' + name);
  }
}

// Hold the only allowed legacy paths in Setup itself. Never trust a manifest
// supplied by an existing installation or use a wildcard to remove a directory.
export function readCatalog() {
  const bytes = readFileSync(new URL('../installer/legacy.json.gz', import.meta.url));
  if (sha256(bytes) !== '8ea120e9fddb648b71d03655877b2c775dfe9634f9184a57170005907ab114c2') {
    throw new Error('Unexpected Squirrel catalog digest');
  }
  return expandCatalog(JSON.parse(gunzipSync(bytes)));
}

export function expandCatalog({ versions, records }) {
  const manifests = new Map();
  for (const [i, version] of versions.entries()) {
    if (!/^\d+\.\d+\.\d+$/.test(version) || manifests.has(version)) throw new Error('Invalid legacy version');
    const files = new Map();
    const seen = new Set();
    for (const [template, digest, mask] of records) {
      if (!(BigInt('0x' + mask) & (1n << BigInt(i)))) continue;
      const name = template.replace('app-VERSION/', 'app-' + version + '/')
        .replace('tether-VERSION-full.nupkg', 'tether-' + version + '-full.nupkg');
      validatePath(name);
      if (!/^[a-f0-9]{64}$/.test(digest) || seen.has(name.toLowerCase())) throw new Error('Invalid file identity');
      seen.add(name.toLowerCase());
      files.set(name, digest);
    }
    const expected = ['Tether.exe', 'Update.exe', 'packages/RELEASES', 'packages/tether-' + version + '-full.nupkg'];
    const prefix = 'app-' + version + '/';
    if (![...expected, prefix + 'Tether.exe', prefix + 'resources/app.asar'].every(name => files.has(name))
      || [...files.keys()].some(name => !expected.includes(name) && !name.startsWith(prefix))) {
      throw new Error('Unexpected legacy layout for ' + version);
    }
    manifests.set(version, files);
  }
  return manifests;
}
