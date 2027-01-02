import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() } }));

import { GROK_HOOK_EVENTS, installGrokHooks, uninstallGrokHooks } from './grok-hooks-overlay';

const helperPath = 'C:\\Program Files\\Tether\\tether-cli-hook\\index.js';
const nodePath = 'C:\\Program Files\\nodejs\\node.exe';
let grokHome: string;
let file: string;

beforeEach(() => {
  grokHome = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-grok-hooks-'));
  file = path.join(grokHome, 'hooks', 'tether.json');
});
afterEach(() => fs.rmSync(grokHome, { recursive: true, force: true }));

describe('Grok hook file', () => {
  it('starts the helper without a shell, so paths with spaces work', async () => {
    await expect(installGrokHooks({ helperPath, nodePath, grokHome })).resolves.toBe(true);
    const { hooks } = JSON.parse(fs.readFileSync(file, 'utf-8'));
    expect(Object.keys(hooks)).toEqual([...GROK_HOOK_EVENTS]);
    expect(hooks.StopCancelled).toEqual([{ hooks: [{ type: 'command', command: nodePath, args: [helperPath, '--grok'], timeout: 5 }] }]);
    // Grok waits for PreToolUse before every tool call.
    expect(hooks).not.toHaveProperty('PreToolUse');
  });

  it('replaces its own leftover file and removes it on uninstall', async () => {
    await installGrokHooks({ helperPath, grokHome });
    await installGrokHooks({ helperPath, nodePath, grokHome });
    expect(fs.readFileSync(file, 'utf-8')).toContain('node.exe');
    await uninstallGrokHooks({ grokHome });
    expect(fs.existsSync(file)).toBe(false);
    await expect(uninstallGrokHooks({ grokHome })).resolves.toBeUndefined();
  });

  it('never touches a tether.json it did not write', async () => {
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, '{"hooks":{}}');
    await expect(installGrokHooks({ helperPath, grokHome })).resolves.toBe(false);
    await uninstallGrokHooks({ grokHome });
    expect(fs.readFileSync(file, 'utf-8')).toBe('{"hooks":{}}');
  });

  it('does not create a Grok home for someone who has not installed Grok', async () => {
    const missing = path.join(grokHome, 'missing');
    await expect(installGrokHooks({ helperPath, grokHome: missing })).resolves.toBe(false);
    expect(fs.existsSync(missing)).toBe(false);
  });
});
