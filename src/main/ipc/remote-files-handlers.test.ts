import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHarness, makeElectronMockBase, type IpcRegistry } from './ipc-test-harness.test-helper';
import { IPC } from '../../shared/constants';

const registry = vi.hoisted<IpcRegistry>(() => ({ handlers: new Map(), listeners: new Map() }));
vi.mock('electron', () => makeElectronMockBase(registry));
const mocks = vi.hoisted(() => ({
  getSession: vi.fn(), getEnvironment: vi.fn(), deliver: vi.fn(), list: vi.fn(),
  use: vi.fn((_id: string, _workspace: string, action: (shell: string) => unknown) => action('shell')),
}));
vi.mock('../session/session-manager', () => ({ sessionManager: { getSession: mocks.getSession } }));
vi.mock('../db/environment-repo', () => ({ getEnvironment: mocks.getEnvironment }));
vi.mock('../remote-files/attachment-service', () => ({ deliverAttachment: mocks.deliver }));
vi.mock('../remote-files/last-reply', () => ({ lastReply: vi.fn(async () => 'Done') }));
vi.mock('../remote-files/list-folders', () => ({ listFolders: mocks.list }));
vi.mock('../remote-files/remote-shell', () => ({ remoteShells: { use: mocks.use } }));

import { registerRemoteFilesHandlers } from './remote-files-handlers';

const harness = createHarness(registry);
const item = { name: 'a', path: 'C:/a' };
interface Options { signal: AbortSignal; onProgress: (sent: number, total: number) => void }

beforeEach(() => {
  vi.clearAllMocks();
  harness.reset();
  mocks.getSession.mockReturnValue({ state: 'running' });
  registerRemoteFilesHandlers(harness.ctx);
});

describe('remote files IPC', () => {
  it('refuses another window or an embedded frame', () => {
    const other = { sender: {}, senderFrame: {} };
    for (const channel of [IPC.ATTACHMENT_DELIVER, IPC.REMOTE_FOLDERS_LIST]) {
      expect(() => registry.handlers.get(channel)!(other, 't', 's', item)).toThrow('Tether window');
    }
    expect(mocks.deliver).not.toHaveBeenCalled();
    expect(mocks.use).not.toHaveBeenCalled();
  });

  it('delivers to a running session and limits progress messages, but always sends the last', async () => {
    mocks.deliver.mockImplementation(async (_session: unknown, _item: unknown, { onProgress }: Options) => {
      for (const sent of [1, 2, 3, 10]) onProgress(sent, 10);
      return '/up/a';
    });
    expect(await harness.invoke(IPC.ATTACHMENT_DELIVER, 't', 's', item)).toBe('/up/a');
    expect(harness.send.mock.calls).toEqual([
      [IPC.ATTACHMENT_PROGRESS, 't', 1, 10], [IPC.ATTACHMENT_PROGRESS, 't', 10, 10],
    ]);
    mocks.getSession.mockReturnValue({ state: 'stopped' });
    await expect(harness.invoke(IPC.ATTACHMENT_DELIVER, 't', 's', item)).rejects.toThrow('not running');
  });

  it('cancels only the transfer that was named', async () => {
    const signals: AbortSignal[] = [];
    mocks.deliver.mockImplementation((_session: unknown, _item: unknown, { signal }: Options) => {
      signals.push(signal);
      return new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('Cancelled'))); });
    });
    const first = harness.invoke(IPC.ATTACHMENT_DELIVER, 'one', 's', item);
    void harness.invoke(IPC.ATTACHMENT_DELIVER, 'two', 's', item);
    harness.emit(IPC.ATTACHMENT_CANCEL, 'one');
    harness.emit(IPC.ATTACHMENT_CANCEL, 'unknown');
    await expect(first).rejects.toThrow('Cancelled');
    expect(signals.map(signal => signal.aborted)).toEqual([true, false]);
  });

  it('lists folders on remote machines only', async () => {
    mocks.list.mockResolvedValue({ home: '/h', path: '/h', folders: [] });
    mocks.getEnvironment.mockReturnValue({ type: 'coder' });
    await harness.invoke(IPC.REMOTE_FOLDERS_LIST, 'e', 'dev', '~');
    expect(mocks.use).toHaveBeenLastCalledWith('e', 'dev', expect.any(Function));
    mocks.getEnvironment.mockReturnValue({ type: 'ssh' });
    await harness.invoke(IPC.REMOTE_FOLDERS_LIST, 'e', 'dev', '/srv');
    expect(mocks.use).toHaveBeenLastCalledWith('e', '', expect.any(Function));
    expect(mocks.list).toHaveBeenLastCalledWith('shell', '/srv');
    mocks.getEnvironment.mockReturnValue({ type: 'local' });
    await expect(harness.invoke(IPC.REMOTE_FOLDERS_LIST, 'e', '', '~')).rejects.toThrow('not a remote machine');
  });
});
