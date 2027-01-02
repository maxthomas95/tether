import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { createHookBridge, type HookBridgeHandle, type HookEvent } from './hook-bridge';
import { handleConnection, defaultTokenValidator } from './hook-frame-server';

const helperPath = path.resolve(__dirname, '..', '..', '..', 'cli-tools', 'tether-cli-hook', 'index.js');

const handles: HookBridgeHandle[] = [];

afterEach(async () => {
  for (const h of handles.splice(0)) {
    await h.dispose();
  }
});

interface HelperResult {
  exitCode: number | null;
  events: HookEvent[];
  /** Everything the helper printed. Claude reads hook stdout, so it must stay empty. */
  output: string;
}

/**
 * Spawn the helper, wait for it to exit, return the (possibly empty) list of
 * events the bridge received from it.
 */
function runHelper(args: {
  socket: string;
  token: string;
  sessionId: string;
  mode: '--claude' | '--codex' | '--codex-hook' | '--grok' | '--antigravity';
  payload: unknown;
  events: HookEvent[];
  env?: Record<string, string>;
}): Promise<HelperResult> {
  // NOSONAR(typescript:S4036)
  const child = spawn(process.execPath, [helperPath, args.mode, ...(args.mode === '--codex' ? [JSON.stringify(args.payload)] : [])], {
    env: {
      ...process.env,
      TETHER_HOOK_SOCKET: args.socket,
      TETHER_HOOK_TOKEN: args.token,
      TETHER_SESSION_ID: args.sessionId,
      ...args.env,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  if (args.mode !== '--codex') {
    child.stdin.write(JSON.stringify(args.payload));
    child.stdin.end();
  } else {
    child.stdin.end();
  }
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString('utf8'); });
  return new Promise<HelperResult>((resolve) => {
    child.on('exit', (code) => {
      // Tiny grace period so the bridge handler runs to completion before
      // we snapshot the captured events array.
      setTimeout(() => resolve({ exitCode: code, events: args.events.slice(), output }), 50);
    });
  });
}

describe('tether-cli-hook helper (end-to-end against the bridge)', () => {
  it.each(['idle_prompt', 'auth_success', 'elicitation_dialog', 'elicitation_complete', 'elicitation_response'])(
    'forwards the Claude %s notification contract', async (notificationType) => {
      const events: HookEvent[] = [];
      const bridge = await createHookBridge((e) => events.push(e));
      handles.push(bridge);
      const result = await runHelper({
        socket: bridge.socketPath, token: bridge.token, sessionId: 'claude-notification', mode: '--claude', events,
        payload: { hook_event_name: 'Notification', notification_type: notificationType, message: 'SECRET' },
      });
      expect(result.exitCode).toBe(0);
      expect(result.events).toHaveLength(1);
      expect(result.events[0]).toMatchObject({ source: 'claude', type: notificationType });
      expect(JSON.stringify(result.events)).not.toContain('SECRET');
    },
  );

  it.each([
    [{ hook_event_name: 'SessionStart', source: 'new' }, 'session_start'],
    [{ hook_event_name: 'UserPromptSubmit', prompt: 'SECRET' }, 'turn_start'],
    [{ hook_event_name: 'PostToolUse', tool_response: 'SECRET' }, 'tool_complete'],
    [{ hook_event_name: 'PermissionDenied' }, 'tool_complete'],
    [{ hook_event_name: 'Stop', reason: 'end_turn', last_assistant_message: 'SECRET' }, 'turn_complete'],
    [{ hook_event_name: 'StopFailure', error_details: 'SECRET' }, 'turn_complete'],
    [{ hook_event_name: 'StopCancelled', reason: 'user_interrupt' }, 'turn_interrupted'],
    [{ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'SECRET' }, 'permission_prompt'],
    [{ hook_event_name: 'Notification', notificationType: 'idle_prompt' }, 'idle_prompt'],
    [{ hook_event_name: 'Notification', notification_type: 'task_complete' }, null],
    [{ hook_event_name: 'SessionEnd' }, null],
  ])('maps the Grok event %j to %s without forwarding its content', async (payload, type) => {
    const events: HookEvent[] = [];
    const bridge = await createHookBridge((e) => events.push(e));
    handles.push(bridge);
    const result = await runHelper({
      socket: bridge.socketPath, token: bridge.token, sessionId: 'grok-1', mode: '--grok', events,
      payload: { ...payload, session_id: 'grok-uuid' },
    });
    expect(result).toMatchObject({ exitCode: 0, output: '' });
    expect(result.events.map(e => e.type)).toEqual(type ? [type] : []);
    if (type) expect(result.events[0]).toMatchObject({ source: 'grok', payload: { session_id: 'grok-uuid' } });
    expect(JSON.stringify(result.events)).not.toContain('SECRET');
  });

  it.each([
    [{ hookEventName: 'PreInvocation', invocationNum: 1 }, 'turn_start', undefined],
    [{ hookEventName: 'PreInvocation', conversationId: 'child-uuid' }, 'turn_start', 'child-uuid'],
    [{ hookEventName: 'Stop', fullyIdle: false, error: 'SECRET' }, 'turn_complete', undefined],
    [{ hookEventName: 'PreToolUse', toolCall: { args: 'SECRET' } }, null, undefined],
  ])('maps the Antigravity event %j to %s without forwarding its content', async (payload, type, agentId) => {
    const events: HookEvent[] = [];
    const bridge = await createHookBridge((e) => events.push(e));
    handles.push(bridge);
    const result = await runHelper({
      socket: bridge.socketPath, token: bridge.token, sessionId: 'agy-1', mode: '--antigravity', events,
      payload: { conversationId: 'agy-uuid', rootConversationId: 'agy-uuid', lastUserInput: 'SECRET', ...payload },
    });
    // Antigravity reads hook stdout as a decision, so it must stay empty.
    expect(result).toMatchObject({ exitCode: 0, output: '' });
    expect(result.events.map(e => e.type)).toEqual(type ? [type] : []);
    if (type) {
      expect(result.events[0].source).toBe('antigravity');
      expect(result.events[0].payload).toEqual({
        session_id: 'agy-uuid', hook_event_name: payload.hookEventName,
        ...(agentId ? { agent_id: agentId } : {}), ...('fullyIdle' in payload ? { fully_idle: payload.fullyIdle } : {}),
      });
    }
    expect(JSON.stringify(result.events)).not.toContain('SECRET');
  });

  it('ignores Tether’s Claude hooks when Grok is the one running them', async () => {
    const events: HookEvent[] = [];
    const bridge = await createHookBridge((e) => events.push(e));
    handles.push(bridge);
    const result = await runHelper({
      socket: bridge.socketPath, token: bridge.token, sessionId: 'grok-1', mode: '--claude', events,
      payload: { hook_event_name: 'Stop', session_id: 'grok-uuid' }, env: { GROK_HOOK_EVENT: 'stop' },
    });
    expect(result).toMatchObject({ exitCode: 0, events: [], output: '' });
  });

  it('classifies Claude Notification(permission_prompt) and posts it', async () => {
    const events: HookEvent[] = [];
    const bridge = await createHookBridge((e) => events.push(e));
    handles.push(bridge);

    const result = await runHelper({
      socket: bridge.socketPath,
      token: bridge.token,
      sessionId: 'session-claude-1',
      mode: '--claude',
      payload: {
        session_id: 'claude-uuid',
        hook_event_name: 'Notification',
        notification_type: 'permission_prompt',
        cwd: '/some/dir',
      },
      events,
    });

    expect(result.exitCode).toBe(0);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      tetherSessionId: 'session-claude-1',
      type: 'permission_prompt',
      source: 'claude',
    });
  });

  it('classifies Claude Stop as turn_complete', async () => {
    const events: HookEvent[] = [];
    const bridge = await createHookBridge((e) => events.push(e));
    handles.push(bridge);

    const result = await runHelper({
      socket: bridge.socketPath,
      token: bridge.token,
      sessionId: 'session-claude-2',
      mode: '--claude',
      payload: { session_id: 'x', hook_event_name: 'Stop' },
      events,
    });

    expect(result.exitCode).toBe(0);
    expect(result.events).toHaveLength(1);
    expect(result.events[0].type).toBe('turn_complete');
  });

  it('classifies Codex agent-turn-complete', async () => {
    const events: HookEvent[] = [];
    const bridge = await createHookBridge((e) => events.push(e));
    handles.push(bridge);

    const result = await runHelper({
      socket: bridge.socketPath,
      token: bridge.token,
      sessionId: 'session-codex-1',
      mode: '--codex',
      payload: {
        type: 'agent-turn-complete',
        'thread-id': 'parent-codex-thread',
        'turn-id': 'abc',
        cwd: '/x',
        prompt: 'do not forward',
      },
      events,
    });

    expect(result.exitCode).toBe(0);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      tetherSessionId: 'session-codex-1',
      type: 'turn_complete',
      source: 'codex',
    });
    expect(result.events[0].payload).toMatchObject({
      type: 'agent-turn-complete',
      toolSessionId: 'parent-codex-thread',
      turnId: 'abc',
    });
    expect(result.events[0].payload).not.toHaveProperty('cwd');
    expect(result.events[0].payload).not.toHaveProperty('prompt');
  });

  it.each([
    ['UserPromptSubmit', 'turn_start'],
    ['PreToolUse', 'tool_start'],
    ['PostToolUse', 'tool_complete'],
    ['PostToolUseFailure', 'tool_complete'],
    ['SubagentStart', 'subagent_start'],
    ['SubagentStop', 'subagent_stop'],
  ])('forwards Claude %s as %s without private content', async (hookEventName, type) => {
    const events: HookEvent[] = [];
    const bridge = await createHookBridge((e) => events.push(e));
    handles.push(bridge);
    const result = await runHelper({
      socket: bridge.socketPath, token: bridge.token, sessionId: 'tether-parent', mode: '--claude', events,
      payload: {
        session_id: 'claude-parent', hook_event_name: hookEventName, agent_id: 'agent-1',
        prompt: 'SECRET', tool_input: { value: 'SECRET' }, tool_response: 'SECRET',
        transcript_path: '/private/path', last_assistant_message: 'SECRET',
      },
    });
    expect(result.exitCode).toBe(0);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      source: 'claude', type,
      payload: { session_id: 'claude-parent', hook_event_name: hookEventName, agent_id: 'agent-1' },
    });
    expect(JSON.stringify(result.events)).not.toContain('SECRET');
    expect(result.events[0].payload).not.toHaveProperty('transcript_path');
  });

  it('forwards Claude StopFailure as turn_complete with the error type only', async () => {
    const events: HookEvent[] = [];
    const bridge = await createHookBridge((e) => events.push(e));
    handles.push(bridge);
    const result = await runHelper({
      socket: bridge.socketPath, token: bridge.token, sessionId: 'tether-parent', mode: '--claude', events,
      payload: {
        session_id: 'claude-parent', hook_event_name: 'StopFailure', error: 'rate_limit',
        error_details: 'SECRET 429 for org', last_assistant_message: 'SECRET API Error', transcript_path: '/private/path',
      },
    });
    expect(result.exitCode).toBe(0);
    expect(result.output).toBe('');
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      source: 'claude', type: 'turn_complete',
      payload: { session_id: 'claude-parent', hook_event_name: 'StopFailure', error: 'rate_limit' },
    });
    expect(JSON.stringify(result.events)).not.toContain('SECRET');
    expect(result.events[0].payload).not.toHaveProperty('transcript_path');
  });

  it.each([
    ['SessionStart', 'session_start', { source: 'clear' }],
    ['SessionEnd', 'session_end', { reason: 'resume' }],
  ] as const)('forwards Claude %s as %s and prints nothing Claude could read', async (hookEventName, type, extra) => {
    const events: HookEvent[] = [];
    const bridge = await createHookBridge((e) => events.push(e));
    handles.push(bridge);
    const result = await runHelper({
      socket: bridge.socketPath, token: bridge.token, sessionId: 'tether-parent', mode: '--claude', events,
      payload: {
        session_id: 'claude-next', hook_event_name: hookEventName, ...extra,
        session_title: 'SECRET title', cwd: '/private/cwd', transcript_path: '/private/path', model: 'claude-x',
      },
    });
    expect(result.exitCode).toBe(0);
    // A SessionStart hook's stdout is added to Claude's context.
    expect(result.output).toBe('');
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      source: 'claude', type, payload: { session_id: 'claude-next', hook_event_name: hookEventName, ...extra },
    });
    expect(JSON.stringify(result.events)).not.toContain('SECRET');
    expect(JSON.stringify(result.events)).not.toContain('/private/');
  });

  it('reports a browser-URL elicitation as an elicitation dialog and ignores unknown notifications', async () => {
    const events: HookEvent[] = [];
    const bridge = await createHookBridge((e) => events.push(e));
    handles.push(bridge);
    const base = { socket: bridge.socketPath, token: bridge.token, sessionId: 'tether-parent', mode: '--claude' as const, events };
    await runHelper({ ...base, payload: { hook_event_name: 'Notification', notification_type: 'elicitation_url_dialog' } });
    const result = await runHelper({ ...base, payload: { hook_event_name: 'Notification', notification_type: 'constructor' } });
    expect(result.exitCode).toBe(0);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({ source: 'claude', type: 'elicitation_dialog' });
  });

  it('classifies Codex lifecycle hooks and redacts non-metadata fields', async () => {
    const events: HookEvent[] = [];
    const bridge = await createHookBridge((e) => events.push(e));
    handles.push(bridge);

    const result = await runHelper({
      socket: bridge.socketPath,
      token: bridge.token,
      sessionId: 'session-codex-life-1',
      mode: '--codex-hook',
      payload: {
        session_id: 'codex-thread-1',
        turn_id: 'turn-1',
        agent_id: 'agent-1',
        hook_event_name: 'SubagentStart',
        model: 'gpt-5.4',
        prompt: 'do not forward',
        tool_input: { command: 'do not forward' },
        transcript_path: '/secret/path.jsonl',
      },
      events,
    });

    expect(result.exitCode).toBe(0);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      tetherSessionId: 'session-codex-life-1',
      type: 'subagent_start',
      source: 'codex',
      payload: {
        toolSessionId: 'codex-thread-1',
        turnId: 'turn-1',
        agentId: 'agent-1',
        model: 'gpt-5.4',
      },
    });
    expect(result.events[0].payload).not.toHaveProperty('prompt');
    expect(result.events[0].payload).not.toHaveProperty('tool_input');
    expect(result.events[0].payload).not.toHaveProperty('transcript_path');
  });

  it('silently exits 0 when env is not wired (degrades cleanly)', async () => {
    // No bridge: helper should simply do nothing if it can't even know the
    // socket path. This keeps the user's CLI working if Tether isn't running.
    const child = spawn(process.execPath, [helperPath, '--claude'], {
      // NOSONAR(typescript:S4036)
      env: { ...process.env, TETHER_HOOK_SOCKET: '', TETHER_HOOK_TOKEN: '', TETHER_SESSION_ID: '' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.stdin.write('{"hook_event_name":"Stop"}');
    child.stdin.end();
    const code = await new Promise<number | null>((r) => child.on('exit', r));
    expect(code).toBe(0);
  });

  it('silently exits 0 when the bridge is unreachable', async () => {
    const events: HookEvent[] = [];
    // Point the helper at a path that doesn't exist. Should time out quickly
    // (helper has a 1s cap) without faulting.
    const fakeSocket = process.platform === 'win32'
      ? String.raw`\\.\pipe\tether-hooks-nonexistent-test`
      : path.join(process.cwd(), 'tether-hooks-nonexistent-test.sock');
    const result = await runHelper({
      socket: fakeSocket,
      token: 'irrelevant',
      sessionId: 'session-x',
      mode: '--claude',
      payload: { hook_event_name: 'Stop' },
      events,
    });
    expect(result.exitCode).toBe(0);
    expect(result.events).toHaveLength(0);
  });

  it('does not deliver events when the token is wrong', async () => {
    const events: HookEvent[] = [];
    const bridge = await createHookBridge((e) => events.push(e));
    handles.push(bridge);

    const result = await runHelper({
      socket: bridge.socketPath,
      token: 'definitely-not-the-real-token-of-correct-shape-padding-padding-x',
      sessionId: 'session-y',
      mode: '--claude',
      payload: { hook_event_name: 'Stop' },
      events,
    });
    expect(result.exitCode).toBe(0);
    expect(result.events).toHaveLength(0);
  });
});

/**
 * Remote-session shape: the launch line carries only TETHER_HOOK_ENV_FILE; the
 * socket, a per-session token, and the session id live in a 0600 file.
 */
function runHelperWithEnvFile(args: {
  envFile: Record<string, string>;
  mode: '--claude' | '--codex';
  payload: unknown;
  events: HookEvent[];
}): Promise<HelperResult> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-hook-envfile-'));
  const envFilePath = path.join(dir, 's-test.env');
  fs.writeFileSync(
    envFilePath,
    Object.entries(args.envFile).map(([k, v]) => `${k}=${v}`).join('\n') + '\n',
  );
  // NOSONAR(typescript:S4036)
  const child = spawn(process.execPath, [helperPath, args.mode, ...(args.mode === '--codex' ? [JSON.stringify(args.payload)] : [])], {
    env: {
      ...process.env,
      TETHER_HOOK_SOCKET: '',
      TETHER_HOOK_TOKEN: '',
      TETHER_SESSION_ID: '',
      TETHER_HOOK_ENV_FILE: envFilePath,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  if (args.mode === '--claude') {
    child.stdin.write(JSON.stringify(args.payload));
  }
  child.stdin.end();
  return new Promise<HelperResult>((resolve) => {
    child.on('exit', (code) => {
      setTimeout(() => {
        fs.rmSync(dir, { recursive: true, force: true });
        resolve({ exitCode: code, events: args.events.slice(), output: '' });
      }, 50);
    });
  });
}

describe('tether-cli-hook helper (remote env-file fallback)', () => {
  it('reads socket/token/session id from TETHER_HOOK_ENV_FILE and authenticates with a per-session token', async () => {
    const events: HookEvent[] = [];
    const bridge = await createHookBridge((e) => events.push(e));
    handles.push(bridge);
    const sessionToken = bridge.issueSessionToken('remote-sess-1');

    const result = await runHelperWithEnvFile({
      envFile: {
        TETHER_HOOK_SOCKET: bridge.socketPath,
        TETHER_HOOK_TOKEN: sessionToken,
        TETHER_SESSION_ID: 'remote-sess-1',
      },
      mode: '--claude',
      payload: { hook_event_name: 'Notification', notification_type: 'permission_prompt' },
      events,
    });

    expect(result.exitCode).toBe(0);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      tetherSessionId: 'remote-sess-1',
      type: 'permission_prompt',
      source: 'claude',
    });
  });

  it('rejects a per-session token after revocation (orphan helper cannot post)', async () => {
    const events: HookEvent[] = [];
    const bridge = await createHookBridge((e) => events.push(e));
    handles.push(bridge);
    const sessionToken = bridge.issueSessionToken('remote-sess-2');
    bridge.revokeSessionToken('remote-sess-2');

    const result = await runHelperWithEnvFile({
      envFile: {
        TETHER_HOOK_SOCKET: bridge.socketPath,
        TETHER_HOOK_TOKEN: sessionToken,
        TETHER_SESSION_ID: 'remote-sess-2',
      },
      mode: '--claude',
      payload: { hook_event_name: 'Stop' },
      events,
    });

    expect(result.exitCode).toBe(0);
    expect(result.events).toHaveLength(0);
  });

  it('rejects a per-session token presented for a different session id', async () => {
    const events: HookEvent[] = [];
    const bridge = await createHookBridge((e) => events.push(e));
    handles.push(bridge);
    const sessionToken = bridge.issueSessionToken('remote-sess-3');

    const result = await runHelperWithEnvFile({
      envFile: {
        TETHER_HOOK_SOCKET: bridge.socketPath,
        TETHER_HOOK_TOKEN: sessionToken,
        TETHER_SESSION_ID: 'someone-elses-session',
      },
      mode: '--claude',
      payload: { hook_event_name: 'Stop' },
      events,
    });

    expect(result.exitCode).toBe(0);
    expect(result.events).toHaveLength(0);
  });

  it('dials tcp://127.0.0.1:<port> socket values (TCP-forward fallback)', async () => {
    const events: HookEvent[] = [];
    const token = 'tcp-fallback-test-token';
    const server = net.createServer((sock) => {
      handleConnection(sock, (e) => events.push(e), defaultTokenValidator(token));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as net.AddressInfo).port;

    try {
      const result = await runHelperWithEnvFile({
        envFile: {
          TETHER_HOOK_SOCKET: `tcp://127.0.0.1:${port}`,
          TETHER_HOOK_TOKEN: token,
          TETHER_SESSION_ID: 'remote-sess-tcp',
        },
        mode: '--codex',
        payload: { type: 'agent-turn-complete' },
        events,
      });

      expect(result.exitCode).toBe(0);
      expect(result.events).toHaveLength(1);
      expect(result.events[0]).toMatchObject({
        tetherSessionId: 'remote-sess-tcp',
        type: 'turn_complete',
        source: 'codex',
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
