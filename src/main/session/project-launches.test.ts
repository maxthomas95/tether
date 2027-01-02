import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('../db/database');
import { getDb } from '../db/database';
import type { SessionInfo } from '../../shared/types';
import { forgetProjectLaunch, listProjectLaunches, rememberProjectLaunch } from './project-launches';
import { normalizeProjectLaunches } from './project-launches-normalize';

const session = (workingDir: string, over: Partial<SessionInfo> = {}) => ({ environmentId: 'vm', workingDir, cliTool: 'claude', ...over }) as SessionInfo;
const folders = () => listProjectLaunches().map(launch => launch.workingDir);

beforeEach(() => {
  getDb().projectLaunches = [];
  getDb().environments = [{ id: 'vm' }, { id: 'pc' }] as never;
});

it('keeps only the newest launch of a folder, most recent first', () => {
  rememberProjectLaunch(session('~/a', { launchSnapshotId: 'old' }));
  rememberProjectLaunch(session('~/b'));
  rememberProjectLaunch(session('~/a/', { cliTool: 'codex', launchSnapshotId: 'new' }), new Date('2027-01-02T00:00:00Z'));
  expect(listProjectLaunches()).toEqual([
    { environmentId: 'vm', workingDir: '~/a/', cliTool: 'codex', customCliBinary: undefined, launchSnapshotId: 'new', lastUsedAt: '2027-01-02T00:00:00.000Z' },
    expect.objectContaining({ workingDir: '~/b', cliTool: 'claude' }),
  ]);
});

it('treats the same folder on two machines as two projects, and ignores case only on Windows', () => {
  rememberProjectLaunch(session('/srv/App'));
  rememberProjectLaunch(session('/srv/app'));
  rememberProjectLaunch(session('/srv/app', { environmentId: 'pc' }));
  rememberProjectLaunch(session('C:\\Repo\\App', { environmentId: 'pc' }));
  rememberProjectLaunch(session('c:/repo/app/', { environmentId: 'pc' }));
  expect(folders()).toEqual(['c:/repo/app/', '/srv/app', '/srv/app', '/srv/App']);
});

it('remembers the project, not a worktree made for one session, and leaves always-on sessions out', () => {
  rememberProjectLaunch(session('/repo/app-feature', { worktreeOf: '/repo/app' }));
  rememberProjectLaunch(session('/repo/worker', { alwaysOnId: 'a' }));
  rememberProjectLaunch(session('  '));
  expect(folders()).toEqual(['/repo/app']);
});

it('keeps a busy machine from pushing out the folders of another', () => {
  rememberProjectLaunch(session('/pc', { environmentId: 'pc' }));
  for (let i = 0; i < 20; i++) rememberProjectLaunch(session(`/vm/${i}`));
  expect(folders()).toHaveLength(13);
  expect(folders()[0]).toBe('/vm/19');
  expect(folders()).toContain('/pc');
});

it('hides folders of a deleted environment and forgets on request', () => {
  rememberProjectLaunch(session('/a'));
  rememberProjectLaunch(session('/local', { environmentId: null }));
  getDb().environments = [];
  expect(folders()).toEqual(['/local']);
  forgetProjectLaunch(undefined, '/local/');
  expect(folders()).toEqual([]);
});

it('drops saved rows that could not be started', () => {
  const good = { environmentId: 'vm', workingDir: '/a', cliTool: 'codex', lastUsedAt: '2027-01-01T00:00:00.000Z' };
  expect(normalizeProjectLaunches([good, null, [], { ...good, workingDir: '' }, { ...good, cliTool: 'nope' }, { ...good, cliTool: 'custom' }]))
    .toEqual([{ ...good, customCliBinary: undefined, launchSnapshotId: undefined }]);
  expect(normalizeProjectLaunches('broken')).toEqual([]);
});
