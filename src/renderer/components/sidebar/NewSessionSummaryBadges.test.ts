import { describe, expect, it } from 'vitest';
import { formatBehaviorSummary, formatOverridesSummary } from './NewSessionSummaryBadges';

describe('NewSessionSummaryBadges', () => {
  it('summarizes active behavior toggles or falls back to Standard', () => {
    expect(formatBehaviorSummary({ alwaysOn: false, keepRunning: false, createWorktree: false }))
      .toEqual({ text: 'Standard', active: false });
    expect(formatBehaviorSummary({ alwaysOn: false, keepRunning: true, createWorktree: true }))
      .toEqual({ text: 'Worktree · Keep running', active: true });
    expect(formatBehaviorSummary({ alwaysOn: true, keepRunning: false, createWorktree: false }))
      .toEqual({ text: 'Always on', active: true });
  });

  it('summarizes profile, flag, and env counts or falls back to None', () => {
    expect(formatOverridesSummary({ profileName: null, activeFlagCount: 0, envCount: 0 }))
      .toEqual({ text: 'None', active: false });
    expect(formatOverridesSummary({ profileName: 'API Mode', activeFlagCount: 1, envCount: 2 }))
      .toEqual({ text: 'API Mode · 1 flag · 2 env', active: true });
    expect(formatOverridesSummary({ profileName: null, activeFlagCount: 3, envCount: 0 }))
      .toEqual({ text: '3 flags', active: true });
  });
});
