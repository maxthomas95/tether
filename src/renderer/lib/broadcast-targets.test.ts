import { describe, expect, it } from 'vitest';
import type { LayoutNode } from '../../shared/layout-types';
import {
  getDistinctBroadcastEnvironmentIds,
  getBroadcastSessionIds,
  getBroadcastPaneIds,
  wouldAddingSessionCrossBroadcastEnvironments,
  type BroadcastSessionLike,
} from './broadcast-targets';
import { buildConstrainedLayout, getLeaves, replaceSession, swapLeafSessions } from './layout-tree';

describe('broadcast input target helpers', () => {
  const sessions: BroadcastSessionLike[] = [
    { id: 's1', state: 'running', environmentId: null },
    { id: 's2', state: 'waiting', environmentId: 'ssh-a' },
    { id: 's3', state: 'dead', environmentId: 'ssh-a' },
    { id: 's4', state: 'stopped', environmentId: 'coder-b' },
  ];

  it('returns selected live sessions in layout order', () => {
    const root = buildConstrainedLayout(['s1', 's2', 's3', null])!;
    const selected = new Set(['s2', 's3', 's1']);

    expect(getBroadcastSessionIds(root, selected, sessions)).toEqual(['s1', 's2']);
  });

  it('deduplicates session ids if an invalid legacy layout has duplicates', () => {
    const root: LayoutNode = {
      type: 'split',
      id: 'split-1',
      direction: 'horizontal',
      ratio: 0.5,
      children: [
        { type: 'leaf', id: 'pane-a', sessionId: 's1' },
        { type: 'leaf', id: 'pane-b', sessionId: 's1' },
      ],
    };

    expect(getBroadcastSessionIds(root, new Set(['s1']), sessions)).toEqual(['s1']);
  });

  it('prunes dead, stopped, empty, and missing panes from the selection', () => {
    const root = buildConstrainedLayout(['s1', 's3', 's4', null])!;
    const leaves = getLeaves(root);
    const selected = new Set(['s1', 's3', 's4', 'missing']);
    const valid = getBroadcastSessionIds(root, selected, sessions);
    expect(Array.from(getBroadcastPaneIds(root, new Set(valid)))).toEqual([leaves[0].id]);
  });

  it.each([null, 'ssh-a', 'coder-b'])('never sends to a replacement session on %s', environmentId => {
    const root = buildConstrainedLayout(['s1', 'local'])!;
    const live = [...sessions, { id: 'local', state: 'running' as const, environmentId: null },
      { id: 'replacement', state: 'running' as const, environmentId }];
    const selected = new Set(['s1', 'local']);
    const [first, second] = getLeaves(root);
    expect(getBroadcastSessionIds(root, selected, live)).toEqual(['s1', 'local']);
    const next = replaceSession(root, second.id, 'replacement');
    expect(getBroadcastSessionIds(next, selected, live)).toEqual(['s1']);
    expect(getBroadcastPaneIds(next, selected)).toEqual(new Set([first.id]));
    const swapped = swapLeafSessions(root, first.id, second.id);
    expect(getBroadcastPaneIds(swapped, new Set(['s1']))).toEqual(new Set([second.id]));
  });

  it('returns an empty set when there is no layout', () => {
    expect(getBroadcastSessionIds(null, new Set(['pane-a']), sessions)).toEqual([]);
    expect(Array.from(getBroadcastPaneIds(null, new Set(['s1'])))).toEqual([]);
  });

  it('returns each selected environment once, preserving target order', () => {
    expect(getDistinctBroadcastEnvironmentIds([
      sessions[1], sessions[0], sessions[1], sessions[3],
    ])).toEqual(['ssh-a', null, 'coder-b']);
  });

  it('detects whether adding a session crosses target environments', () => {
    expect(wouldAddingSessionCrossBroadcastEnvironments([null], sessions[0])).toBe(false);
    expect(wouldAddingSessionCrossBroadcastEnvironments([null], sessions[1])).toBe(true);
    expect(wouldAddingSessionCrossBroadcastEnvironments(['ssh-a'], sessions[1])).toBe(false);
  });
});
