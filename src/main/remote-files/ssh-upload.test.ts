import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import ssh2 from 'ssh2';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ port: 0 }));
vi.mock('../ssh/host-verifier', () => ({ verifyHost: async () => ({ trust: true }) }));
vi.mock('../transport/ssh2-loader', async () => ({ loadSsh2: () => ssh2Module }));
vi.mock('../db/environment-repo', () => ({ getEnvironment: () => ({ type: 'ssh', config: '{}' }) }));
vi.mock('../ssh/resolve-ssh-config', () => ({
  resolveSshConfig: async () => ({ host: '127.0.0.1', port: fake.port, username: 'u', password: 'test', useAgent: false }),
}));
const ssh2Module = ssh2;

import { listFolders } from './list-folders';
import { findSh, posixPath } from './posix-sh.test-helper';
import { RemoteShells } from './remote-shell';
import { uploadFile } from './upload';

const sh = findSh();

/** A real SSH server whose commands run in a real shell, as on a host. */
describe.skipIf(!sh)('over a real SSH connection', () => {
  let root: string;
  let server: InstanceType<typeof ssh2.Server>;
  let signIns = 0;
  let shells = new RemoteShells();

  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-ssh-'));
    const home = posixPath(sh!, root);
    const { privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048, publicKeyEncoding: { type: 'pkcs1', format: 'pem' }, privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    });
    server = new ssh2.Server({ hostKeys: [privateKey] }, client => {
      client.on('error', () => { /* the client hangs up when it is done */ });
      client.on('authentication', ctx => { ctx.accept(); });
      client.on('ready', () => {
        signIns++;
        client.on('session', accept => {
          accept().on('exec', (acceptExec, _reject, info) => {
            const stream = acceptExec();
            const child = spawn(sh!, ['-c', info.command], { env: { ...process.env, HOME: home } });
            child.stdin.on('error', () => { /* the script may stop reading early */ });
            stream.pipe(child.stdin);
            child.stdout.on('data', (data: Buffer) => stream.write(data));
            stream.on('close', () => child.stdin.end());
            child.on('close', code => {
              try { stream.exit(code ?? 1); stream.end(); } catch { /* already closed by the client */ }
            });
          });
        });
      });
    });
    await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
    fake.port = (server.address() as AddressInfo).port;
  });
  afterEach(() => { shells.dispose(); shells = new RemoteShells(); });
  afterAll(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });

  it('copies a large file intact and reuses the connection for the next ones', async () => {
    const bytes = crypto.randomBytes(6 * 1024 * 1024);
    const file = path.join(root, 'source.bin');
    fs.writeFileSync(file, bytes);
    signIns = 0;
    let last = 0;
    const copied = await shells.use('env', '', shell => uploadFile(shell, {
      folder: '20270101-210455-abc123', name: 'big.bin', size: bytes.length, content: fs.createReadStream(file),
    }, { onProgress: sent => { last = sent; } }));
    expect(copied.endsWith('/.cache/tether/uploads/20270101-210455-abc123/big.bin')).toBe(true);
    expect(last).toBe(bytes.length);
    expect(fs.readFileSync(path.join(root, '.cache/tether/uploads/20270101-210455-abc123/big.bin')).equals(bytes)).toBe(true);
    expect((await shells.use('env', '', shell => listFolders(shell, '~/.cache/tether')))?.folders).toEqual([{ name: 'uploads', isRepo: false }]);
    expect(signIns).toBe(1);
  }, 30_000);

  it('stops in the middle when cancelled, and the connection still works', async () => {
    const controller = new AbortController();
    const endless = new Readable({ read() { setTimeout(() => this.push(Buffer.alloc(64 * 1024)), 5); } });
    const copy = shells.use('env', '', shell => uploadFile(shell, {
      folder: '20270101-210455-def456', name: 'part.bin', size: 1024 ** 3, content: endless,
    }, { signal: controller.signal }));
    setTimeout(() => controller.abort(), 300);
    await expect(copy).rejects.toThrow('Cancelled');
    expect(endless.destroyed).toBe(true);
    expect((await shells.use('env', '', shell => listFolders(shell, '~')))?.folders.map(f => f.name)).toContain('.cache');
    await vi.waitFor(() => expect(fs.readdirSync(path.join(root, '.cache/tether/uploads/20270101-210455-def456'))).toEqual([]), 5_000);
  }, 30_000);
});
