import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Cb = (err?: Error | null, value?: unknown) => void;
const sftpError = (code: number, message = `sftp ${code}`) => Object.assign(new Error(message), { code });

const fake = vi.hoisted(() => ({
  files: new Map<string, string>(),
  calls: [] as string[],
  withExtRename: true,
  sftpOpenError: null as Error | null,
  sftpOpens: 0,
  connectError: null as Error | null,
}));

function makeSftp() {
  const sftp: Record<string, unknown> = {
    realpath: (p: string, cb: Cb) => (p === 'bad' ? cb(sftpError(4)) : cb(null, `/home/u/${p}`)),
    readFile: (p: string, cb: Cb) => {
      if (p === 'denied') return cb(sftpError(3, 'Permission denied'));
      const value = fake.files.get(p);
      return value === undefined ? cb(sftpError(2)) : cb(null, Buffer.from(value, 'utf8'));
    },
    writeFile: (p: string, data: Buffer, options: { mode?: number }, cb: Cb) => {
      fake.calls.push(`write ${p} ${JSON.stringify(options)}`);
      if (p === 'readonly') return cb(sftpError(3));
      fake.files.set(p, data.toString('utf8'));
      return cb(null);
    },
    rename: (from: string, to: string, cb: Cb) => {
      fake.calls.push(`rename ${from} ${to}`);
      if (fake.files.has(to)) return cb(sftpError(4, 'exists'));
      fake.files.set(to, fake.files.get(from)!);
      fake.files.delete(from);
      return cb(null);
    },
    unlink: (p: string, cb: Cb) => {
      fake.calls.push(`unlink ${p}`);
      if (!fake.files.delete(p)) return cb(sftpError(2));
      return cb(null);
    },
    chmod: (p: string, mode: number, cb: Cb) => {
      fake.calls.push(`chmod ${p} ${mode.toString(8)}`);
      return p === 'missing' ? cb(sftpError(2)) : cb(null);
    },
  };
  if (fake.withExtRename) {
    sftp.ext_openssh_rename = (from: string, to: string, cb: Cb) => {
      fake.calls.push(`posix-rename ${from} ${to}`);
      if (!fake.files.has(from)) return cb(sftpError(2));
      fake.files.set(to, fake.files.get(from)!);
      fake.files.delete(from);
      return cb(null);
    };
  }
  return sftp;
}

vi.mock('../../transport/ssh2-loader', () => ({
  loadSsh2: () => ({
    Client: class extends EventEmitter {
      connect() {
        queueMicrotask(() => (fake.connectError ? this.emit('error', fake.connectError) : this.emit('ready')));
      }
      sftp(cb: Cb) {
        fake.sftpOpens += 1;
        queueMicrotask(() => (fake.sftpOpenError ? cb(fake.sftpOpenError) : cb(null, makeSftp())));
      }
      // As in ssh2, 'close' follows the socket closing, never synchronously.
      destroy() { setImmediate(() => this.emit('close')); }
      end() { setImmediate(() => this.emit('close')); }
    },
  }),
}));
vi.mock('../../transport/ssh-connect-config', () => ({
  buildSshConnectConfig: (config: { host: string }, onVerifyFail: (reason: string) => void) => {
    if (config.host === 'invalid') throw new Error('no usable auth');
    if (config.host === 'untrusted') onVerifyFail('Host key mismatch for untrusted');
    return config;
  },
}));
vi.mock('../../logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn() }) }));

import { connectSshControl } from './ssh-control-connection';

const config = { host: 'vm', port: 22, username: 'u' };

beforeEach(() => {
  fake.files.clear();
  fake.calls.length = 0;
  fake.withExtRename = true;
  fake.sftpOpenError = null;
  fake.sftpOpens = 0;
  fake.connectError = null;
});

describe('SSH control SFTP file operations', () => {
  it('opens one SFTP channel and shares it', async () => {
    const connection = await connectSshControl(config);
    const [a, b] = await Promise.all([connection.files(), connection.files()]);
    expect(a).toBe(b);
    expect(fake.sftpOpens).toBe(1);
  });

  it('reads a missing file as null but surfaces other read errors', async () => {
    const files = await (await connectSshControl(config)).files();
    fake.files.set('.claude/settings.json', '{"hooks":{}}');
    await expect(files.readFile('.claude/settings.json')).resolves.toBe('{"hooks":{}}');
    await expect(files.readFile('.claude/absent.json')).resolves.toBeNull();
    await expect(files.readFile('denied')).rejects.toThrow('Permission denied');
  });

  it('writes with the requested mode only when one is given, and reports write failures', async () => {
    const files = await (await connectSshControl(config)).files();
    await files.writeFile('a', 'x', 0o600);
    await files.writeFile('b', 'y');
    expect(fake.calls).toEqual(['write a {"mode":384}', 'write b {}']);
    await expect(files.writeFile('readonly', 'z')).rejects.toThrow('sftp 3');
  });

  it('replaces the target atomically with the OpenSSH rename extension', async () => {
    const files = await (await connectSshControl(config)).files();
    fake.files.set('settings.json', 'old');
    fake.files.set('settings.json.tmp', 'new');
    await files.rename('settings.json.tmp', 'settings.json');
    expect(fake.files.get('settings.json')).toBe('new');
    expect(fake.calls).toEqual(['posix-rename settings.json.tmp settings.json']);
    await expect(files.rename('gone.tmp', 'settings.json')).rejects.toThrow('sftp 2');
  });

  it('falls back to unlink-then-rename on servers without the extension', async () => {
    fake.withExtRename = false;
    const files = await (await connectSshControl(config)).files();
    fake.files.set('settings.json', 'old');
    fake.files.set('settings.json.tmp', 'new');
    await files.rename('settings.json.tmp', 'settings.json');
    expect(fake.files.get('settings.json')).toBe('new');
    expect(fake.calls).toEqual(['unlink settings.json', 'rename settings.json.tmp settings.json']);

    fake.files.set('first.tmp', 'content');
    await files.rename('first.tmp', 'fresh.json');
    expect(fake.files.get('fresh.json')).toBe('content');
  });

  it('ignores unlink of a missing file, and resolves paths and modes', async () => {
    const files = await (await connectSshControl(config)).files();
    await expect(files.unlink('never-existed')).resolves.toBeUndefined();
    await expect(files.realpath('.claude')).resolves.toBe('/home/u/.claude');
    await expect(files.realpath('bad')).rejects.toThrow('sftp 4');
    await files.chmod('hook.sh', 0o755);
    expect(fake.calls).toContain('chmod hook.sh 755');
    await expect(files.chmod('missing', 0o755)).rejects.toThrow('sftp 2');
  });

  it('reports a server that refuses the SFTP subsystem', async () => {
    fake.sftpOpenError = new Error('Unable to start subsystem: sftp');
    const connection = await connectSshControl(config);
    await expect(connection.files()).rejects.toThrow('Unable to start subsystem: sftp');
  });
});

describe('SSH control connection setup', () => {
  it('fails before connecting when the SSH config cannot be built', async () => {
    await expect(connectSshControl({ ...config, host: 'invalid' })).rejects.toThrow('no usable auth');
  });

  it('reports the host-key verification reason instead of the generic handshake error', async () => {
    fake.connectError = new Error('Handshake failed');
    await expect(connectSshControl({ ...config, host: 'untrusted' })).rejects.toThrow('Host key mismatch for untrusted');
    await expect(connectSshControl(config)).rejects.toThrow('Handshake failed');
  });

  it('runs close observers once the connection drops, and ends only once', async () => {
    const connection = await connectSshControl(config);
    const closed = vi.fn();
    connection.onClose(closed);
    connection.onClose(() => { throw new Error('observer bug'); });
    connection.end();
    connection.end();
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    await new Promise(resolve => setImmediate(resolve));
    expect(closed).toHaveBeenCalledTimes(1);
  });
});
