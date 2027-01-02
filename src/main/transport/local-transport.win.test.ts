import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import * as nodePty from 'node-pty';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./pty-loader', () => ({ loadPty: () => nodePty }));

import { LocalTransport } from './local-transport';
import { baseTransportOptions } from './transport-test-utils.test-helper';

// Ends ten shells at the same moment, four times over. It runs in its own
// process because a regression is a native crash, not an exception.
const END_TOGETHER = `
const pty = require(process.argv[1]);
(async () => {
  for (let round = 0; round < 4; round++) {
    const shells = await Promise.all(Array.from({ length: 10 }, () => new Promise(resolve => {
      const shell = pty.spawn(process.env.ComSpec, ['/d', '/q'], { useConptyDll: true });
      const first = shell.onData(() => { first.dispose(); resolve(shell); });
    })));
    const exits = shells.map(shell => new Promise(resolve => shell.onExit(resolve)));
    shells.forEach(shell => shell.kill());
    await Promise.all(exits);
  }
  process.exit(0);
})();
`;

describe.skipIf(process.platform !== 'win32')('local sessions on real Windows PTYs', () => {
  let transport: LocalTransport | null = null;
  afterEach(() => transport?.dispose());

  const start = (script: string, workingDir = os.tmpdir()) => {
    transport = new LocalTransport();
    return transport.start(baseTransportOptions(workingDir, {
      command: { file: process.execPath, args: ['-e', script] },
    }));
  };

  it('rejects a launch in a folder that does not exist', async () => {
    await expect(start('0', path.join(os.tmpdir(), 'tether-no-such-folder')))
      .rejects.toThrow(/Cannot create process/);
  }, 20_000);

  it('starts a program that prints nothing', async () => {
    await start('setTimeout(() => {}, 60_000)');
    expect(transport!.connected).toBe(true);
  }, 20_000);

  it('survives many sessions ending at the same time', async () => {
    await promisify(execFile)(process.execPath, ['-e', END_TOGETHER, require.resolve('node-pty')]);
  }, 90_000);
});
