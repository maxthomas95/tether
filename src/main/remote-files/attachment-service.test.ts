import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  temp: '',
  env: null as null | { id: string; type: string },
  uploads: [] as Array<{ workspace: string; folder: string; name: string; size: number; bytes: Buffer }>,
}));

vi.mock('electron', () => ({ app: { getPath: () => fake.temp } }));
vi.mock('../db/environment-repo', () => ({ getEnvironment: () => fake.env }));
vi.mock('./remote-shell', () => ({
  remoteShells: { use: (_id: string, workspace: string, action: (shell: unknown) => unknown) => action({ workspace }) },
}));
vi.mock('./upload', () => ({
  KEEP_DAYS: 7,
  uploadFile: async (shell: { workspace: string }, upload: { folder: string; name: string; size: number; content: AsyncIterable<Buffer> },
    options: { onProgress: (sent: number) => void }) => {
    const chunks: Buffer[] = [];
    for await (const chunk of upload.content) chunks.push(chunk);
    options.onProgress(upload.size + 5);
    fake.uploads.push({ ...upload, workspace: shell.workspace, bytes: Buffer.concat(chunks) });
    return `/home/u/${upload.name}`;
  },
}));

import { deliverAttachment, safeFileName, terminalPath, uploadFolder } from './attachment-service';

const local = { environmentId: null, workingDir: 'C:/repo' };
const remote = { environmentId: 'env', workingDir: 'dev::/work' };

beforeEach(() => {
  fake.temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-attach-'));
  fake.env = null;
  fake.uploads = [];
});
afterEach(() => fs.rmSync(fake.temp, { recursive: true, force: true }));

describe('names and paths', () => {
  it.each([
    ['image.png', 'image.png'],
    ['My report (final).pdf', 'My-report-final-.pdf'],
    ['../../etc/passwd', 'passwd'],
    ['C:\\Users\\me\\a b.txt', 'a-b.txt'],
    ['-rf', 'rf'],
    ['.env', 'env'],
    ['$(whoami);`x`.sh', 'whoami-x-.sh'],
    ['日本語.png', '日本語.png'],
    ['***', 'file'],
    ['', 'file'],
  ])('turns %j into %j', (name, safe) => expect(safeFileName(name)).toBe(safe));

  it('keeps the extension of a long name', () => {
    const name = safeFileName(`${'x'.repeat(300)}.png`);
    expect(name).toHaveLength(80);
    expect(name.endsWith('.png')).toBe(true);
  });

  it('quotes a path only when it needs it', () => {
    expect(terminalPath('C:\\repo\\a.png', 'win32')).toBe('C:\\repo\\a.png');
    expect(terminalPath('C:\\my repo\\a.png', 'win32')).toBe('"C:\\my repo\\a.png"');
    expect(terminalPath('/home/u/a.png', 'remote')).toBe('/home/u/a.png');
    expect(terminalPath("/home/it's me/a.png", 'remote')).toBe(String.raw`'/home/it'\''s me/a.png'`);
  });

  it('names folders by time, so old ones can be told apart', () => {
    expect(uploadFolder(new Date('2027-01-01T21:04:55.123Z'))).toMatch(/^20270101-210455-[0-9a-f]{6}$/);
  });
});

describe('deliverAttachment', () => {
  it('uses a dropped file where it is for a local session', async () => {
    const file = path.join(fake.temp, 'a.txt');
    expect(await deliverAttachment(local, { name: 'a.txt', path: file })).toBe(terminalPath(file));
    expect(fake.uploads).toEqual([]);
  });

  it('saves a pasted picture for a local session, and clears out old ones', async () => {
    const old = path.join(fake.temp, 'tether-uploads', '20260101-000000-aaaaaa');
    fs.mkdirSync(old, { recursive: true });
    fs.utimesSync(old, new Date(0), new Date(0));
    const text = await deliverAttachment(local, { name: 'image.png', data: new Uint8Array([1, 2, 3]) });
    const file = text.replaceAll('"', '').replaceAll("'", '');
    expect(path.basename(file)).toBe('image.png');
    expect([...fs.readFileSync(file)]).toEqual([1, 2, 3]);
    expect(fs.existsSync(old)).toBe(false);
  });

  it('copies a file to an SSH host and reports capped progress', async () => {
    fake.env = { id: 'env', type: 'ssh' };
    const file = path.join(fake.temp, 'my notes.txt');
    fs.writeFileSync(file, 'hello');
    const onProgress = vi.fn();
    expect(await deliverAttachment(remote, { name: 'my notes.txt', path: file }, { onProgress })).toBe('/home/u/my-notes.txt');
    expect(fake.uploads[0]).toMatchObject({ workspace: '', name: 'my-notes.txt', size: 5, bytes: Buffer.from('hello') });
    expect(onProgress).toHaveBeenLastCalledWith(5, 5);
  });

  it('copies pasted bytes and empty files to a Coder workspace', async () => {
    fake.env = { id: 'env', type: 'coder' };
    await deliverAttachment(remote, { name: 'image.png', data: new Uint8Array([9]) });
    const file = path.join(fake.temp, 'empty');
    fs.writeFileSync(file, '');
    await deliverAttachment(remote, { name: 'empty', path: file });
    expect(fake.uploads.map(u => [u.workspace, u.size, u.bytes.length])).toEqual([['dev', 1, 1], ['dev', 0, 0]]);
  });

  it('refuses folders, relative paths and nothing at all', async () => {
    fake.env = { id: 'env', type: 'ssh' };
    await expect(deliverAttachment(remote, { name: 'x' })).rejects.toThrow('nothing to copy');
    await expect(deliverAttachment(remote, { name: 'x', path: 'x' })).rejects.toThrow('no usable path');
    await expect(deliverAttachment(remote, { name: 'x', path: fake.temp })).rejects.toThrow();
  });
});
