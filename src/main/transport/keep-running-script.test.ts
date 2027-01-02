import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findSh, posixPath } from '../remote-files/posix-sh.test-helper';
import { STOP_SCRIPT } from '../session/keep-running';
import { buildRemoteLaunchCommand, type RemoteKeepRunning } from './posix-shell';

const sh = findSh();
const SESSION_ID = '0a7ad6f4-13a4-47d9-a958-09a8c5a7b83c';
const OTHER_ID = 'afcf6006-be08-40a4-b6c2-273ca20f08a3';

/** Stands in for the Claude CLI: `jobs` holds its background sessions, `calls` what it was asked. */
const FAKE_CLAUDE = `#!/bin/sh
printf '%s|' "$@" >> "$HOME/calls"; printf '\\n' >> "$HOME/calls"
case $1 in
  agents) printf '[\\n'; while read -r id sid; do printf '  {\\n    "id": "%s",\\n    "kind": "background",\\n    "sessionId": "%s"\\n  },\\n' "$id" "$sid"; done < "$HOME/jobs"; printf '  { "kind": "interactive" }\\n]\\n' ;;
  attach) printf 'ATTACHED %s\\n' "$2" ;;
  stop) grep -q "^$2 " "$HOME/jobs" || { echo "No session matching '$2'" >&2; exit 1; } ;;
  --bg)
    [ ! -f "$HOME/refuse" ] || { cat "$HOME/refuse" >&2; exit 1; }
    echo '0a7ad6f4 ${SESSION_ID}' >> "$HOME/jobs"
    printf 'Starting background service…\\nbackgrounded · 0a7ad6f4 · notes\\n  claude attach 0a7ad6f4\\n' ;;
  *) printf 'NORMAL var=%s\\n' "$MY_VAR" ;;
esac
`;

describe.skipIf(!sh)('the script that opens a session that keeps running', () => {
  let home: string;
  let binary: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-keep-'));
    fs.writeFileSync(path.join(home, 'claude'), FAKE_CLAUDE, { mode: 0o755 });
    fs.writeFileSync(path.join(home, 'jobs'), '');
    fs.writeFileSync(path.join(home, 'calls'), '');
    binary = `${posixPath(sh!, home)}/claude`;
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  const runSh = (command: string) => execFileSync(sh!, ['-c', command], {
    env: { ...process.env, HOME: posixPath(sh!, home), CLAUDE_CONFIG_DIR: '' },
  }).toString('utf8');
  const launch = (keepRunning: RemoteKeepRunning, env: Record<string, string> = {}) =>
    runSh(buildRemoteLaunchCommand({ binaryName: binary, cliTool: 'claude', cliArgs: ['--verbose'], toolSessionId: OTHER_ID, keepRunning }, env));
  const calls = () => fs.readFileSync(path.join(home, 'calls'), 'utf8').trim().split('\n');
  const addJob = (line: string) => fs.appendFileSync(path.join(home, 'jobs'), `${line}\n`);

  it('starts one, reports its ids and shows it', () => {
    const output = launch({ start: true, args: ['--name', "it's mine", '--verbose'] });
    expect(output).toBe(`\x1b]777;TETHER_KEEP=0a7ad6f4;${SESSION_ID}\x07ATTACHED 0a7ad6f4\n`);
    expect(calls()[0]).toBe("--bg|--name|it's mine|--verbose|");
  });

  it('shows the saved one again, among others, without starting anything', () => {
    addJob(`11111111 11111111-2222-4333-8444-555555555555`);
    addJob(`afcf6006 ${OTHER_ID}`);
    const output = launch({ id: 'afcf6006', start: true, args: [] });
    expect(output).toBe(`\x1b]777;TETHER_KEEP=afcf6006;${OTHER_ID}\x07ATTACHED afcf6006\n`);
    expect(calls().some(call => call.startsWith('--bg'))).toBe(false);
  });

  it('continues the conversation only when the machine still has it', () => {
    launch({ id: 'deadbeef', resumeId: OTHER_ID, start: true, args: [] });
    expect(calls()).toContain('--bg|');
    const project = path.join(home, '.claude', 'projects', '-home-me');
    fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(project, `${OTHER_ID}.jsonl`), '{}\n');
    launch({ id: 'deadbeef', resumeId: OTHER_ID, start: true, args: [] });
    expect(calls()).toContain(`--bg|--resume|${OTHER_ID}|`);
  });

  it.each([
    ['Workspace not trusted. Run `claude` in /x once', 'untrusted'],
    ["error: unknown option '--bg'", 'failed'],
  ])('starts normally, with its variables, when Claude says %j', (message, reason) => {
    fs.writeFileSync(path.join(home, 'refuse'), message);
    const output = launch({ start: true, args: [] }, { MY_VAR: 'a b' });
    expect(output).toBe(`\x1b]777;TETHER_KEEP=none;${reason}\x07NORMAL var=a b\n`);
  });

  it('never starts one in the background when it must not', () => {
    const output = launch({ id: 'deadbeef', start: false, args: [] }, { MY_VAR: 'secret' });
    expect(output).toContain('NORMAL var=secret');
    expect(calls().some(call => call.startsWith('--bg'))).toBe(false);
  });

  it('ends a session, and accepts one that is already gone', () => {
    addJob(`0a7ad6f4 ${SESSION_ID}`);
    const stop = (id: string) => execFileSync(sh!, ['-c', STOP_SCRIPT, 'tether-stop', binary, id], {
      env: { ...process.env, HOME: posixPath(sh!, home) }, stdio: 'pipe',
    });
    expect(() => stop('0a7ad6f4')).not.toThrow();
    expect(() => stop('deadbeef')).not.toThrow();
    // Claude itself is missing: nothing is known, so this is no success.
    fs.rmSync(path.join(home, 'claude'));
    expect(() => stop('0a7ad6f4')).toThrow();
  });
});
