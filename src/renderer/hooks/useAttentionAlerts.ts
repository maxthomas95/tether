import { useEffect, useRef, useState } from 'react';
import { DEFAULT_NOTIFICATION_PREFS, type NotificationPrefs, type SessionInfo, type SessionState, type StatusSource, type TaskbarBadgeState, type WaitingReason } from '../../shared/types';
import { isBlockedReason } from '../../shared/waiting-reason';
import type { AttentionItem } from '../utils/attention-queue';
import { playNotificationChime, type ChimeKind } from '../utils/notification-chime';

const CHIME_COALESCE_MS = 1_500;

export interface SessionStatusSnapshot {
  state: SessionState;
  waitingReason?: WaitingReason;
  statusSource?: StatusSource;
}

export function computeTaskbarBadge(
  attention: readonly AttentionItem[],
  enabled: boolean,
): TaskbarBadgeState {
  if (!enabled || attention.length === 0) return { kind: 'none', count: 0 };
  let blockedCount = 0;
  for (const item of attention) {
    if (item.kind === 'blocked') blockedCount++;
  }
  if (blockedCount > 0) return { kind: 'blocked', count: blockedCount };
  return { kind: 'finished', count: attention.length };
}

function sessionTransitionChime(
  prev: SessionStatusSnapshot,
  session: SessionInfo,
  prefs: Pick<NotificationPrefs, 'soundOnWaiting' | 'soundOnFinished'>,
): ChimeKind | null {
  if (session.state !== 'waiting') return null;
  if (isBlockedReason(session.waitingReason)) {
    const wasBlocked = prev.state === 'waiting' && isBlockedReason(prev.waitingReason);
    return !wasBlocked && prefs.soundOnWaiting ? 'waiting' : null;
  }
  if (!prefs.soundOnFinished || session.alwaysOnId || prev.state === session.state) return null;
  return session.waitingReason === 'done' || session.statusSource === 'estimated' ? 'finished' : null;
}

/**
 * Pick the highest-priority chime warranted by state transitions since the
 * previous render (`waiting` outranks `finished`), or null when silent.
 */
export function selectChimeKind(
  previous: ReadonlyMap<string, SessionStatusSnapshot>,
  sessions: readonly SessionInfo[],
  prefs: Pick<NotificationPrefs, 'soundOnWaiting' | 'soundOnFinished' | 'suppressWhenFocused'>,
  windowFocused: boolean,
): ChimeKind | null {
  if (!prefs.soundOnWaiting && !prefs.soundOnFinished) return null;
  if (prefs.suppressWhenFocused && windowFocused) return null;

  let finishedHit = false;
  for (const session of sessions) {
    const prev = previous.get(session.id);
    if (!prev || session.notificationsMuted || session.parked) continue;
    const hit = sessionTransitionChime(prev, session, prefs);
    if (hit === 'waiting') return 'waiting';
    if (hit === 'finished') finishedHit = true;
  }
  return finishedHit ? 'finished' : null;
}

function snapshotSessions(sessions: readonly SessionInfo[]): Map<string, SessionStatusSnapshot> {
  return new Map(sessions.map(session => [session.id, {
    state: session.state,
    waitingReason: session.waitingReason,
    statusSource: session.statusSource,
  }]));
}

/**
 * Keeps the Windows taskbar overlay badge aligned with the attention queue and
 * plays optional soft chimes on attention transitions, even when OS desktop
 * toasts are turned off.
 */
export function useAttentionAlerts(
  sessions: readonly SessionInfo[],
  attention: readonly AttentionItem[],
): void {
  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_NOTIFICATION_PREFS);
  const previousRef = useRef<Map<string, SessionStatusSnapshot> | null>(null);
  const lastChimeAtRef = useRef<Record<ChimeKind, number>>({ waiting: 0, finished: 0 });

  useEffect(() => {
    let active = true;
    const load = () => {
      window.electronAPI?.notifications?.getPrefs?.()
        .then(next => { if (active && next) setPrefs(next); })
        .catch(() => {});
    };
    load();
    window.addEventListener('tether:settings-changed', load);
    return () => {
      active = false;
      window.removeEventListener('tether:settings-changed', load);
    };
  }, []);

  useEffect(() => {
    window.electronAPI?.notifications?.setTaskbarBadge?.(
      computeTaskbarBadge(attention, prefs.taskbarBadge),
    );
  }, [attention, prefs.taskbarBadge]);

  useEffect(() => {
    return () => {
      window.electronAPI?.notifications?.setTaskbarBadge?.({ kind: 'none', count: 0 });
    };
  }, []);

  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = snapshotSessions(sessions);
    if (!previous) return;

    const kind = selectChimeKind(previous, sessions, prefs, document.hasFocus());
    if (!kind) return;

    const now = Date.now();
    if (now - lastChimeAtRef.current[kind] < CHIME_COALESCE_MS) return;
    lastChimeAtRef.current[kind] = now;
    playNotificationChime(kind);
  }, [sessions, prefs]);
}
