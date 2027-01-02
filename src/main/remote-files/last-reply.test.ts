import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ root: '', env: null as null | { id: string; type: string }, shell: null as unknown, workspace: '' }));
vi.mock('../db/environment-repo', () => ({ getEnvironment: () => fake.env }));
vi.mock('../claude/transcripts', () => ({ transcriptPath: (_cwd: string, id: string) => `${fake.root}/${id}.jsonl` }));
vi.mock('../codex/transcripts', () => ({ getCodexSessionsRoot: () => fake.root }));
vi.mock('../antigravity/usage-reader', () => ({ antigravityTranscriptFilePath: (id: string) => `${fake.root}/agy-${id}.jsonl` }));
vi.mock('../grok/usage-reader', () => ({ grokLastTurnSummaryPath: (id: string, home = fake.root) => `${home}/${id}.summary` }));
vi.mock('../cli-config/remote/ssh-control-connection', () => ({ connectSshControl: vi.fn() }));
vi.mock('../ssh/resolve-ssh-config', () => ({ resolveSshConfig: vi.fn() }));
vi.mock('./remote-shell', async importOriginal => ({
  ...await importOriginal<typeof import('./remote-shell')>(),
  remoteShells: { use: (_id: string, workspace: string, action: (shell: unknown) => unknown) => { fake.workspace = workspace; return action(fake.shell); } },
}));

import { findLastReply, lastReply } from './last-reply';
import { findSh, localShell, posixPath } from './posix-sh.test-helper';

const ID = '01a2cdf2-a5b8-7cc0-9f36-59c656a7b74f';
const claude = (text: string, extra = {}) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] }, ...extra });
const codex = (text: string, role = 'assistant') => JSON.stringify({ type: 'response_item', payload: { type: 'message', role, content: [{ type: 'output_text', text }] } });
const agy = (content: string, type = 'PLANNER_RESPONSE', source = 'MODEL') => JSON.stringify({ type, source, content });
const session = (cliTool: 'claude' | 'codex' | 'antigravity' | 'copilot' | 'grok', environmentId: string | null = null) => ({
  cliTool, environmentId, workingDir: 'dev::/w', toolSessionId: cliTool === 'grok' ? '11111111-2222-4333-8444-555555555555' : ID,
});

beforeEach(() => { fake.root = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-reply-')); fake.env = null; });
afterEach(() => fs.rmSync(fake.root, { recursive: true, force: true }));

describe('findLastReply', () => {
  it('takes the last thing the main agent said, in one plain line', () => {
    expect(findLastReply([
      claude('Old'), claude('## Done\n\nMoved **6** records with `dig`.'), claude('From a subagent', { isSidechain: true }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use' }] } }), '{"cut off',
    ].join('\n'))).toBe('Done Moved 6 records with dig.');
  });

  it('reads Codex replies, not prompts', () => {
    expect(findLastReply([codex('All tests pass.'), codex('next task', 'user')].join('\n'))).toBe('All tests pass.');
    expect(findLastReply('')).toBeNull();
  });

  it('reads Antigravity model replies, not user steps', () => {
    expect(findLastReply([agy('Shipped Wave 2.'), agy('next task', 'USER_INPUT', 'USER_EXPLICIT')].join('\n'))).toBe('Shipped Wave 2.');
  });
});

describe('lastReply', () => {
  it('reads only the end of a long local file', async () => {
    fs.writeFileSync(path.join(fake.root, `${ID}.jsonl`), `${claude('x'.repeat(400_000))}\n${claude('The end')}\n`);
    expect(await lastReply(session('claude'))).toBe('The end');
  });

  it('finds a Codex conversation in its dated folder', async () => {
    const day = path.join(fake.root, '2027', '01', '01');
    fs.mkdirSync(day, { recursive: true });
    fs.writeFileSync(path.join(day, `rollout-2027-01-01T21-02-35-${ID}.jsonl`), codex('Hi'));
    expect(await lastReply(session('codex'))).toBe('Hi');
  });

  it('finds a local Antigravity transcript reply', async () => {
    fs.writeFileSync(path.join(fake.root, `agy-${ID}.jsonl`), `${agy('Ready to review.')}\n`);
    expect(await lastReply(session('antigravity'))).toBe('Ready to review.');
  });

  it('reads the last Grok turn summary', async () => {
    const grokId = '11111111-2222-4333-8444-555555555555';
    fs.writeFileSync(path.join(fake.root, `${grokId}.summary`), 'Finished the usage reader.\n');
    expect(await lastReply(session('grok'))).toBe('Finished the usage reader.');
  });

  it('has nothing to say when the Grok summary is missing, empty, or the id is not a UUID', async () => {
    expect(await lastReply(session('grok'))).toBeNull();
    const grokId = '11111111-2222-4333-8444-555555555555';
    fs.writeFileSync(path.join(fake.root, `${grokId}.summary`), '   \n');
    expect(await lastReply(session('grok'))).toBeNull();
    expect(await lastReply({ ...session('grok'), toolSessionId: '../etc' })).toBeNull();
  });

  it('has nothing to say for other CLIs and odd ids', async () => {
    expect(await lastReply(session('copilot'))).toBeNull();
    expect(await lastReply({ ...session('claude'), toolSessionId: '../../etc' })).toBeNull();
    expect(await lastReply({ ...session('claude'), toolSessionId: null })).toBeNull();
  });

  const sh = findSh();
  it.skipIf(!sh)('reads the history on the remote machine', async () => {
    fake.env = { id: 'e', type: 'coder' };
    fake.shell = localShell(sh!, posixPath(sh!, fake.root));
    const project = path.join(fake.root, '.claude', 'projects', '-srv-my app');
    fs.mkdirSync(project, { recursive: true });
    expect(await lastReply(session('claude', 'e'))).toBeNull();
    fs.writeFileSync(path.join(project, `${ID}.jsonl`), `${claude('Cleaned 12 GB')}\n`);
    expect(await lastReply(session('claude', 'e'))).toBe('Cleaned 12 GB');
    expect(fake.workspace).toBe('dev');
  });

  it.skipIf(!sh)('reads the last Grok turn summary on the remote machine', async () => {
    fake.env = { id: 'e', type: 'ssh' };
    fake.shell = localShell(sh!, posixPath(sh!, fake.root));
    const grokId = '11111111-2222-4333-8444-555555555555';
    const dir = path.join(fake.root, '.grok', 'agent-host', 'sessions', grokId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'grok-last-turn-summary'), 'Shipped the usage reader.\n');
    expect(await lastReply(session('grok', 'e'))).toBe('Shipped the usage reader.');
  });

  it.skipIf(!sh)('looks in the GROK_HOME the session was launched with', async () => {
    const grokId = '11111111-2222-4333-8444-555555555555';
    const other = path.join(fake.root, 'other');
    const dir = path.join(other, 'agent-host', 'sessions', grokId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(other, `${grokId}.summary`), 'Local override.');
    fs.writeFileSync(path.join(dir, 'grok-last-turn-summary'), 'Remote override.');
    expect(await lastReply({ ...session('grok'), grokHome: other })).toBe('Local override.');
    fake.env = { id: 'e', type: 'ssh' };
    const root = posixPath(sh!, fake.root);
    fake.shell = localShell(sh!, root);
    expect(await lastReply({ ...session('grok', 'e'), grokHome: `${root}/other` })).toBe('Remote override.');
  });

  it.skipIf(!sh)('reads the last Grok turn summary from a Coder workspace path', async () => {
    fake.env = { id: 'e', type: 'coder' };
    fake.shell = localShell(sh!, posixPath(sh!, fake.root));
    const grokId = '11111111-2222-4333-8444-555555555555';
    const dir = path.join(fake.root, '.grok', 'agent-host', 'sessions', grokId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'grok-last-turn-summary'), 'Ready on Coder.\n');
    expect(await lastReply(session('grok', 'e'))).toBe('Ready on Coder.');
    expect(fake.workspace).toBe('dev');
  });
});
