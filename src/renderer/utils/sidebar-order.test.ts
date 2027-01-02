import { describe, expect, it } from 'vitest';
import type { SessionInfo } from '../../shared/types';
import { namedGroupKey } from '../../shared/session-groups';
import { groupSessions, isHomeGroup, moveEnvironmentId, namedGroupsFor, withKnownGroups, orderEnvironments, reorderRepoPrefs, repoGroupKey, sessionsForEnvironment, sidebarSessionOrder, sortRepoGroupEntries, sortSessionsByPref, visibleSidebarSessions, visibleSessionAt, toggleSetMember } from './sidebar-order';

function session(id: string, workingDir: string, environmentId?: string, createdAt = id): SessionInfo {
  return { id, label: id, workingDir, environmentId: environmentId ?? null, state: 'running', createdAt } as SessionInfo;
}

const local = { id: 'env-local', type: 'local' as const };
const ssh = { id: 'env-ssh', type: 'ssh' as const };

describe('sidebar ordering', () => {
  it('lists sessions without an environment under the local one only', () => {
    const sessions = [session('a', '/repo'), session('b', '/repo', 'env-local'), session('c', '/repo', 'env-ssh')];
    expect(sessionsForEnvironment(local, sessions).map(s => s.id)).toEqual(['a', 'b']);
    expect(sessionsForEnvironment(ssh, sessions).map(s => s.id)).toEqual(['c']);
  });

  it('orders repo groups pinned first, then saved order, then path, without mutating the input', () => {
    const entries: [string, SessionInfo[]][] = [['/zeta', []], ['/alpha', []], ['/pinned', []], ['/ordered', []]];
    const sorted = sortRepoGroupEntries(entries, [
      { environmentId: 'env-local', workingDir: '/pinned', pinned: true, sortOrder: 5 },
      { environmentId: 'env-local', workingDir: '/ordered', pinned: false, sortOrder: 0 },
    ]);
    expect(sorted.map(entry => entry[0])).toEqual(['/pinned', '/ordered', '/alpha', '/zeta']);
    expect(entries.map(entry => entry[0])).toEqual(['/zeta', '/alpha', '/pinned', '/ordered']);
  });

  it('orders sessions by the saved order and sinks unsaved ones, oldest first', () => {
    const group = [session('new2', '/r', undefined, '2026-03'), session('x', '/r'), session('new1', '/r', undefined, '2026-02'), session('y', '/r')];
    const sorted = sortSessionsByPref({ environmentId: 'env-local', workingDir: '/r', orderedIds: ['y', 'x'] }, group);
    expect(sorted.map(s => s.id)).toEqual(['y', 'x', 'new1', 'new2']);
    expect(sortSessionsByPref(undefined, group)).toBe(group);
  });

  it('groups by working directory in first-seen order', () => {
    const grouped = groupSessions([session('a', '/one'), session('b', '/two'), session('c', '/one')]);
    expect(grouped.map(([dir, list]) => [dir, list.map(s => s.id)])).toEqual([['/one', ['a', 'c']], ['/two', ['b']]]);
  });

  it('flattens environments, repo groups and sessions in display order', () => {
    const sessions = [
      session('s1', '/b-repo'),
      session('s2', '/a-repo'),
      session('s3', '/b-repo'),
      session('r1', '/remote', 'env-ssh'),
      session('s4', '/c-repo', 'env-local'),
    ];
    const order = sidebarSessionOrder(
      [local, ssh],
      sessions,
      [{ environmentId: 'env-local', workingDir: '/c-repo', pinned: true, sortOrder: 0 }],
      [{ environmentId: 'env-local', workingDir: '/b-repo', orderedIds: ['s3', 's1'] }],
    );
    expect(order.map(s => s.id)).toEqual(['s4', 's2', 's3', 's1', 'r1']);
  });

  it('lists a session once even when two local environments would both claim it', () => {
    const order = sidebarSessionOrder([local, { id: 'env-local-2', type: 'local' }], [session('a', '/repo')], [], []);
    expect(order.map(s => s.id)).toEqual(['a']);
  });

  it('skips sessions hidden by collapsed repo groups and environments', () => {
    const environments = [local, ssh];
    const order = sidebarSessionOrder(environments, [
      session('visible', '/visible'),
      session('hidden-group', '/hidden-group'),
      session('hidden-environment', '/remote', 'env-ssh'),
    ], [], []);

    const visible = visibleSidebarSessions(
      order,
      environments,
      new Set(['env-ssh']),
      new Set([repoGroupKey('env-local', '/hidden-group')]),
    );

    expect(visible.map(session => session.id)).toEqual(['visible']);
  });

  it('picks the Nth visible session for Ctrl+1..9', () => {
    const inputs = {
      environments: [local, ssh],
      sessions: [session('a', '/a'), session('b', '/b'), session('r', '/remote', 'env-ssh')],
      repoGroupPrefs: [],
      sessionOrderPrefs: [],
      collapsedEnvironmentIds: new Set<string>(),
      collapsedRepoGroupKeys: new Set([repoGroupKey('env-local', '/a')]),
    };
    expect(visibleSessionAt(inputs, 0)?.id).toBe('b');
    expect(visibleSessionAt(inputs, 1)?.id).toBe('r');
    expect(visibleSessionAt(inputs, 2)).toBeUndefined();
  });

  it('toggles set members without mutating the input', () => {
    const original = new Set(['x']);
    expect([...toggleSetMember(original, 'y')]).toEqual(['x', 'y']);
    expect([...toggleSetMember(original, 'x')]).toEqual([]);
    expect([...original]).toEqual(['x']);
  });
});

it('keeps alias and pin metadata for open and absent groups when reordering', () => {
  const prefs = ['a', 'b', 'closed'].map(workingDir => ({ workingDir, environmentId: 'local', displayName: workingDir + ' name', pinned: true }));
  expect(reorderRepoPrefs('local', ['b', 'a'], prefs)).toEqual([{ ...prefs[1], sortOrder: 0 }, { ...prefs[0], sortOrder: 1 }, prefs[2]]);
});

describe('named groups', () => {
  const pref = (id: string, displayName: string, environmentId = 'env-ssh') =>
    ({ environmentId, workingDir: namedGroupKey(id), pinned: false, displayName });
  const prefs = [pref('g2', 'Zulu'), pref('g1', 'Alpha'), pref('g3', 'Elsewhere', 'env-local')];
  const grouped = (id: string, groupId?: string) => ({ ...session(id, '~', 'env-ssh'), groupId });

  it('splits sessions that share a folder and lists empty groups', () => {
    const entries = groupSessions([grouped('a', 'g1'), grouped('b'), grouped('c', 'g1')], prefs.slice(0, 2));
    expect(entries.map(([key, list]) => [key, list.map(s => s.id)])).toEqual([
      [namedGroupKey('g1'), ['a', 'c']], ['~', ['b']], [namedGroupKey('g2'), []],
    ]);
  });

  it('sorts named groups by name rather than id', () => {
    const named = [pref('1', 'Zulu'), pref('2', 'Alpha')];
    expect(sortRepoGroupEntries(groupSessions([], named), named).map(([key]) => key)).toEqual([namedGroupKey('2'), namedGroupKey('1')]);
    expect(namedGroupsFor('env-ssh', prefs)).toEqual([{ id: 'g1', name: 'Alpha' }, { id: 'g2', name: 'Zulu' }]);
  });

  it('lists a session under its folder when its group is gone, without changing the input', () => {
    const sessions = [grouped('a', 'g1'), grouped('b', 'gone')];
    expect(withKnownGroups(sessions, prefs).map(s => s.groupId)).toEqual(['g1', undefined]);
    expect(sessions[1].groupId).toBe('gone');
  });

  it('follows the named group when collapsed and for Ctrl+1..9', () => {
    const inputs = {
      environments: [ssh], sessions: [grouped('a', 'g1'), grouped('b')], repoGroupPrefs: prefs, sessionOrderPrefs: [],
      collapsedEnvironmentIds: new Set<string>(), collapsedRepoGroupKeys: new Set([repoGroupKey('env-ssh', namedGroupKey('g1'))]),
    };
    expect(visibleSessionAt(inputs, 0)?.id).toBe('b');
    expect(visibleSessionAt(inputs, 1)).toBeUndefined();
  });
});

describe('environment order', () => {
  const ids = ['local', 'vm', 'coder'];

  it('moves an environment above or below another', () => {
    expect(moveEnvironmentId(ids, 'coder', 'local', 'above')).toEqual(['coder', 'local', 'vm']);
    expect(moveEnvironmentId(ids, 'local', 'vm', 'below')).toEqual(['vm', 'local', 'coder']);
    expect(moveEnvironmentId(ids, 'local', 'coder', 'below')).toEqual(['vm', 'coder', 'local']);
    expect(ids).toEqual(['local', 'vm', 'coder']);
  });

  it('leaves the order alone for a self-drop or an unknown id', () => {
    expect(moveEnvironmentId(ids, 'vm', 'vm', 'above')).toEqual(ids);
    expect(moveEnvironmentId(ids, 'gone', 'vm', 'above')).toEqual(ids);
    expect(moveEnvironmentId(ids, 'vm', 'gone', 'below')).toEqual(ids);
  });

  it('sorts environments by id order, keeping omitted ones after it in their old order', () => {
    const environments = ['a', 'b', 'c', 'd'].map(id => ({ id }));
    expect(orderEnvironments(environments, ['c', 'a']).map(env => env.id)).toEqual(['c', 'a', 'b', 'd']);
    expect(environments.map(env => env.id)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('home folder', () => {
  const homeDir = String.raw`C:\Users\me`;
  const named = [{ environmentId: 'env-ssh', workingDir: '~', pinned: false, displayName: 'Errands' }];

  it.each([
    ['~', 'ssh', true], ['~/', 'ssh', true], ['', 'ssh', true], ['~/work', 'ssh', false], ['/home/me', 'ssh', false],
    [String.raw`c:\users\me\ `.trim(), 'local', true], [String.raw`C:\Users\me\app`, 'local', false], [homeDir, 'ssh', false],
    ['~', 'coder', false], [namedGroupKey('x'), 'local', false],
  ] as const)('recognizes %j on %s: %s', (key, type, expected) => {
    expect(isHomeGroup(key, [], { type, homeDir })).toBe(expected);
  });

  it('keeps its heading once the user has named it', () => {
    expect(isHomeGroup('~', named, { type: 'ssh', homeDir })).toBe(false);
  });

  it('comes first, before pinned folders, and cannot stay collapsed', () => {
    const prefs = [{ environmentId: 'env-ssh', workingDir: '/a', pinned: true }];
    const inputs = {
      environments: [ssh], sessions: [session('pinned', '/a', 'env-ssh'), session('home', '~', 'env-ssh')],
      repoGroupPrefs: prefs, sessionOrderPrefs: [], collapsedEnvironmentIds: new Set<string>(),
      collapsedRepoGroupKeys: new Set([repoGroupKey('env-ssh', '~')]), homeDir,
    };
    expect([0, 1, 2].map(index => visibleSessionAt(inputs, index)?.id)).toEqual(['home', 'pinned', undefined]);
  });
});
