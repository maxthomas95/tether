import { expect, it } from 'vitest';
import { folderQueries, joinCoderDirectory, joinRemote, matchingFolders, parentRemote, splitCoderDirectory } from './remote-path';

it('walks down and up without changing the notation', () => {
  expect(joinRemote('~', 'repos')).toBe('~/repos');
  expect(joinRemote('~/repos/', 'app')).toBe('~/repos/app');
  expect(joinRemote('/', 'srv')).toBe('/srv');
  expect(parentRemote('~/repos/app', '/home/me')).toBe('~/repos');
  expect(parentRemote('~/repos', '/home/me')).toBe('~');
  expect(parentRemote('~', '/home/me')).toBe('/home');
  expect(parentRemote('~', '/root')).toBe('/');
  expect(parentRemote('/srv/', '/home/me')).toBe('/');
  expect(parentRemote('/', '/home/me')).toBeNull();
});

it('lists the typed folder, or its parent while a name is still being typed', () => {
  expect(folderQueries('~/re', false)).toEqual([{ folder: '~/re', filter: '' }, { folder: '~', filter: 're' }]);
  expect(folderQueries('/srv', false)).toEqual([{ folder: '/srv', filter: '' }, { folder: '/', filter: 'srv' }]);
  expect(folderQueries(' ~/repos// ', false)[0]).toEqual({ folder: '~/repos', filter: '' });
  expect(folderQueries('/', false)).toEqual([{ folder: '/', filter: '' }]);
  expect(folderQueries('~', false)).toEqual([{ folder: '~', filter: '' }]);
});

it('falls back to the home folder for anything that is not a remote path', () => {
  for (const text of ['', 'repos', String.raw`C:\repo`, '~other']) expect(folderQueries(text, false)).toEqual([{ folder: '~', filter: '' }]);
});

it('does not take ~ for the sign-in user’s home when the session runs as root', () => {
  expect(folderQueries('~/app', true)).toEqual([{ folder: '~', filter: '' }]);
  expect(folderQueries('/srv/app', true)[0]).toEqual({ folder: '/srv/app', filter: '' });
});

it('hides dot folders until a dot is typed', () => {
  const folders = [{ name: '.config' }, { name: 'Repos' }, { name: 'runbooks' }];
  expect(matchingFolders(folders, '').map(f => f.name)).toEqual(['Repos', 'runbooks']);
  expect(matchingFolders(folders, 're').map(f => f.name)).toEqual(['Repos']);
  expect(matchingFolders(folders, '.').map(f => f.name)).toEqual(['.config']);
});

it('reads and writes a Coder workspace with a folder', () => {
  expect(splitCoderDirectory('dev::~/app')).toEqual({ workspace: 'dev', folder: '~/app' });
  expect(splitCoderDirectory('dev')).toEqual({ workspace: 'dev', folder: '' });
  expect(joinCoderDirectory('dev', '~/app')).toBe('dev::~/app');
  expect(joinCoderDirectory('dev', '')).toBe('dev');
  expect(joinCoderDirectory('', '~/app')).toBe('');
});
