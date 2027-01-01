// @vitest-environment jsdom
import React, { act, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RepoGroupPref, SessionInfo } from '../../shared/types';
import { namedGroupKey } from '../../shared/session-groups';
import { createView } from '../components/visibility.test-helper';
import { useSessionGroups } from './useSessionGroups';

const setGroup = vi.fn();
const savePrefs = vi.fn();
const notifyError = vi.fn();
const folder: RepoGroupPref = { environmentId: 'vm', workingDir: '~', pinned: true };
const ironkin: RepoGroupPref = { environmentId: 'vm', workingDir: namedGroupKey('g1'), pinned: false, displayName: 'Ironkin' };
const elsewhere: RepoGroupPref = { environmentId: 'other', workingDir: namedGroupKey('g9'), pinned: false, displayName: 'Lists' };

let view: ReturnType<typeof createView>;
let hook: ReturnType<typeof useSessionGroups>;
let prefs: RepoGroupPref[];

function Probe({ sessions, initial }: { sessions: SessionInfo[]; initial: RepoGroupPref[] }) {
  const [state, setState] = useState(initial);
  prefs = state;
  hook = useSessionGroups(sessions, state, setState, notifyError);
  return null;
}
const mount = (initial: RepoGroupPref[], sessions: Partial<SessionInfo>[] = []) =>
  view.render(React.createElement(Probe, { initial, sessions: sessions as SessionInfo[] }));

beforeEach(() => {
  view = createView();
  vi.clearAllMocks();
  setGroup.mockResolvedValue(undefined);
  savePrefs.mockResolvedValue(undefined);
  Object.assign(window, { electronAPI: { session: { setGroup }, repoGroup: { setPrefs: savePrefs } } });
});
afterEach(async () => { await view.dispose(); });

it('creates a group, keeps the other prefs, and moves the session in', async () => {
  await mount([folder, elsewhere]);
  await act(async () => { expect(await hook.moveToNewGroup('vm', 's1', '  Lists ')).toBe(true); });
  const created = prefs.find(pref => pref.environmentId === 'vm' && pref.displayName === 'Lists')!;
  expect(savePrefs).toHaveBeenCalledExactlyOnceWith('vm', [folder, created]);
  expect(prefs).toContain(elsewhere);
  expect(namedGroupKey(setGroup.mock.calls[0][1])).toBe(created.workingDir);
});

it('reuses a group with the same name and ignores a blank one', async () => {
  await mount([ironkin]);
  await act(async () => { await hook.moveToNewGroup('vm', 's1', 'IRONKIN'); });
  expect(setGroup).toHaveBeenCalledExactlyOnceWith('s1', 'g1');
  await act(async () => { expect(await hook.moveToNewGroup('vm', 's1', '  ')).toBe(false); });
  expect(savePrefs).not.toHaveBeenCalled();
});

it('does not move the session when the group could not be saved', async () => {
  savePrefs.mockRejectedValue(new Error('disk full'));
  await mount([folder]);
  await act(async () => { expect(await hook.moveToNewGroup('vm', 's1', 'New')).toBe(false); });
  expect(setGroup).not.toHaveBeenCalled();
  expect(prefs).toEqual([folder]);
  expect(notifyError).toHaveBeenCalledOnce();
});

it('returns sessions to their folders before forgetting a group', async () => {
  await mount([folder, ironkin], [{ id: 's1', groupId: 'g1' }, { id: 's2' }]);
  await act(async () => { await hook.removeGroup('vm', ironkin.workingDir); });
  expect(setGroup.mock.calls).toEqual([['s1', null]]);
  expect(prefs).toEqual([folder]);
});

it('keeps the group when a session could not be moved out, and never removes a folder group', async () => {
  setGroup.mockRejectedValue(new Error('gone'));
  await mount([folder, ironkin], [{ id: 's1', groupId: 'g1' }]);
  await act(async () => { await hook.removeGroup('vm', ironkin.workingDir); await hook.removeGroup('vm', '~'); });
  expect(savePrefs).not.toHaveBeenCalled();
  expect(prefs).toEqual([folder, ironkin]);
});
