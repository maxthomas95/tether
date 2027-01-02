import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../cli-config/remote/ssh-control-connection', () => ({ connectSshControl: vi.fn() }));
vi.mock('../db/environment-repo', () => ({ getEnvironment: vi.fn() }));
vi.mock('../ssh/resolve-ssh-config', () => ({ resolveSshConfig: vi.fn() }));

import { listFolders } from './list-folders';
import { findSh, localShell, posixPath } from './posix-sh.test-helper';
import { uploadFile } from './upload';
import type { RemoteShell } from './remote-shell';

const sh = findSh();

// The scripts are run for real: their quoting is most of what can go wrong.
describe.skipIf(!sh)('remote scripts', () => {
  let root: string;
  let home: string;
  let shell: RemoteShell;
  const uploads = () => path.join(root, '.cache', 'tether', 'uploads');

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "tether it's "));
    home = posixPath(sh!, root);
    shell = localShell(sh!, home);
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('copies bytes exactly and returns the absolute path', async () => {
    const bytes = Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 31) % 256));
    const progress: number[] = [];
    const copied = await uploadFile(shell, {
      folder: '20270101-210455-abc123', name: 'schéma.png', size: bytes.length, content: Readable.from([bytes.subarray(0, 100_000), bytes.subarray(100_000)]),
    }, { onProgress: sent => progress.push(sent) });
    expect(copied).toBe(`${home}/.cache/tether/uploads/20270101-210455-abc123/schéma.png`);
    expect(fs.readFileSync(path.join(uploads(), '20270101-210455-abc123', 'schéma.png')).equals(bytes)).toBe(true);
    expect(progress).toEqual([100_000, 300_000]);
  });

  it('copies an empty file', async () => {
    const copied = await uploadFile(shell, { folder: '20270101-210455-abc123', name: 'empty.txt', size: 0, content: Readable.from([]) });
    expect(copied.endsWith('/empty.txt')).toBe(true);
  });

  it('leaves nothing behind when the file is cut short or cancelled', async () => {
    const upload = (content: Readable, signal?: AbortSignal) =>
      uploadFile(shell, { folder: '20270101-210455-abc123', name: 'a.bin', size: 1000, content }, { signal });
    await expect(upload(Readable.from([Buffer.alloc(10)]))).rejects.toThrow('did not arrive complete');
    const controller = new AbortController();
    const waiting = new Readable({ read() { /* never ends by itself */ } });
    waiting.push(Buffer.alloc(10));
    setTimeout(() => controller.abort(), 200);
    await expect(upload(waiting, controller.signal)).rejects.toThrow('Cancelled');
    expect(fs.readdirSync(path.join(uploads(), '20270101-210455-abc123'))).toEqual([]);
  });

  it('removes only its own copies, and only old ones', async () => {
    const old = new Date(Date.now() - 9 * 24 * 60 * 60 * 1000);
    for (const [name, time] of [['20261201-100000-aaaaaa', old], ['20261231-100000-bbbbbb', new Date()], ['keep-me', old]] as const) {
      const folder = path.join(uploads(), name);
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, 'x'), 'x');
      fs.utimesSync(folder, time, time);
    }
    await uploadFile(shell, { folder: '20270101-210455-abc123', name: 'a', size: 1, content: Readable.from([Buffer.from('a')]) });
    expect(fs.readdirSync(uploads()).sort()).toEqual(['20261231-100000-bbbbbb', '20270101-210455-abc123', 'keep-me']);
  });

  it('lists folders with odd names, and marks repositories', async () => {
    for (const dir of ['repos/tether/.git', 'repos/a b', "repos/it's $HOME", 'repos/.hidden', 'repos/part 10', 'repos/part 9']) {
      fs.mkdirSync(path.join(root, dir), { recursive: true });
    }
    fs.writeFileSync(path.join(root, 'repos', 'file.txt'), '');
    const listing = await listFolders(shell, '~/repos');
    expect(listing).toEqual({
      home,
      path: `${home}/repos`,
      folders: [
        { name: '.hidden', isRepo: false },
        { name: 'a b', isRepo: false },
        { name: "it's $HOME", isRepo: false },
        { name: 'part 9', isRepo: false },
        { name: 'part 10', isRepo: false },
        { name: 'tether', isRepo: true },
      ],
    });
    expect((await listFolders(shell, `${home}/repos/it's $HOME`))?.folders).toEqual([]);
    expect((await listFolders(shell, ''))?.path).toBe(home);
  });

  it('says so when a folder is not there, and refuses a relative path', async () => {
    expect(await listFolders(shell, '~/nope')).toBeNull();
    await expect(listFolders(shell, 'repos')).rejects.toThrow('Start the path with / or ~');
    await expect(listFolders(shell, '-rf')).rejects.toThrow('Start the path with / or ~');
  });
});
