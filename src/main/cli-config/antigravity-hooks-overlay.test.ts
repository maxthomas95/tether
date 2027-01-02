import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn() }) }));

import { ANTIGRAVITY_HOOK_EVENTS, installAntigravityHooks, uninstallAntigravityHooks } from './antigravity-hooks-overlay';

const helperPath = path.join('C:', 'Program Files', 'Tether', 'tether-cli-hook', 'index.js');
const mine = { Stop: [{ type: 'command', command: 'node ./mine.js' }] };
let geminiHome: string;
let file: string;

const read = () => JSON.parse(fs.readFileSync(file, 'utf-8'));
const write = (text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

beforeEach(() => {
  geminiHome = fs.mkdtempSync(path.join(os.tmpdir(), 'tether agy hooks-'));
  file = path.join(geminiHome, 'config', 'hooks.json');
  fs.mkdirSync(path.join(geminiHome, 'antigravity-cli'));
});
afterEach(() => fs.rmSync(geminiHome, { recursive: true, force: true }));

describe('Antigravity hooks', () => {
  it('adds one named entry beside the user’s own and takes only that back', async () => {
    write(JSON.stringify({ mine }));
    await expect(installAntigravityHooks({ helperPath, geminiHome })).resolves.toBe(true);
    await installAntigravityHooks({ helperPath, geminiHome });
    expect(read().mine).toEqual(mine);
    expect(Object.keys(read().tether)).toEqual([...ANTIGRAVITY_HOOK_EVENTS]);
    expect(read().tether.Stop).toHaveLength(1);

    await uninstallAntigravityHooks({ geminiHome });
    expect(read()).toEqual({ mine });
  });

  it('removes the file again when nothing else is in it', async () => {
    await installAntigravityHooks({ helperPath, geminiHome });
    await uninstallAntigravityHooks({ geminiHome });
    expect(fs.existsSync(file)).toBe(false);
    await expect(uninstallAntigravityHooks({ geminiHome })).resolves.toBeUndefined();
  });

  it('writes a command that runs through the platform shell with spaces in both paths', async () => {
    const helper = path.join(geminiHome, 'tether-cli-hook', 'index.js');
    fs.mkdirSync(path.dirname(helper));
    fs.writeFileSync(helper, 'console.log(process.argv[2])');
    await installAntigravityHooks({ helperPath: helper, nodePath: process.execPath, geminiHome });
    // The same shells Antigravity uses.
    const result = spawnSync(read().tether.Stop[0].command, { shell: true, encoding: 'utf-8' });
    expect(result.stdout.trim()).toBe('--antigravity');
  });

  it.each(['{ broken', '[]', JSON.stringify({ tether: mine })])('leaves a file it cannot merge alone: %s', async text => {
    write(text);
    await expect(installAntigravityHooks({ helperPath, geminiHome })).resolves.toBe(false);
    await uninstallAntigravityHooks({ geminiHome });
    expect(fs.readFileSync(file, 'utf-8')).toBe(text);
  });

  it('writes nothing for someone who has not run Antigravity CLI', async () => {
    fs.rmSync(path.join(geminiHome, 'antigravity-cli'), { recursive: true });
    await expect(installAntigravityHooks({ helperPath, geminiHome })).resolves.toBe(false);
    expect(fs.existsSync(file)).toBe(false);
  });
});
