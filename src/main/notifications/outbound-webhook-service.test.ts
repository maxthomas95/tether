import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_NOTIFICATION_PREFS, type NotificationPrefs, type SessionState } from '../../shared/types';
import { OutboundWebhookService, parseWebhookUrl } from './outbound-webhook-service';
import type { Session } from '../session/session-manager';

const envState = vi.hoisted(() => ({
  rows: new Map<string, { id: string; name: string }>(),
}));

const logState = vi.hoisted(() => ({ warn: vi.fn() }));

vi.mock('../logger', () => ({
  createLogger: () => ({ warn: logState.warn }),
}));

vi.mock('../db/environment-repo', () => ({
  getEnvironment: (id: string) => envState.rows.get(id) ?? null,
}));

vi.mock('../session/session-manager', () => ({
  sessionManager: {
    addLifecycleObserver: vi.fn(() => vi.fn()),
  },
}));

function prefs(overrides: Partial<NotificationPrefs['webhook']> = {}): NotificationPrefs {
  return {
    ...DEFAULT_NOTIFICATION_PREFS,
    webhook: {
      ...DEFAULT_NOTIFICATION_PREFS.webhook,
      url: 'https://example.test/tether?token=secret',
      ...overrides,
    },
  };
}

function session(overrides: Partial<Parameters<OutboundWebhookService['fire']>[1]> = {}) {
  return {
    id: 'sess-1',
    label: 'Feature work',
    workingDir: 'C:\\repo\\tether',
    state: 'waiting' as SessionState,
    cliTool: 'codex' as const,
    environmentId: 'env-1',
    waitingReason: 'permission' as const,
    notificationsMuted: false,
    parked: false,
    ...overrides,
  };
}

describe('parseWebhookUrl', () => {
  it('accepts only http and https URLs after trimming', () => {
    expect(parseWebhookUrl(' https://example.test/hook ')?.toString()).toBe('https://example.test/hook');
    expect(parseWebhookUrl('http://example.test/hook')?.protocol).toBe('http:');
    expect(parseWebhookUrl('')).toBeNull();
    expect(parseWebhookUrl('not a url')).toBeNull();
    expect(parseWebhookUrl('file:///tmp/hook')).toBeNull();
  });
});

describe('OutboundWebhookService', () => {
  it('posts a small stable payload for enabled events', async () => {
    envState.rows.set('env-1', { id: 'env-1', name: 'Dev VM' });
    const fetchImpl = vi.fn<typeof fetch>(async () => ({ ok: true } as Response));
    const service = new OutboundWebhookService({
      getPrefs: () => prefs(),
      fetchImpl,
      now: () => new Date('2026-07-05T12:00:00.000Z'),
    });

    await expect(service.fire('waiting', session())).resolves.toBe(true);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith('https://example.test/tether?token=secret', expect.objectContaining({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    }));
    const body = JSON.parse(fetchImpl.mock.calls[0]![1]!.body as string);
    expect(body).toEqual({
      event: 'waiting',
      timestamp: '2026-07-05T12:00:00.000Z',
      session: {
        id: 'sess-1',
        label: 'Feature work',
        workingDir: 'C:\\repo\\tether',
        state: 'waiting',
        cliTool: 'codex',
        environmentId: 'env-1',
        environmentName: 'Dev VM',
        waitingReason: 'permission',
      },
    });
    expect(JSON.stringify(body)).not.toContain('secret=');
  });

  it('gates posts by per-event prefs', async () => {

    const fetchImpl = vi.fn<typeof fetch>(async () => ({ ok: true } as Response));
    const service = new OutboundWebhookService({
      getPrefs: () => prefs({ onWaiting: false, onIdle: true }),
      fetchImpl,
    });

    await service.fire('waiting', session());
    await service.fire('idle', session({ state: 'idle', waitingReason: undefined }));

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('adds Bearer auth only when a webhook token is configured', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => ({ ok: true } as Response));
    const service = new OutboundWebhookService({
      getPrefs: () => prefs({ token: 'webhook-secret' }), fetchImpl,
    });
    await service.fire('waiting', session());
    expect(fetchImpl.mock.calls[0]![1]!.headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer webhook-secret',
    });

    const withoutToken = new OutboundWebhookService({ getPrefs: () => prefs({ token: '' }), fetchImpl });
    await withoutToken.fire('waiting', session());
    expect(fetchImpl.mock.calls[1]![1]!.headers).toEqual({ 'Content-Type': 'application/json' });
  });

  it('does not send webhook tokens to remote HTTP origins and warns once', async () => {
    logState.warn.mockClear();
    const fetchImpl = vi.fn(async () => ({ ok: true } as Response));
    const service = new OutboundWebhookService({
      getPrefs: () => prefs({ url: 'http://insecure-webhook.example.test/hook?secret=value', token: 'webhook-secret' }),
      fetchImpl,
    });

    await expect(service.fire('waiting', session())).resolves.toBe(false);
    await expect(service.fire('waiting', session())).resolves.toBe(false);

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(logState.warn).toHaveBeenCalledTimes(1);
    expect(logState.warn).toHaveBeenCalledWith('Webhook token requires HTTPS or a loopback address; skipping');
  });

  it.each(['http://localhost:8780/hook', 'http://127.0.0.2/hook', 'http://[::1]:8780/hook'])(
    'allows a webhook token over loopback HTTP at %s',
    async url => {
      const fetchImpl = vi.fn<typeof fetch>(async () => ({ ok: true } as Response));
      const service = new OutboundWebhookService({ getPrefs: () => prefs({ url, token: 'webhook-secret' }), fetchImpl });

      await expect(service.fire('waiting', session())).resolves.toBe(true);

      expect(fetchImpl).toHaveBeenCalledOnce();
    },
  );

  it('suppresses posts for muted sessions', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => ({ ok: true } as Response));
    const service = new OutboundWebhookService({ getPrefs: () => prefs(), fetchImpl });

    await expect(service.fire('waiting', session({ notificationsMuted: true }))).resolves.toBe(false);

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('skips parked waits, idle, bells and failures without silencing another session', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => ({ ok: true } as Response));
    const service = new OutboundWebhookService({
      getPrefs: () => prefs({ onWaiting: true, onIdle: true, onBell: true, onDead: true }), fetchImpl,
    });
    for (const event of ['waiting', 'idle', 'bell', 'dead'] as const) {
      await expect(service.fire(event, session({ parked: true }))).resolves.toBe(false);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(service.fire('waiting', session({ id: 'other' }))).resolves.toBe(true);
  });

  it('no-ops for blank, invalid, and unsupported URLs', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => ({ ok: true } as Response));
    for (const url of ['', 'not a url', 'file:///tmp/hook']) {
      const service = new OutboundWebhookService({ getPrefs: () => prefs({ url }), fetchImpl });
      await expect(service.fire('waiting', session())).resolves.toBe(false);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('swallows POST failures without throwing', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => { throw new Error('network down'); });
    const service = new OutboundWebhookService({ getPrefs: () => prefs(), fetchImpl });

    await expect(service.fire('waiting', session())).resolves.toBe(false);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('maps dead state changes and bell events through their enabled flags', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => ({ ok: true } as Response));
    const service = new OutboundWebhookService({
      getPrefs: () => prefs({ onDead: true, onBell: true }),
      fetchImpl,
    });

    service.handleStateChanged(session({ state: 'stopped' }) as Session);
    service.handleStateChanged(session({ state: 'dead', waitingReason: undefined }) as Session);
    service.handleBell(session({ state: 'running', waitingReason: undefined }) as Session);
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const events = fetchImpl.mock.calls.map(call => JSON.parse(call[1]!.body as string).event);
    expect(events).toEqual(['dead', 'bell']);
  });
});
