#!/usr/bin/env node
// tether-cli-hook — tiny stdlib-only helper that forwards CLI hook
// payloads to the Tether main process via the hook bridge socket.
//
// Invocation:
//   node index.js --claude        # reads Claude hook payload from stdin
//   node index.js --codex <json>  # Codex notify passes payload as argv[1]
//   node index.js --codex-hook    # reads Codex lifecycle hook payload from stdin
//   node index.js --grok          # reads Grok Build hook payload from stdin
//   node index.js --antigravity   # reads Antigravity CLI hook payload from stdin
//
// Environment (set by Tether at CLI spawn time, inherited through the CLI
// process to this helper):
//   TETHER_HOOK_SOCKET  named-pipe path (Windows) or UDS path (POSIX);
//                       `tcp://127.0.0.1:<port>` selects a loopback TCP dial
//                       (remote hosts where sshd forbids streamlocal forwards)
//   TETHER_HOOK_TOKEN   per-Tether-boot auth token (per-session on remotes)
//   TETHER_SESSION_ID   the Tether session id this CLI belongs to
//
// Remote sessions instead carry a single pointer:
//   TETHER_HOOK_ENV_FILE  path to a 0600 file holding the three values above,
//                         one KEY=VALUE per line. Keeps the token off the
//                         launch line (which lands in remote shell history).
//
// Exit codes:
//   0  payload accepted (or bridge unavailable — non-fatal for the CLI)
//   2  Stop hook only — block continuation. We never block, so we never
//      return 2; documented here so a future change is explicit.
//
// Non-blocking errors only — anything on stderr surfaces in the user's
// terminal via Claude's hook contract. Stay silent unless something is
// truly wrong, and even then keep it terse.

'use strict';

const net = require('node:net');
const fs = require('node:fs');

let SOCKET = process.env.TETHER_HOOK_SOCKET;
let TOKEN = process.env.TETHER_HOOK_TOKEN;
let SESSION_ID = process.env.TETHER_SESSION_ID;
const ENV_FILE = process.env.TETHER_HOOK_ENV_FILE;
const DEBUG_LOG = process.env.TETHER_HOOK_LOG_PATH;

// Remote fallback: when the inline vars are absent but Tether provided an
// env-file pointer, read the values from the file. Inline vars always win,
// so local behavior is byte-for-byte unchanged.
if ((!SOCKET || !TOKEN || !SESSION_ID) && ENV_FILE) {
  try {
    for (const line of fs.readFileSync(ENV_FILE, 'utf8').split('\n')) {
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      const value = line.slice(eq + 1).trim();
      if (key === 'TETHER_HOOK_SOCKET' && !SOCKET) SOCKET = value;
      else if (key === 'TETHER_HOOK_TOKEN' && !TOKEN) TOKEN = value;
      else if (key === 'TETHER_SESSION_ID' && !SESSION_ID) SESSION_ID = value;
    }
  } catch { /* unreadable env file → degrade via the no-env exit below */ }
}

// Best-effort one-line trace per invocation, controlled by an env var Tether
// sets in dev mode. Helps debug "the hook never fires" / "the helper
// silently degrades" cases without polluting Claude's terminal stderr.
function dbg(msg, extra) {
  if (!DEBUG_LOG) return;
  try {
    const line = JSON.stringify({
      t: new Date().toISOString(),
      pid: process.pid,
      sid: SESSION_ID || null,
      mode: process.argv[2] || null,
      msg,
      ...(extra || {}),
    }) + '\n';
    fs.appendFileSync(DEBUG_LOG, line);
  } catch { /* never fail the hook because logging failed */ }
}

dbg('invoked', { hasSocket: !!SOCKET, hasToken: !!TOKEN, hasSessionId: !!SESSION_ID });

// Bridge unreachable or env not wired → silently exit 0. The byte-level
// detector remains as a fallback, so a missing hook signal degrades to
// the previous behavior rather than breaking the user's session.
if (!SOCKET || !TOKEN || !SESSION_ID) {
  dbg('exit-no-env');
  process.exit(0);
}

const mode = process.argv[2];
const SOURCES = {
  '--claude': 'claude', '--codex': 'codex', '--codex-hook': 'codex', '--grok': 'grok', '--antigravity': 'antigravity',
};
const source = SOURCES[mode];
if (!source) {
  dbg('exit-bad-mode');
  process.exit(0);
}

// Grok also runs the hooks in Claude's settings.json, including ours. It has
// its own entries for the same events, so drop this copy.
if (mode === '--claude' && process.env.GROK_HOOK_EVENT) {
  dbg('exit-claude-hook-run-by-grok');
  process.exit(0);
}

function readStdin() {
  return new Promise((resolve) => {
    const chunks = [];
    process.stdin.on('data', (c) => chunks.push(c));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    process.stdin.on('error', () => resolve(''));
  });
}

const CLAUDE_NOTIFICATION_TYPES = new Set([
  'permission_prompt', 'idle_prompt', 'auth_success',
  'elicitation_dialog', 'elicitation_complete', 'elicitation_response',
]);

// Notification types that mean the same thing to the status side channel as
// one we already forward. A browser-URL elicitation blocks Claude on the user
// exactly like a form elicitation does.
const CLAUDE_NOTIFICATION_ALIASES = new Map([
  ['elicitation_url_dialog', 'elicitation_dialog'],
]);

function classifyClaude(payload) {
  // Claude hook payloads carry `hook_event_name` ('Notification' | 'Stop' | ...)
  // and, for Notification, `notification_type` ('permission_prompt' |
  // 'idle_prompt' | 'auth_success' | 'elicitation_*'). Map both into our
  // flat event enum so the detector doesn't need to know the Claude schema.
  switch (payload.hook_event_name) {
    case 'Stop': return 'turn_complete';
    // Claude runs StopFailure INSTEAD of Stop when a turn ends on an API error
    // (rate limit, overload, auth). Either way the turn is over.
    case 'StopFailure': return 'turn_complete';
    case 'UserPromptSubmit': return 'turn_start';
    case 'PreToolUse': return 'tool_start';
    case 'PostToolUse':
    case 'PostToolUseFailure': return 'tool_complete';
    case 'SubagentStart': return 'subagent_start';
    case 'SubagentStop': return 'subagent_stop';
    // /clear and an in-pane /resume end one conversation and start another
    // under a new session id; Tether follows the pane across that boundary.
    case 'SessionStart': return 'session_start';
    case 'SessionEnd': return 'session_end';
    case 'Notification': {
      const notificationType = CLAUDE_NOTIFICATION_ALIASES.get(payload.notification_type) || payload.notification_type;
      return CLAUDE_NOTIFICATION_TYPES.has(notificationType) ? notificationType : null;
    }
    default: return null;
  }
}

function classifyCodex(payload) {
  // Codex emits a single event type today (`agent-turn-complete`). When
  // upstream adds richer events (codex#4005 etc.), extend here.
  if (payload.type === 'agent-turn-complete') return 'turn_complete';
  return null;
}

const CODEX_HOOK_EVENTS = {
  SessionStart: 'session_start',
  UserPromptSubmit: 'turn_start',
  PermissionRequest: 'permission_prompt',
  PostToolUse: 'tool_complete',
  PreCompact: 'compact_start',
  PostCompact: 'compact_complete',
  SubagentStart: 'subagent_start',
  SubagentStop: 'subagent_stop',
  Stop: 'turn_complete',
  Interrupt: 'turn_interrupted',
  SessionEnd: 'session_end',
};

function classifyCodexHook(payload) {
  return CODEX_HOOK_EVENTS[payload.hook_event_name] || null;
}

const GROK_HOOK_EVENTS = {
  SessionStart: 'session_start',
  UserPromptSubmit: 'turn_start',
  PostToolUse: 'tool_complete',
  PostToolUseFailure: 'tool_complete',
  PermissionDenied: 'tool_complete',
  Stop: 'turn_complete',
  // Like Claude, Grok runs these INSTEAD of Stop: an API error, or a turn cut
  // short by Ctrl+C or a declined permission prompt.
  StopFailure: 'turn_complete',
  StopCancelled: 'turn_interrupted',
};

function classifyGrok(payload) {
  if (payload.hook_event_name !== 'Notification') return GROK_HOOK_EVENTS[payload.hook_event_name] || null;
  const notificationType = payload.notification_type || payload.notificationType;
  return notificationType === 'permission_prompt' || notificationType === 'idle_prompt' ? notificationType : null;
}

function grokHookMetadata(payload) {
  // Identifiers and enum-like fields only; prompts, tool input and replies stay out.
  return {
    session_id: cappedString(payload.session_id, 256),
    hook_event_name: cappedString(payload.hook_event_name, 128),
    agent_type: cappedString(payload.agent_type || payload.subagentType, 64),
    source: cappedString(payload.source, 64),
    reason: cappedString(payload.reason, 64),
  };
}

function classifyAntigravity(payload) {
  // PreInvocation runs before each model call, so several times per turn.
  if (payload.hookEventName === 'PreInvocation') return 'turn_start';
  return payload.hookEventName === 'Stop' ? 'turn_complete' : null;
}

function antigravityHookMetadata(payload) {
  // Identifiers and flags only; the payload also holds the user's last prompt.
  const conversationId = cappedString(payload.conversationId, 256);
  const rootId = cappedString(payload.rootConversationId, 256) || conversationId;
  return {
    session_id: rootId,
    // A subagent is a conversation of its own under the pane's.
    agent_id: conversationId === rootId ? undefined : conversationId,
    hook_event_name: cappedString(payload.hookEventName, 128),
    fully_idle: typeof payload.fullyIdle === 'boolean' ? payload.fullyIdle : undefined,
  };
}

function cappedString(value, max) {
  if (typeof value !== 'string') return undefined;
  return value.length > max ? value.slice(0, max) : value;
}

function codexHookMetadata(payload) {
  return {
    toolSessionId: cappedString(payload.session_id, 256),
    turnId: cappedString(payload.turn_id, 256),
    agentId: cappedString(payload.agent_id, 256),
    model: cappedString(payload.model, 128),
    at: new Date().toISOString(),
  };
}

function codexNotifyMetadata(payload) {
  return {
    type: cappedString(payload.type, 128),
    toolSessionId: cappedString(payload['thread-id'] || payload.session_id, 256),
    turnId: cappedString(payload.turn_id || payload['turn-id'], 256),
    model: cappedString(payload.model, 128),
    at: new Date().toISOString(),
  };
}

function claudeHookMetadata(payload) {
  // Activity hooks carry prompts, tool arguments/results and transcript paths.
  // Only identifiers and event names belong on the status side channel.
  return {
    session_id: cappedString(payload.session_id, 256),
    hook_event_name: cappedString(payload.hook_event_name, 128),
    notification_type: cappedString(payload.notification_type, 128),
    agent_id: cappedString(payload.agent_id, 256),
    // Short enum-like fields: SessionStart `source`, SessionEnd `reason`,
    // StopFailure `error` (the error TYPE; never `error_details` or
    // `last_assistant_message`, which carry free text).
    source: cappedString(payload.source, 64),
    reason: cappedString(payload.reason, 64),
    error: cappedString(payload.error, 64),
  };
}

const HANDLERS = {
  '--claude': { classify: classifyClaude, metadata: claudeHookMetadata },
  '--codex': { classify: classifyCodex, metadata: codexNotifyMetadata },
  '--codex-hook': { classify: classifyCodexHook, metadata: codexHookMetadata },
  '--grok': { classify: classifyGrok, metadata: grokHookMetadata },
  '--antigravity': { classify: classifyAntigravity, metadata: antigravityHookMetadata },
};

async function main() {
  let payloadText = '';
  if (mode === '--codex') {
    payloadText = process.argv[3] || '';
  } else {
    payloadText = await readStdin();
  }

  let payload;
  try { payload = JSON.parse(payloadText); }
  catch { dbg('exit-bad-json', { rawLen: payloadText.length }); process.exit(0); }
  if (!payload || typeof payload !== 'object') { dbg('exit-payload-not-object'); process.exit(0); }

  const { classify, metadata } = HANDLERS[mode];
  const type = classify(payload);
  if (!type) {
    dbg('exit-unclassified', {
      hookEventName: payload.hook_event_name,
      notificationType: payload.notification_type,
      codexType: payload.type,
    });
    process.exit(0);
  }
  const forwardedPayload = metadata(payload);
  dbg('classified', { type });

  // Connect, auth, send, exit. Hard 1s timeout on the whole round-trip —
  // if the bridge is down, we don't want to hang Claude's hook pipeline.
  // A `tcp://127.0.0.1:<port>` socket value selects a loopback TCP dial
  // (remote TCP-forward fallback); anything else is a pipe/UDS path.
  // A malformed value must degrade (exit 0), never crash the CLI's hook
  // pipeline — net.connect throws synchronously on e.g. a NaN port.
  let sock;
  try {
    if (SOCKET.startsWith('tcp://')) {
      const rest = SOCKET.slice('tcp://'.length);
      const colon = rest.lastIndexOf(':');
      sock = net.connect(Number(rest.slice(colon + 1)), rest.slice(0, colon));
    } else {
      sock = net.connect(SOCKET);
    }
  } catch (err) {
    dbg('exit-dial-error', { err: err && err.message });
    process.exit(0);
  }
  const timer = setTimeout(() => {
    dbg('exit-timeout');
    sock.destroy();
    process.exit(0);
  }, 1000);

  let buffer = '';
  let authed = false;

  sock.on('connect', () => {
    dbg('connected');
    // The session id scopes per-session tokens (remote sessions). The bridge
    // ignores it for the boot-global token, so local auth is unchanged.
    sock.write(JSON.stringify({ id: 'auth', method: 'authenticate', token: TOKEN, tetherSessionId: SESSION_ID }) + '\n');
  });
  sock.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let nl = buffer.indexOf('\n');
    while (nl !== -1) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      nl = buffer.indexOf('\n');
      let frame;
      try { frame = JSON.parse(line); } catch { continue; }
      if (!authed) {
        if (frame && frame.result && frame.result.ok) {
          authed = true;
          dbg('authed');
          sock.write(JSON.stringify({
            id: 'evt',
            method: 'event',
            tetherSessionId: SESSION_ID,
            type,
            source,
            payload: forwardedPayload,
          }) + '\n');
        } else {
          dbg('exit-auth-failed', { frame });
          sock.destroy();
          clearTimeout(timer);
          process.exit(0);
        }
      } else {
        dbg('exit-event-acked', { result: frame && frame.result });
        sock.destroy();
        clearTimeout(timer);
        process.exit(0);
      }
    }
  });
  sock.on('error', (err) => {
    dbg('exit-socket-error', { err: err && err.message });
    clearTimeout(timer);
    process.exit(0);
  });
  sock.on('close', () => { clearTimeout(timer); process.exit(0); });
}

// Hook failures must never break the agent CLI's own lifecycle pipeline.
main().catch(() => process.exit(0));
