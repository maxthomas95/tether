import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  envRow: undefined as unknown,
  exec: vi.fn(),
  get: vi.fn(),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('electron', () => ({
  app: {
    getPath: () => '.',
  },
}));

vi.mock('../db/environment-repo', () => ({
  getEnvironment: () => (mocks.envRow === undefined
    ? { id: 'env', type: 'coder', name: 'Coder', config: JSON.stringify(mocks.config) }
    : mocks.envRow),
}));
vi.mock('../logger', () => ({ createLogger: () => mocks.log }));
vi.mock('node:child_process', () => ({ execFile: mocks.exec }));
vi.mock('node:https', () => ({ get: mocks.get }));
vi.mock('node:http', () => ({ get: mocks.get }));

import { createCoderWorkspace, getCoderTemplateParams, listCoderTemplates, listCoderWorkspaces, redactCoderCreateArgsForLog, resolveCoderBinary } from './workspace-service';

const ptyModule: typeof import('node-pty') = require('node-pty');
let data: (value: string) => void;
let exit: (event: { exitCode: number }) => void;
let spawn: ReturnType<typeof vi.spyOn>;
let kill: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.config = {};
  mocks.envRow = undefined;
  mocks.exec.mockImplementation((_binary, args, _options, callback) => {
    const stdout = args[0] === 'whoami' ? JSON.stringify({ url: 'https://coder.example.test/' })
      : args[0] === 'tokens' ? 'fixture-api-token\n' : '[]';
    callback(null, stdout, '');
  });
  kill = vi.fn();
  spawn = vi.spyOn(ptyModule, 'spawn').mockReturnValue({
    kill,
    onData: (callback: typeof data) => { data = callback; },
    onExit: (callback: typeof exit) => { exit = callback; },
  } as unknown as import('node-pty').IPty);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function apiReply(statusCode: number, body: string) {
  mocks.get.mockImplementation((_url, _options, callback) => {
    const request = new EventEmitter();
    Promise.resolve().then(() => {
      const response = Object.assign(new EventEmitter(), { statusCode });
      callback(response);
      response.emit('data', Buffer.from(body));
      response.emit('end');
    });
    return request;
  });
}

const createOptions = { environmentId: 'env', workspaceName: 'review-workspace', templateName: 'dev', parameters: { api_key: 'fixture-secret' } };

describe('workspace-service', () => {
  it('redacts coder create parameter values from log args', () => {
    expect(redactCoderCreateArgsForLog([
      'create',
      'ws',
      '--template',
      'tmpl',
      '--parameter',
      'api_key=secret-token',
      '--parameter',
      'size=large',
    ])).toEqual([
      'create',
      'ws',
      '--template',
      'tmpl',
      '--parameter',
      'api_key=[redacted]',
      '--parameter',
      'size=[redacted]',
    ]);
  });

  it('keeps valid workspaces and normalizes malformed fields', async () => {
    mocks.exec.mockImplementation((_binary, _args, _options, callback) => callback(null, JSON.stringify([
      { name: 'dev', owner_name: 'alice', latest_build: { status: 'running' } },
      { name: 'fallback', owner: 'bob', status: 'stopped' },
      { name: 'partial', owner: 123, latest_build: { status: {} } },
      { name: 123 },
    ]), ''));
    expect(await listCoderWorkspaces('env')).toEqual([
      { name: 'dev', owner: 'alice', status: 'running' },
      { name: 'fallback', owner: 'bob', status: 'stopped' },
      { name: 'partial', owner: '', status: 'unknown' },
    ]);
    expect(mocks.exec).toHaveBeenCalledWith('coder', ['list', '--output', 'json'], expect.objectContaining({ timeout: 10_000 }), expect.any(Function));
  });

  it('reports CLI errors and malformed JSON instead of treating them as no workspaces', async () => {
    mocks.exec.mockImplementationOnce((_binary, _args, _options, callback) => callback(new Error('exit 1'), '', 'login required'));
    await expect(listCoderWorkspaces('env')).rejects.toThrow('login required');
    mocks.exec.mockImplementationOnce((_binary, _args, _options, callback) => callback(null, '{invalid', ''));
    await expect(listCoderWorkspaces('env')).rejects.toThrow('Failed to parse coder CLI output');
  });

  it('uses a short-lived token and verified TLS when reading template parameters', async () => {
    apiReply(200, JSON.stringify([
      { name: 'region', default_value: 'west', required: true, options: [{ name: 'West', value: 'west' }] },
      { name: 'temporary', ephemeral: true },
      null,
    ]));
    expect(await getCoderTemplateParams('env', 'version-id')).toEqual([
      { name: 'region', displayName: 'region', description: '', type: 'string', defaultValue: 'west', required: true, options: [{ name: 'West', value: 'west' }] },
    ]);
    expect(mocks.exec).toHaveBeenCalledWith('coder', ['tokens', 'create', '--lifetime', '5m'], expect.any(Object), expect.any(Function));
    expect(mocks.get).toHaveBeenCalledWith('https://coder.example.test/api/v2/templateversions/version-id/rich-parameters', {
      headers: { 'Coder-Session-Token': 'fixture-api-token' }, timeout: 10_000,
    }, expect.any(Function));
  });

  it.each([
    [403, '{}', 'Coder API returned 403'],
    [200, '{invalid', 'Failed to parse template parameters'],
  ])('reports template API failure (%i)', async (status, body, message) => {
    apiReply(status, body);
    await expect(getCoderTemplateParams('env', 'version-id')).rejects.toThrow(message);
  });

  it('fails a stalled parameter request when its socket times out', async () => {
    let request: EventEmitter & { destroy: ReturnType<typeof vi.fn> };
    mocks.get.mockImplementation(() => {
      request = Object.assign(new EventEmitter(), { destroy: vi.fn((error: Error) => request.emit('error', error)) });
      return request;
    });
    const rejected = expect(getCoderTemplateParams('env', 'version-id')).rejects.toThrow('timed out');
    await vi.waitFor(() => expect(mocks.get).toHaveBeenCalled());
    request!.emit('timeout');
    await rejected;
    expect(request!.destroy).toHaveBeenCalledOnce();
  });

  it('reports progress and resolves only after successful workspace creation', async () => {
    const progress = vi.fn();
    const result = createCoderWorkspace(createOptions, progress);
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    data('\x1b[32mPlanning workspace\x1b[0m\r\n');
    expect(progress).toHaveBeenCalledExactlyOnceWith('Planning workspace');
    expect(spawn).toHaveBeenCalledWith('coder', ['create', 'review-workspace', '--template', 'dev', '--yes', '--parameter', 'api_key=fixture-secret'], expect.any(Object));
    exit({ exitCode: 0 });
    expect(await result).toEqual({ name: 'review-workspace', owner: 'me', status: 'starting' });
    expect(vi.getTimerCount()).toBe(0);
    expect(JSON.stringify(mocks.log.info.mock.calls)).not.toContain('fixture-secret');
  });

  it('kills creation that stalls on an interactive parameter prompt', async () => {
    const rejected = expect(createCoderWorkspace(createOptions)).rejects.toThrow('unsupplied parameters: region');
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    data('var region\r\nEnter a value:\r\n');
    await rejected;
    expect(kill).toHaveBeenCalledOnce();
    exit({ exitCode: 0 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('kills creation after the deadline and ignores its later success exit', async () => {
    const rejected = expect(createCoderWorkspace(createOptions)).rejects.toThrow('timed out after 5 minutes');
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(300_000);
    await rejected;
    expect(kill).toHaveBeenCalledOnce();
    exit({ exitCode: 0 });
  });

  it('includes useful failure output while redacting parameter values in the command', async () => {
    const result = createCoderWorkspace(createOptions);
    const rejected = expect(result).rejects.toThrow('coder create failed (exit 2)');
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    data('\x1b[31mError: template unavailable\x1b[0m\r\n');
    exit({ exitCode: 2 });
    await rejected;
    await expect(result).rejects.toThrow('api_key=[redacted]');
    await expect(result).rejects.not.toThrow('fixture-secret');
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('Coder environment and template handling', () => {
  function cli(replies: Record<string, unknown>) {
    mocks.exec.mockImplementation((_binary, args: string[], _options, callback) => {
      const reply = replies[args[0]];
      if (reply instanceof Error) callback(reply, '', reply.message);
      else callback(null, typeof reply === 'string' ? reply : JSON.stringify(reply ?? []), '');
    });
  }

  it('uses the configured coder binary, falling back to PATH', () => {
    expect(resolveCoderBinary('env')).toBe('coder');
    mocks.config = { binaryPath: '  /opt/coder/bin/coder  ' };
    expect(resolveCoderBinary('env')).toBe('/opt/coder/bin/coder');
    mocks.config = { binaryPath: '   ' };
    expect(resolveCoderBinary('env')).toBe('coder');
    mocks.envRow = { id: 'env', type: 'coder', name: 'Coder', config: '{not json' };
    expect(resolveCoderBinary('env')).toBe('coder');
  });

  it('names the environment problem for unknown or non-Coder environments', () => {
    mocks.envRow = null;
    expect(() => resolveCoderBinary('missing')).toThrow('Environment not found: missing');
    mocks.envRow = { id: 'vm', type: 'ssh', name: 'Linux VM', config: '{}' };
    expect(() => resolveCoderBinary('vm')).toThrow('Environment "Linux VM" (id vm) is type "ssh", not "coder".');
  });

  it('lists templates, unwrapping the CLI wrapper and skipping nameless entries', async () => {
    cli({ templates: [
      { Template: { name: 'dev', display_name: 'Dev box', description: 'Ubuntu', active_version_id: 'v1' } },
      { name: 'bare' },
      { Template: { display_name: 'no name' } },
    ] });
    await expect(listCoderTemplates('env')).resolves.toEqual([
      { name: 'dev', displayName: 'Dev box', description: 'Ubuntu', activeVersionId: 'v1' },
      { name: 'bare', displayName: 'bare', description: '', activeVersionId: '' },
    ]);
  });

  it('fills every template parameter the caller left out with its default', async () => {
    cli({
      templates: [{ Template: { name: 'dev', active_version_id: 'v1' } }],
      whoami: [{ url: 'https://coder.example.test' }],
      tokens: 'token\n',
    });
    apiReply(200, JSON.stringify([
      { name: 'api_key', default_value: '' },
      { name: 'region', default_value: 'west' },
      { name: 'cpu', default_value: '4' },
    ]));
    const result = createCoderWorkspace(createOptions);
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    expect(spawn.mock.calls[0][1]).toEqual(['create', 'review-workspace', '--template', 'dev', '--yes',
      '--parameter', 'api_key=fixture-secret', '--parameter', 'region=west', '--parameter', 'cpu=4']);
    exit({ exitCode: 0 });
    await result;
  });

  it.each([
    ['the template is not listed', { templates: [] }],
    ['the template has no active version', { templates: [{ name: 'dev' }] }],
    ['the CLI cannot list templates', { templates: new Error('offline') }],
    ['Coder auth fails', { templates: [{ name: 'dev', active_version_id: 'v1' }], whoami: new Error('not logged in') }],
  ])('still creates with only the supplied parameters when %s', async (_case, replies) => {
    cli(replies);
    const result = createCoderWorkspace(createOptions);
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    expect(spawn.mock.calls[0][1]).toEqual(['create', 'review-workspace', '--template', 'dev', '--yes', '--parameter', 'api_key=fixture-secret']);
    expect(mocks.log.warn).toHaveBeenCalled();
    exit({ exitCode: 0 });
    await result;
  });

  it.each([
    ['whoami output is not JSON', { whoami: '{oops' }, 'Failed to parse coder whoami output'],
    ['whoami has no URL', { whoami: [{}] }, 'Coder URL not found in whoami output'],
    ['the token cannot be created', { whoami: { url: 'https://c.test' }, tokens: new Error('forbidden') }, 'Failed to create Coder API token: forbidden'],
    ['the token is empty', { whoami: { url: 'https://c.test' }, tokens: '  ' }, 'Empty token from coder tokens create'],
  ])('reports why template parameters are unavailable when %s', async (_case, replies, message) => {
    cli(replies);
    await expect(getCoderTemplateParams('env', 'v1')).rejects.toThrow(message);
  });

  it('names a configured coder binary that does not exist instead of spawning it', async () => {
    cli({});
    mocks.config = { binaryPath: 'C:/missing/coder.exe' };
    await expect(createCoderWorkspace(createOptions)).rejects.toThrow('Configured Coder binary not found: C:/missing/coder.exe');
    expect(spawn).not.toHaveBeenCalled();
  });

  it('explains a spawn failure with the command and a PATH hint, without parameter values', async () => {
    cli({});
    spawn.mockImplementation(() => { throw new Error('File not found: '); });
    const error = await createCoderWorkspace(createOptions).then(() => { throw new Error('expected rejection'); }, (e: Error) => e);
    expect(error.message).toContain('coder create spawn failed: File not found:');
    expect(error.message).toContain('"coder" is not on the Electron main process PATH');
    expect(error.message).not.toContain('fixture-secret');
  });
});
