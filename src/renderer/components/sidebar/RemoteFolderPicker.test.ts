// @vitest-environment jsdom
import { act, createElement, useState, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RemoteFolderListing } from '../../../shared/types';
import { RemoteFolderPicker } from './RemoteFolderPicker';

type Props = ComponentProps<typeof RemoteFolderPicker>;
let container: HTMLDivElement;
let root: Root;
let value: string;
let setValue: (value: string) => void;
const list = vi.fn<(environmentId: string, workspace: string, folder: string) => Promise<RemoteFolderListing | null>>();

const tree: Record<string, string[]> = { '~': ['repos', '.cache', 'scripts'], '~/repos': ['app*', 'api'], '/home': ['me'], '/home/me/repos': ['app*'], '/srv': [] };
const listing = (folder: string): RemoteFolderListing | null => tree[folder] ? {
  home: '/home/me', path: folder.replace('~', '/home/me'),
  folders: tree[folder].map(name => ({ name: name.replace('*', ''), isRepo: name.endsWith('*') })),
} : null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  list.mockReset().mockImplementation(async (_environment, _workspace, folder) => listing(folder));
  vi.stubGlobal('electronAPI', { remoteFolders: { list }, homeDir: '/' });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Harness({ start, ...props }: Partial<Props> & { start: string }) {
  [value, setValue] = useState(start);
  return createElement(RemoteFolderPicker, { environmentId: 'vm', recent: [], autoConnect: true, ...props, value, onChange: setValue });
}
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(300); });
async function render(start: string, props: Partial<Props> = {}) {
  await act(async () => root.render(createElement(Harness, { start, ...props })));
  await settle();
}
const buttons = () => [...container.querySelectorAll('button')];
const rows = () => [...container.querySelectorAll('.folder-picker-row')].map(row => row.textContent);
const click = async (text: string) => { act(() => buttons().find(button => button.textContent === text)!.click()); await settle(); };

it('opens folders by clicking and goes back up', async () => {
  await render('~');
  expect(rows()).toEqual(['Up one folder', 'repos', 'scripts']);
  await click('repos');
  expect(value).toBe('~/repos');
  expect(rows()).toEqual(['Up one folder', 'appGit repository', 'api']);
  await click('Up one folder');
  expect(value).toBe('~');
  expect(list).toHaveBeenCalledTimes(2);
  await click('Up one folder');
  expect(value).toBe('/home');
});

it('narrows the parent folder while a name is typed, and waits for a pause', async () => {
  await render('~/repos');
  act(() => setValue('~/repos/a'));
  act(() => setValue('~/repos/ap'));
  act(() => setValue('~/repos/app'));
  await settle();
  expect(list.mock.calls.map(call => call[2])).toEqual(['~/repos', '~/repos/app']);
  expect(rows()).toEqual(['appGit repository']);
  await act(async () => setValue('~/repos/zzz'));
  await settle();
  expect(container.textContent).toContain('No folder in ~/repos starts with “zzz”.');
});

it('offers recent folders without connecting to a machine until asked', async () => {
  await render('', { autoConnect: false, recent: ['~/repos/app', '~'], workspace: 'dev' });
  expect(list).not.toHaveBeenCalled();
  expect(buttons().map(button => button.textContent)).toEqual(['app', 'Home folder', 'Browse folders']);
  await click('app');
  expect(value).toBe('~/repos/app');
  expect(list).not.toHaveBeenCalled();
  await click('Browse folders');
  expect(list).toHaveBeenCalledWith('vm', 'dev', '~/repos/app');
});

it('picks full paths when the session runs as root, where ~ is another home', async () => {
  await render('~', { runsAsRoot: true });
  expect(container.textContent).toContain('runs as root');
  await click('repos');
  expect(value).toBe('/home/me/repos');
});

it('says why a machine cannot be read and tries again', async () => {
  list.mockRejectedValueOnce(new Error("Error invoking remote method 'remote-folders:list': Error: Connection refused"));
  await render('~');
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('this machine: Connection refused');
  await click('Try again');
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(rows()).toContain('repos');
});

it('ignores a slow answer for a folder that is no longer wanted', async () => {
  let answer!: (listing: RemoteFolderListing | null) => void;
  await render('~');
  list.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  await act(async () => setValue('~/repos'));
  await settle();
  await act(async () => setValue('/srv'));
  await settle();
  await act(async () => answer(listing('~/repos')));
  expect(rows()).toEqual(['Up one folder']);
  expect(container.textContent).toContain('No folders in here.');
});
