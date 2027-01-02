import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ execFile: vi.fn(), cmd: vi.fn() }));
vi.mock('node:child_process', () => ({ execFile: mocks.execFile }));
vi.mock('./executable-resolver', () => ({ resolveWindowsSystemExecutable: mocks.cmd }));
vi.mock('../logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn() }) }));

import { missingPathEntries, parseRegistryPath, refreshWindowsPath } from './windows-path';

const MACHINE = 'HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment';
const USER = 'HKEY_CURRENT_USER\\Environment';

function registry(machine: string[], user: string[]): string {
  return ['', MACHINE, ...machine.map(line => `    ${line}`), '', '', USER, ...user.map(line => `    ${line}`), '', ''].join('\r\n');
}

describe('parseRegistryPath', () => {
  it('reads the system PATH, then the user PATH, and expands variables', () => {
    const output = registry(
      ['ComSpec    REG_EXPAND_SZ    %SystemRoot%\\system32\\cmd.exe', 'Path    REG_EXPAND_SZ    %SystemRoot%\\system32;C:\\Program Files\\Git\\cmd'],
      ['Path    REG_SZ    C:\\Users\\me\\.grok\\bin;'],
    );
    expect(parseRegistryPath(output, { SystemRoot: 'C:\\Windows' })).toEqual([
      'C:\\Windows\\system32', 'C:\\Program Files\\Git\\cmd', 'C:\\Users\\me\\.grok\\bin', '',
    ]);
  });

  it('expands a variable that was registered after this process started', () => {
    const output = registry([], ['Path    REG_EXPAND_SZ    %PNPM_HOME%;C:\\tools', 'PNPM_HOME    REG_EXPAND_SZ    %LOCALAPPDATA%\\pnpm']);
    expect(parseRegistryPath(output, { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }))
      .toEqual(['C:\\Users\\me\\AppData\\Local\\pnpm', 'C:\\tools']);
  });

  it('keeps non-English folder names and leaves unknown or circular variables alone', () => {
    const output = registry([], ['LOOP    REG_EXPAND_SZ    %LOOP%', 'Path    REG_EXPAND_SZ    C:\\Users\\café\\日本;%NOPE%\\bin;%LOOP%\\bin']);
    expect(parseRegistryPath(output, {})).toEqual(['C:\\Users\\café\\日本', '%NOPE%\\bin', '%LOOP%\\bin']);
  });

  it('returns nothing for an empty PATH or an error message', () => {
    expect(parseRegistryPath(registry(['Path    REG_SZ    '], []), {})).toEqual(['']);
    expect(parseRegistryPath('ERROR: The system was unable to find the specified registry key or value.\r\n', {})).toEqual([]);
  });
});

describe('missingPathEntries', () => {
  it('returns only new folders, ignoring case, slashes, quotes and repeats', () => {
    expect(missingPathEntries('C:\\Windows\\;"C:\\Program Files\\Git\\cmd"', [
      'c:\\windows', 'C:/Program Files/Git/cmd/', 'C:\\new', 'C:\\NEW\\', '\\\\server\\share\\bin',
    ])).toEqual(['C:\\new', '\\\\server\\share\\bin']);
  });

  it('skips relative, empty, unexpanded and device entries', () => {
    expect(missingPathEntries('', ['', '.', 'bin', '\\bin', 'C:bin', '%NOPE%\\bin', '\\\\?\\C:\\bin', '\\\\.\\pipe'])).toEqual([]);
  });
});

describe('refreshWindowsPath', () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  const originalPath = process.env.PATH;
  const setPlatform = (value: string) => Object.defineProperty(process, 'platform', { ...platform, value });

  beforeEach(() => {
    vi.clearAllMocks();
    setPlatform('win32');
    mocks.cmd.mockReturnValue('C:\\Windows\\System32\\cmd.exe');
    process.env.PATH = 'C:\\old';
  });
  afterEach(() => {
    Object.defineProperty(process, 'platform', platform);
    process.env.PATH = originalPath;
  });

  const answer = (output: string, error: Error | null = null) =>
    mocks.execFile.mockImplementation((_file, _args, _options, callback) => callback(error, output));

  it('adds new folders after the ones it already had', async () => {
    answer(registry(['Path    REG_SZ    C:\\system'], ['Path    REG_SZ    C:\\old;C:\\Users\\me\\.grok\\bin']));
    await refreshWindowsPath();
    expect(process.env.PATH).toBe('C:\\old;C:\\system;C:\\Users\\me\\.grok\\bin');
    await refreshWindowsPath();
    expect(process.env.PATH).toBe('C:\\old;C:\\system;C:\\Users\\me\\.grok\\bin');
  });

  it.each([['', 'C:\\system'], ['C:\\old;', 'C:\\old;C:\\system']])('joins cleanly onto %j', async (before, after) => {
    process.env.PATH = before;
    answer(registry(['Path    REG_SZ    C:\\system'], []));
    await refreshWindowsPath();
    expect(process.env.PATH).toBe(after);
  });

  it('uses what it could read when one of the two keys fails', async () => {
    answer(registry(['Path    REG_SZ    C:\\system'], []), new Error('exit 1'));
    await refreshWindowsPath();
    expect(process.env.PATH).toBe('C:\\old;C:\\system');
  });

  it('keeps PATH and does not reject when the lookup cannot run', async () => {
    answer('', new Error('timed out'));
    await expect(refreshWindowsPath()).resolves.toBeUndefined();
    mocks.execFile.mockImplementation(() => { throw new Error('spawn failed'); });
    await expect(refreshWindowsPath()).resolves.toBeUndefined();
    mocks.cmd.mockReturnValue(null);
    await expect(refreshWindowsPath()).resolves.toBeUndefined();
    expect(process.env.PATH).toBe('C:\\old');
  });

  it('shares one lookup between sessions that start together', async () => {
    let finish: (error: null, output: string) => void = () => {};
    mocks.execFile.mockImplementation((_file, _args, _options, callback) => { finish = callback; });
    const launches = [refreshWindowsPath(), refreshWindowsPath()];
    finish(null, registry(['Path    REG_SZ    C:\\system'], []));
    await Promise.all(launches);
    expect(mocks.execFile).toHaveBeenCalledTimes(1);
  });

  it.each(['linux', 'darwin'])('does nothing on %s', async value => {
    setPlatform(value);
    await refreshWindowsPath();
    expect(mocks.execFile).not.toHaveBeenCalled();
    expect(process.env.PATH).toBe('C:\\old');
  });
});
