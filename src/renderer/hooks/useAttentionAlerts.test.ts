// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_NOTIFICATION_PREFS, type NotificationPrefs, type SessionInfo } from '../../shared/types';
import type { AttentionItem } from '../utils/attention-queue';
import { createView } from '../components/visibility.test-helper';

const playChime = vi.hoisted(() => vi.fn(() => true));
vi.mock('../utils/notification-chime', () => ({ playNotificationChime: playChime }));

import { computeTaskbarBadge, selectChimeKind, useAttentionAlerts } from './useAttentionAlerts';

function makeSession(overrides: Partial<SessionInfo> = {}): SessionInfo {
  return {
    id: 's1',
    environmentId: 'local',
    label: 'tether',
    workingDir: '/repo/tether',
    state: 'running',
    createdAt: '2027-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('computeTaskbarBadge', () => {
  it('prioritizes blocked over finished and clears when disabled or empty', () => {
    const finished: AttentionItem = { session: makeSession({ id: 'a' }), kind: 'finished' };
    const maybe: AttentionItem = { session: makeSession({ id: 'b' }), kind: 'maybe' };
    const blocked: AttentionItem = { session: makeSession({ id: 'c' }), kind: 'blocked' };

    expect(computeTaskbarBadge([], true)).toEqual({ kind: 'none', count: 0 });
    expect(computeTaskbarBadge([blocked], false)).toEqual({ kind: 'none', count: 0 });
    expect(computeTaskbarBadge([finished, maybe], true)).toEqual({ kind: 'finished', count: 2 });
    expect(computeTaskbarBadge([finished, blocked], true)).toEqual({ kind: 'blocked', count: 1 });
  });
});

describe('selectChimeKind', () => {
  const bothOn = { soundOnWaiting: true, soundOnFinished: true, suppressWhenFocused: true };

  it('detects waiting and finished transitions and prioritizes waiting', () => {
    const prev = new Map([
      ['a', { state: 'running' as const }],
      ['b', { state: 'running' as const }],
    ]);
    const next = [
      makeSession({ id: 'a', state: 'waiting', waitingReason: 'done', statusSource: 'reported' }),
      makeSession({ id: 'b', state: 'waiting', waitingReason: 'permission', statusSource: 'reported' }),
    ];
    expect(selectChimeKind(prev, next, bothOn, false)).toBe('waiting');
    expect(selectChimeKind(prev, [next[0]], bothOn, false)).toBe('finished');
  });

  it('respects focus suppression, mute, parked, and always-on rest', () => {
    const prev = new Map([['a', { state: 'running' as const }]]);
    const blocked = makeSession({ id: 'a', state: 'waiting', waitingReason: 'permission' });
    const done = makeSession({ id: 'a', state: 'waiting', waitingReason: 'done', statusSource: 'reported' });

    expect(selectChimeKind(prev, [blocked], bothOn, true)).toBeNull();
    expect(selectChimeKind(prev, [blocked], { ...bothOn, suppressWhenFocused: false }, true)).toBe('waiting');
    expect(selectChimeKind(prev, [{ ...blocked, notificationsMuted: true }], bothOn, false)).toBeNull();
    expect(selectChimeKind(prev, [{ ...blocked, parked: true }], bothOn, false)).toBeNull();
    expect(selectChimeKind(prev, [{ ...done, alwaysOnId: 'ao-1' }], bothOn, false)).toBeNull();
  });

  it('stays quiet for known plain prompts and unchanged blocks', () => {
    const prev = new Map([
      ['a', { state: 'running' as const }],
      ['b', { state: 'waiting' as const, waitingReason: 'permission' as const }],
    ]);
    const next = [
      makeSession({ id: 'a', state: 'waiting', waitingReason: 'idle', statusSource: 'reported' }),
      makeSession({ id: 'b', state: 'waiting', waitingReason: 'permission', statusSource: 'reported' }),
    ];
    expect(selectChimeKind(prev, next, bothOn, false)).toBeNull();
  });
});

describe('useAttentionAlerts hook', () => {
  let view: ReturnType<typeof createView>;
  let setTaskbarBadge: ReturnType<typeof vi.fn>;
  let prefs: NotificationPrefs;

  function Harness({ sessions, attention }: Readonly<{ sessions: SessionInfo[]; attention: AttentionItem[] }>) {
    useAttentionAlerts(sessions, attention);
    return null;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    view = createView();
    setTaskbarBadge = vi.fn();
    prefs = { ...DEFAULT_NOTIFICATION_PREFS, soundOnWaiting: true, soundOnFinished: true, suppressWhenFocused: false };
    window.electronAPI = {
      notifications: {
        getPrefs: vi.fn(async () => prefs),
        setTaskbarBadge,
      },
    } as unknown as typeof window.electronAPI;
  });

  afterEach(async () => { await view.dispose(); });

  it('pushes taskbar badge updates and clears on unmount', async () => {
    const blocked: AttentionItem = { session: makeSession(), kind: 'blocked' };
    await view.render(React.createElement(Harness, { sessions: [blocked.session], attention: [blocked] }));
    expect(setTaskbarBadge).toHaveBeenLastCalledWith({ kind: 'blocked', count: 1 });

    await view.dispose();
    expect(setTaskbarBadge).toHaveBeenLastCalledWith({ kind: 'none', count: 0 });
  });

  it('plays a chime on transition without chiming on initial mount', async () => {
    const running = makeSession({ state: 'running' });
    await view.render(React.createElement(Harness, { sessions: [running], attention: [] }));
    expect(playChime).not.toHaveBeenCalled();

    const blocked = makeSession({ state: 'waiting', waitingReason: 'permission', statusSource: 'reported' });
    await view.render(React.createElement(Harness, { sessions: [blocked], attention: [{ session: blocked, kind: 'blocked' }] }));
    expect(playChime).toHaveBeenCalledExactlyOnceWith('waiting');
  });

  it('reloads preferences on settings-changed', async () => {
    const blocked: AttentionItem = { session: makeSession(), kind: 'blocked' };
    await view.render(React.createElement(Harness, { sessions: [blocked.session], attention: [blocked] }));
    expect(setTaskbarBadge).toHaveBeenLastCalledWith({ kind: 'blocked', count: 1 });

    prefs = { ...prefs, taskbarBadge: false };
    await act(async () => { window.dispatchEvent(new CustomEvent('tether:settings-changed')); });
    expect(setTaskbarBadge).toHaveBeenLastCalledWith({ kind: 'none', count: 0 });
  });
});
