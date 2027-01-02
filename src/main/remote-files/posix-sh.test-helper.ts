import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { OUTPUT_MARKER, RemoteShellError, buildShellCommand, type RemoteShell } from './remote-shell';

/** A POSIX `sh`: the system's own, or the one in Git for Windows. */
export function findSh(): string | null {
  const candidates = process.platform === 'win32'
    ? [process.env.ProgramFiles, process.env.ProgramW6432].filter(Boolean).map(dir => path.join(dir!, 'Git', 'bin', 'sh.exe'))
    : ['/bin/sh'];
  return candidates.find(file => fs.existsSync(file)) ?? null;
}

/** The same folder as `sh` itself names it. */
export function posixPath(sh: string, dir: string): string {
  return execFileSync(sh, ['-c', 'cd "$1" && pwd', 'sh', dir]).toString('utf8').trim();
}

/** Runs commands the way a host's login shell would, with `home` as the home folder. */
export function localShell(sh: string, home: string): RemoteShell {
  return {
    run: (script, args, options) => new Promise((resolve, reject) => {
      const child = spawn(sh, ['-c', buildShellCommand(script, args)], { env: { ...process.env, HOME: home } });
      const output: Buffer[] = [];
      child.stdout.on('data', (data: Buffer) => output.push(data));
      child.stdin.on('error', () => { /* the script may stop reading early */ });
      const input = options?.input as Readable | undefined;
      if (input) input.pipe(child.stdin); else child.stdin.end();
      options?.signal?.addEventListener('abort', () => child.stdin.end());
      child.on('close', code => {
        const text = Buffer.concat(output).toString('utf8');
        const at = text.lastIndexOf(`${OUTPUT_MARKER}\n`);
        if (at === -1) reject(new RemoteShellError('The remote command did not finish', code));
        else resolve(text.slice(at + OUTPUT_MARKER.length + 1));
      });
    }),
    isClosed: () => false,
    close: () => { /* one process per command */ },
  };
}
