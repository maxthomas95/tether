import { Readable, type Duplex } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import type { SFTPWrapper } from 'ssh2';
import { loadSsh2 } from '../../transport/ssh2-loader';
import { buildSshConnectConfig } from '../../transport/ssh-connect-config';
import type { SSHConfig } from '../../transport/ssh-transport';
import { createLogger } from '../../logger';
import type { ControlConnection, RemoteExecResult, RemoteFileOps, RemoteProcess } from './control-connection';

const log = createLogger('ssh-control');

type SshClient = InstanceType<typeof import('ssh2').Client>;

/**
 * ssh2-backed control connection for the remote hook agent: a second,
 * dedicated `Client` on the same host config as the PTY transport (same
 * host-key verification, same auth cascade via `buildSshConnectConfig`).
 * The PTY transport itself is never touched — dumb pipe preserved.
 */

/** SFTP status code 2 — SSH_FX_NO_SUCH_FILE. */
const SFTP_NO_SUCH_FILE = 2;

/** sudo (and PAM) refusals, in the wording sudo prints; checked on stderr and then forgotten. */
const AUTH_REFUSED_RE = /Sorry, try again|incorrect password|a password is required|Authentication failure|no tty present|not in the sudoers|is not allowed to run sudo/i;

function isNoSuchFile(err: unknown): boolean {
  return (err as { code?: number })?.code === SFTP_NO_SUCH_FILE;
}

function wrapSftp(sftp: SFTPWrapper): RemoteFileOps {
  // OpenSSH's plain SFTP rename refuses to overwrite; the
  // posix-rename@openssh.com extension (exposed by ssh2 as
  // `ext_openssh_rename`) has overwrite semantics. Fall back to
  // unlink-then-rename for servers without the extension — a narrow
  // non-atomic window we accept only on those servers.
  const extRename = (sftp as unknown as {
    ext_openssh_rename?: (from: string, to: string, cb: (err?: Error) => void) => void;
  }).ext_openssh_rename;

  const plainRename = (from: string, to: string) =>
    new Promise<void>((resolve, reject) => {
      sftp.rename(from, to, (err) => (err ? reject(err) : resolve()));
    });

  return {
    realpath: (p) =>
      new Promise((resolve, reject) => {
        sftp.realpath(p, (err, abs) => (err ? reject(err) : resolve(abs)));
      }),
    readFile: (p) =>
      new Promise((resolve, reject) => {
        sftp.readFile(p, (err, buf) => {
          if (err) {
            if (isNoSuchFile(err)) resolve(null);
            else reject(err);
            return;
          }
          resolve(buf.toString('utf8'));
        });
      }),
    writeFile: (p, data, mode) =>
      new Promise((resolve, reject) => {
        const options = mode !== undefined ? { mode } : {};
        sftp.writeFile(p, Buffer.from(data, 'utf8'), options, (err) => (err ? reject(err) : resolve()));
      }),
    rename: async (from, to) => {
      if (extRename) {
        await new Promise<void>((resolve, reject) => {
          extRename.call(sftp, from, to, (err?: Error) => (err ? reject(err) : resolve()));
        });
        return;
      }
      await new Promise<void>((resolve) => sftp.unlink(to, () => resolve()));
      await plainRename(from, to);
    },
    unlink: (p) =>
      new Promise((resolve) => {
        sftp.unlink(p, () => resolve());
      }),
    chmod: (p, mode) =>
      new Promise((resolve, reject) => {
        sftp.chmod(p, mode, (err) => (err ? reject(err) : resolve()));
      }),
  };
}

export async function connectSshControl(sshConfig: SSHConfig, signal?: AbortSignal): Promise<ControlConnection> {
  const { Client } = loadSsh2();
  const client: SshClient = new Client();
  let verifyError: string | null = null;

  await new Promise<void>((resolve, reject) => {
    const abort = () => { client.destroy(); reject(new Error('Control connection cancelled')); };
    client.once('close', () => {
      signal?.removeEventListener('abort', abort);
      reject(new Error('Control connection closed before ready'));
    });
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    let connectConfig: Record<string, unknown>;
    try {
      connectConfig = buildSshConnectConfig(sshConfig, (reason) => {
        verifyError = reason;
      });
    } catch (err) {
      signal?.removeEventListener('abort', abort);
      client.destroy();
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    client.once('ready', () => resolve());
    // Stays attached: a failed handshake can raise a second error after the first,
    // and ssh2 throws an error nobody listens for as an uncaught exception.
    client.on('error', (err: Error) => {
      client.destroy();
      reject(new Error(verifyError || err.message));
    });
    client.connect(connectConfig as Parameters<SshClient['connect']>[0]);
  });

  log.info('Control connection ready', { host: sshConfig.host });

  const closeCallbacks: Array<() => void> = [];
  let ended = false;
  client.on('close', () => {
    for (const cb of closeCallbacks) {
      try { cb(); } catch { /* close observers never throw upward */ }
    }
  });
  // Post-connect errors surface via 'close'; without a listener ssh2 would
  // throw them as uncaught exceptions.
  client.on('error', (err: Error) => {
    log.warn('Control connection error', { host: sshConfig.host, error: err.message });
  });

  let filesPromise: Promise<RemoteFileOps> | null = null;

  // ssh2 delivers every accepted reverse-forward stream through connection-
  // level events; route by socket path so multiple forwards could coexist.
  const unixHandlers = new Map<string, (stream: Duplex) => void>();
  let tcpHandler: ((stream: Duplex) => void) | null = null;

  type ForwardAccept = () => Duplex;
  type ForwardReject = () => void;
  const evClient = client as unknown as {
    on(event: 'unix connection', cb: (info: { socketPath: string }, accept: ForwardAccept, reject: ForwardReject) => void): void;
    on(event: 'tcp connection', cb: (info: unknown, accept: ForwardAccept, reject: ForwardReject) => void): void;
    openssh_forwardInStreamLocal(socketPath: string, cb: (err?: Error) => void): void;
  };

  evClient.on('unix connection', (info, accept, reject) => {
    const handler = unixHandlers.get(info.socketPath);
    if (!handler) {
      reject();
      return;
    }
    handler(accept());
  });

  evClient.on('tcp connection', (_info, accept, reject) => {
    if (!tcpHandler) {
      reject();
      return;
    }
    tcpHandler(accept());
  });

  return {
    exec: (cmd, options) =>
      new Promise<RemoteExecResult>((resolve, reject) => {
        let channel: import('ssh2').ClientChannel | undefined;
        let settled = false;
        const finish = (error?: Error, result?: RemoteExecResult) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          if (input instanceof Readable) input.destroy();
          if (error) {
            channel?.destroy();
            reject(error);
          } else resolve(result!);
        };
        const { input, signal, timeoutMs = 30_000 } = options ?? {};
        const abort = () => finish(new Error('Remote command cancelled'));
        const timer = timeoutMs > 0 ? setTimeout(() => finish(new Error('Remote command timed out')), timeoutMs) : undefined;
        if (signal?.aborted) { abort(); return; }
        signal?.addEventListener('abort', abort, { once: true });
        client.exec(cmd, (err, stream) => {
          if (settled) { stream?.destroy(); return; }
          if (err) {
            finish(err);
            return;
          }
          channel = stream;
          const stdout: Buffer[] = [];
          const stderr: Buffer[] = [];
          let bytes = 0;
          const append = (d: Buffer, isError: boolean) => {
            bytes += d.length;
            if (bytes > (options?.maxBytes ?? 4 * 1024 * 1024)) {
              finish(new Error('Remote command output exceeded limit'));
              return;
            }
            (isError ? stderr : stdout).push(d);
          };
          stream.on('data', (d: Buffer) => append(d, false));
          stream.stderr.on('data', (d: Buffer) => append(d, true));
          stream.on('close', (code: number | null) => finish(undefined, {
            code, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8'),
          }));
          stream.on('error', (streamErr: Error) => finish(streamErr));
          if (input instanceof Readable) {
            input.on('error', (inputErr: Error) => finish(inputErr));
            input.pipe(stream);
          } else stream.end(input);
        });
      }),

    spawn: (cmd, options) =>
      new Promise<RemoteProcess>((resolve, reject) => {
        client.exec(cmd, (err, stream) => {
          if (err) { reject(err); return; }
          const lineCbs: Array<(line: string) => void> = [];
          const exitCbs: Array<() => void> = [];
          const authCbs: Array<() => void> = [];
          let authRefused = false;
          // Holds a multi-byte character back until the chunk carrying its rest arrives.
          const decoder = new StringDecoder('utf8');
          let buffered = '';
          let done = false;
          const exit = () => {
            if (done) return;
            done = true;
            for (const cb of exitCbs) { try { cb(); } catch { /* observers never throw upward */ } }
          };
          stream.on('data', (d: Buffer) => {
            buffered += decoder.write(d);
            let cut: number;
            while ((cut = buffered.indexOf('\n')) >= 0) {
              const line = buffered.slice(0, cut);
              buffered = buffered.slice(cut + 1);
              for (const cb of lineCbs) { try { cb(line); } catch { /* one bad reply never kills the stream */ } }
            }
            // A remote that never emits a newline must not grow the buffer forever.
            if (buffered.length > (options?.maxLineBytes ?? 4 * 1024 * 1024)) { buffered = ''; stream.destroy(); exit(); }
          });
          // Never retain or log remote stderr; drain it so the channel cannot stall.
          stream.stderr.on('data', (d: Buffer) => {
            if (authRefused || !AUTH_REFUSED_RE.test(d.toString('latin1', 0, 4096))) return;
            authRefused = true;
            for (const cb of authCbs) { try { cb(); } catch { /* observers never throw upward */ } }
          });
          stream.on('close', exit);
          stream.on('error', exit);
          closeCallbacks.push(exit);
          resolve({
            write: data => { try { stream.write(data); } catch { exit(); } },
            onLine: cb => { lineCbs.push(cb); },
            onExit: cb => { if (done) cb(); else exitCbs.push(cb); },
            onAuthFailure: cb => { if (authRefused) cb(); else authCbs.push(cb); },
            kill: () => { try { stream.destroy(); } finally { exit(); } },
          });
        });
      }),

    files: () => {
      filesPromise ??= new Promise<RemoteFileOps>((resolve, reject) => {
        client.sftp((err, sftp) => (err ? reject(err) : resolve(wrapSftp(sftp))));
      });
      return filesPromise;
    },

    forwardUnix: (socketPath, onStream) =>
      new Promise<void>((resolve, reject) => {
        unixHandlers.set(socketPath, onStream);
        evClient.openssh_forwardInStreamLocal(socketPath, (err?: Error) => {
          if (err) {
            unixHandlers.delete(socketPath);
            reject(err);
            return;
          }
          resolve();
        });
      }),

    forwardTcp: (onStream) =>
      new Promise<number>((resolve, reject) => {
        tcpHandler = onStream;
        client.forwardIn('127.0.0.1', 0, (err, port) => {
          if (err) {
            tcpHandler = null;
            reject(err);
            return;
          }
          resolve(port);
        });
      }),

    onClose: (cb) => {
      closeCallbacks.push(cb);
    },

    end: () => {
      if (ended) return;
      ended = true;
      try { client.end(); } catch { /* already down */ }
    },
  };
}
