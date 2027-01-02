import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { REMOTE_USAGE_PROBE } from './remote-probe';
import {
  validateAntigravitySubagentReply,
  validateHealthReply,
  validateUsageSubagentChunks,
  type RemoteAntigravitySubagentListReply,
  type RemoteAntigravitySubagentTranscriptReply,
  type RemoteHealthReply,
  type RemoteUsageReply,
} from './remote-protocol';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const PARENT_ID = '11111111-1111-4111-8111-111111111111';
const CHILD_ID = '22222222-2222-4222-8222-222222222222';

function makeProbe(extraRequire: Record<string, unknown> = {}, processes: Record<string, { marker: string; files: string[] }> = {}) {
  const lines: string[] = [];
  const handlers: Record<string, (chunk?: string) => void> = {};
  const remoteFs = {
    ...fs,
    readdirSync: (p: string, ...args: unknown[]) => {
      if (p === '/proc') return Object.keys(processes);
      const pid = /^\/proc\/(\d+)\/fd$/.exec(p)?.[1];
      if (pid) return processes[pid].files.map((_, i) => String(i));
      return (fs.readdirSync as (...a: unknown[]) => unknown)(p, ...args);
    },
    readFileSync: (p: string, ...args: unknown[]) => {
      const pid = /^\/proc\/(\d+)\/environ$/.exec(p)?.[1];
      if (pid) return `TETHER_USAGE_SESSION_ID=${processes[pid].marker}\0`;
      return (fs.readFileSync as (...a: unknown[]) => unknown)(p, ...args);
    },
    readlinkSync: (p: string) => {
      const match = /^\/proc\/(\d+)\/fd\/(\d+)$/.exec(p);
      return match ? processes[match[1]].files[Number(match[2])] : fs.readlinkSync(p);
    },
  };
  const modules: Record<string, unknown> = { fs: remoteFs, path, os, crypto, ...extraRequire };
  vm.runInNewContext(REMOTE_USAGE_PROBE, {
    require: (name: string) => {
      if (name in modules) return modules[name];
      throw new Error(`Module not found: ${name}`);
    },
    Buffer,
    process: {
      argv: ['node'],
      platform: process.platform,
      arch: process.arch,
      version: process.version,
      env: { PATH: process.env.PATH ?? '' },
      cwd: () => process.cwd(),
      getuid: () => 1000,
      stdout: { write: (s: string) => { lines.push(...s.split('\n').filter(Boolean)); } },
      stdin: { setEncoding: () => {}, on: (event: string, cb: (chunk?: string) => void) => { handlers[event] = cb; } },
      exit: () => {},
    },
  });
  let id = 1;
  return {
    ask<T>(request: object): T {
      const before = lines.length;
      handlers.data(Buffer.from(JSON.stringify({ ...request, id: id++ })).toString('base64') + '\n');
      return JSON.parse(lines[before].slice('__TETHER_USAGE__'.length)) as T;
    },
  };
}

describe('compiled remote probe Wave 3 extensions', () => {
  it('returns sanitized Claude subagent usage chunks alongside parent usage', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-remote-claude-sub-'));
    dirs.push(dir);
    const encoded = fs.realpathSync(dir).replace(/[^a-zA-Z0-9]/g, '-');
    const mainFile = path.join(dir, 'projects', encoded, `${PARENT_ID}.jsonl`);
    const subFile = path.join(dir, 'projects', encoded, PARENT_ID, 'subagents', 'agent-a1.jsonl');
    const nestedFile = path.join(dir, 'projects', encoded, PARENT_ID, 'subagents', 'workflows', 'run1', 'agent-a2.jsonl');
    fs.mkdirSync(path.dirname(subFile), { recursive: true });
    fs.mkdirSync(path.dirname(nestedFile), { recursive: true });

    const assistant = (id: string, input: number, secret: string) => JSON.stringify({
      type: 'assistant',
      timestamp: '2026-12-01T10:00:00Z',
      message: { id, model: 'claude-sonnet-4-5', content: [{ type: 'text', text: secret }], usage: { input_tokens: input, output_tokens: 10 } },
    }) + '\n';
    fs.writeFileSync(mainFile, assistant('m-main', 100, 'PRIVATE_MAIN'));
    fs.writeFileSync(subFile, assistant('m-sub1', 200, 'PRIVATE_SUB1'));
    fs.writeFileSync(nestedFile, assistant('m-sub2', 300, 'PRIVATE_SUB2'));

    const probe = makeProbe();
    const disc = probe.ask<RemoteUsageReply>({ cli: 'claude', marker: 'p', workingDir: dir, claudeHome: dir, nativeSessionId: PARENT_ID });
    expect(disc.source?.path).toBe(mainFile);

    const first = probe.ask<RemoteUsageReply>({
      cli: 'claude',
      marker: 'p',
      workingDir: dir,
      claudeHome: dir,
      nativeSessionId: PARENT_ID,
      source: disc.source,
      cursor: { offset: 0, identity: '' },
      subagentCursors: {},
    });
    const chunks = validateUsageSubagentChunks(first.subagents);
    expect(chunks.map(c => c.id).sort((a, b) => a.localeCompare(b))).toEqual(['agent-a1.jsonl', 'workflows/run1/agent-a2.jsonl']);
    expect(JSON.stringify(first)).not.toContain('PRIVATE_');

    // Second poll with held cursors emits no redundant subagent chunks until appended
    const held = Object.fromEntries(chunks.map(c => [c.id, { offset: c.offset, identity: c.identity }]));
    const second = probe.ask<RemoteUsageReply>({
      cli: 'claude',
      marker: 'p',
      workingDir: dir,
      claudeHome: dir,
      nativeSessionId: PARENT_ID,
      source: first.source,
      cursor: { offset: first.offset!, identity: first.source!.identity },
      subagentCursors: held,
    });
    expect(second.subagents).toBeUndefined();
  });

  it('discovers Antigravity conversations, sanitizes usage, lists remote subagents, and streams child transcripts', async () => {
    const sqlite = await import('node:sqlite');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-remote-agy-'));
    dirs.push(dir);
    const workDir = path.join(dir, 'repo');
    fs.mkdirSync(workDir, { recursive: true });
    const agyHome = path.join(dir, 'agy-home');
    const parentLog = path.join(agyHome, 'brain', PARENT_ID, '.system_generated', 'logs', 'transcript_full.jsonl');
    const childLog = path.join(agyHome, 'brain', CHILD_ID, '.system_generated', 'logs', 'transcript_full.jsonl');
    fs.mkdirSync(path.dirname(parentLog), { recursive: true });
    fs.mkdirSync(path.dirname(childLog), { recursive: true });

    fs.writeFileSync(parentLog, [
      JSON.stringify({ type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: '2026-12-01T10:00:00Z', content: 'SECRET_USER_PROMPT' }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', source: 'MODEL', response_id: 'r1', model: 'gemini-4-neon-xhigh', input_tokens: 500, cache_read_tokens: 1000, output_tokens: 90, created_at: '2026-12-01T10:00:05Z', content: 'SECRET_MODEL_REPLY' }),
    ].join('\n') + '\n');
    fs.writeFileSync(childLog, [
      JSON.stringify({ type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: '2026-12-01T10:01:00Z', content: 'Inspect files' }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', source: 'MODEL', response_id: 'c1', model: 'gemini-4-carbon-low', input_tokens: 120, cache_read_tokens: 50, output_tokens: 30, created_at: '2026-12-01T10:01:05Z', content: 'Looks clean.', tool_calls: [{ name: 'read_file', args: { Path: '/repo/a.ts' } }] }),
    ].join('\n') + '\n');

    const db = new sqlite.DatabaseSync(path.join(agyHome, 'conversation_summaries.db'));
    db.exec(`
      CREATE TABLE conversation_summaries (
        conversation_id TEXT PRIMARY KEY,
        title TEXT, preview TEXT, workspace_uris TEXT,
        last_modified_time TEXT, status TEXT, agent_name TEXT,
        parent_conversation_id TEXT, step_count INTEGER,
        not_fully_idle INTEGER, killed INTEGER
      );
      CREATE TABLE conversation_parents (conversation_id TEXT, parent_id TEXT);
    `);
    db.prepare(`
      INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(PARENT_ID, 'Parent task', '', JSON.stringify([pathToFileURL(workDir).href]), '2026-12-01T10:00:05Z', 'IDLE', '', '', 2, 0, 0);
    db.prepare(`
      INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(CHILD_ID, 'Child check', 'Preview', JSON.stringify([pathToFileURL(workDir).href]), '2026-12-01T10:01:05Z', 'CASCADE_RUN_STATUS_RUNNING', 'scout', PARENT_ID, 2, 1, 0);
    db.prepare('INSERT INTO conversation_parents VALUES (?, ?)').run(CHILD_ID, PARENT_ID);
    db.close();

    const probe = makeProbe({ 'node:sqlite': sqlite });

    // Discovery by startedAtMs + workspace_uris (excluding nothing)
    const discovered = probe.ask<RemoteUsageReply>({
      cli: 'antigravity',
      marker: 'pane-1',
      workingDir: workDir,
      antigravityHome: agyHome,
      startedAtMs: Date.now() - 60_000,
    });
    expect(discovered.status).toBe('ready');
    expect(discovered.source?.nativeSessionId).toBe(PARENT_ID);

    // Excluding PARENT_ID prevents a second pane from claiming the same conversation
    const secondPane = probe.ask<RemoteUsageReply>({
      cli: 'antigravity',
      marker: 'pane-2',
      workingDir: workDir,
      antigravityHome: agyHome,
      startedAtMs: Date.now() - 60_000,
      excludeIds: [PARENT_ID],
    });
    expect(secondPane.status).toBe('pending');

    // Usage read returns sanitized parent + child chunks with ZERO prompt/reply leakage
    const usageReply = probe.ask<RemoteUsageReply>({
      cli: 'antigravity',
      marker: 'pane-1',
      workingDir: workDir,
      antigravityHome: agyHome,
      source: discovered.source,
      cursor: { offset: 0, identity: '' },
      subagentCursors: {},
    });
    expect(JSON.stringify(usageReply)).not.toContain('SECRET_');
    expect(usageReply.text).toContain('gemini-4-neon-xhigh');
    expect(usageReply.subagents).toHaveLength(1);
    expect(usageReply.subagents?.[0].id).toBe(CHILD_ID);
    expect(usageReply.subagents?.[0].text).toContain('gemini-4-carbon-low');

    // Remote Antigravity subagent listing & transcript viewer
    const listed = validateAntigravitySubagentReply(probe.ask<RemoteAntigravitySubagentListReply>({
      op: 'antigravity-subagents',
      cli: 'antigravity',
      sessionId: PARENT_ID,
      workingDir: workDir,
      antigravityHome: agyHome,
    }));
    expect(listed.op).toBe('antigravity-subagents');
    if (listed.op === 'antigravity-subagents') {
      expect(listed.found).toBe(true);
      expect(listed.sqliteAvailable).toBe(true);
      expect(listed.agents).toHaveLength(1);
      expect(listed.agents[0]).toMatchObject({
        id: CHILD_ID,
        agentType: 'scout',
        description: 'Child check',
        model: 'gemini-4-carbon-low',
        state: 'running',
        tokens: { input: 120, output: 30, cacheRead: 50, cacheWrite: 0 },
      });
    }

    const transcript = validateAntigravitySubagentReply(probe.ask<RemoteAntigravitySubagentTranscriptReply>({
      op: 'antigravity-subagent-transcript',
      cli: 'antigravity',
      sessionId: PARENT_ID,
      workingDir: workDir,
      antigravityHome: agyHome,
      agentId: CHILD_ID,
      offset: 0,
    }));
    expect(transcript.op).toBe('antigravity-subagent-transcript');
    if (transcript.op === 'antigravity-subagent-transcript') {
      expect(transcript.found).toBe(true);
      expect(transcript.text).toContain('Looks clean.');
    }
  });

  it('answers op:health with validated platform, node, sqlite, and CLI info', () => {
    const probe = makeProbe();
    const reply = validateHealthReply(probe.ask<RemoteHealthReply>({ op: 'health' }));
    expect(reply.op).toBe('health');
    expect(reply.nodeVersion).toBe(process.version);
    expect(reply.sqliteAvailable).toBe(false);
    expect(reply.clis.map(c => c.id)).toEqual(['claude', 'codex', 'grok', 'antigravity', 'opencode', 'copilot']);
  });
});
