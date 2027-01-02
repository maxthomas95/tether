import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IPC } from '../../shared/constants';
import { createHarness, makeElectronMockBase, type IpcRegistry } from './ipc-test-harness.test-helper';

const mocks = vi.hoisted(() => ({
  readSessionGitDiff: vi.fn(),
  buildSessionHandoffContext: vi.fn(),
  searchTranscripts: vi.fn(),
  readTranscriptPreview: vi.fn(),
  shellOpen: vi.fn(),
  shellWrite: vi.fn(),
  shellResize: vi.fn(),
  shellKill: vi.fn(),
  addLifecycleObserver: vi.fn(),
  getSession: vi.fn(),
}));

const registry = vi.hoisted<IpcRegistry>(() => ({
  handlers: new Map(),
  listeners: new Map(),
}));

vi.mock('electron', () => makeElectronMockBase(registry));
vi.mock('../git/session-diff', () => ({
  readSessionGitDiff: mocks.readSessionGitDiff,
  buildSessionHandoffContext: mocks.buildSessionHandoffContext,
}));
vi.mock('../transcripts/transcript-search', () => ({
  searchTranscripts: mocks.searchTranscripts,
  readTranscriptPreview: mocks.readTranscriptPreview,
}));
vi.mock('../session/companion-shell-manager', () => ({
  companionShellManager: {
    open: mocks.shellOpen,
    write: mocks.shellWrite,
    resize: mocks.shellResize,
    kill: mocks.shellKill,
  },
}));
vi.mock('../session/session-manager', () => ({
  sessionManager: {
    addLifecycleObserver: mocks.addLifecycleObserver,
    getSession: mocks.getSession,
  },
}));

import { registerWorkflowHandlers } from './workflow-handlers';

const harness = createHarness(registry);

beforeEach(() => {
  harness.reset();
  vi.clearAllMocks();
  registerWorkflowHandlers(harness.ctx);
});

describe('registerWorkflowHandlers', () => {
  it('routes git diff, handoff context, and transcript search/preview IPC channels', async () => {
    const fakeSession = { id: 's1', workingDir: '/repo' };
    mocks.getSession.mockImplementation((id: string) => (id === 's1' ? fakeSession : undefined));
    mocks.readSessionGitDiff.mockResolvedValue({ isRepo: true, mode: 'working', files: [] });
    mocks.buildSessionHandoffContext.mockResolvedValue({ sessionId: 's1' });
    mocks.searchTranscripts.mockResolvedValue({ hits: [], elapsedMs: 5, truncated: false });
    mocks.readTranscriptPreview.mockResolvedValue({ cliTool: 'claude', sessionId: 'id-1', entries: [] });

    await harness.invoke(IPC.SESSION_GIT_DIFF, 's1', 'working');
    expect(mocks.readSessionGitDiff).toHaveBeenCalledWith(fakeSession, 'working');

    await harness.invoke(IPC.SESSION_GIT_DIFF, 's1', 'invalid');
    expect(mocks.readSessionGitDiff).toHaveBeenCalledWith(fakeSession, 'since-launch');

    await harness.invoke(IPC.SESSION_HANDOFF_CONTEXT, 's1');
    expect(mocks.buildSessionHandoffContext).toHaveBeenCalledWith(fakeSession);

    await harness.invoke(IPC.TRANSCRIPTS_SEARCH, 'keepalive', 'antigravity');
    expect(mocks.searchTranscripts).toHaveBeenCalledWith('keepalive', 'antigravity');

    await harness.invoke(IPC.TRANSCRIPTS_PREVIEW, 'claude', '/repo', 'id-1');
    expect(mocks.readTranscriptPreview).toHaveBeenCalledWith('claude', '/repo', 'id-1');
  });

  it('wires companion shell IPC channels and kills shells when parent session is removed', async () => {
    mocks.shellOpen.mockImplementation(async (_id, _cols, _rows, cbs) => {
      cbs.onData('s1', 'hello');
      cbs.onExit('s1', { exitCode: 0 });
      return { ok: true, alreadyRunning: false, shellLabel: 'bash' };
    });

    const opened = await harness.invoke(IPC.COMPANION_SHELL_OPEN, 's1', 90, 20);
    expect(opened).toEqual({ ok: true, alreadyRunning: false, shellLabel: 'bash' });
    expect(harness.send).toHaveBeenCalledWith(IPC.COMPANION_SHELL_DATA, 's1', 'hello');
    expect(harness.send).toHaveBeenCalledWith(IPC.COMPANION_SHELL_EXITED, 's1', { exitCode: 0 });

    harness.emit(IPC.COMPANION_SHELL_INPUT, 's1', 'ls\r');
    expect(mocks.shellWrite).toHaveBeenCalledWith('s1', 'ls\r');

    harness.emit(IPC.COMPANION_SHELL_RESIZE, 's1', 110, 25);
    expect(mocks.shellResize).toHaveBeenCalledWith('s1', 110, 25);

    await harness.invoke(IPC.COMPANION_SHELL_KILL, 's1');
    expect(mocks.shellKill).toHaveBeenCalledWith('s1');

    const observer = mocks.addLifecycleObserver.mock.calls[0]?.[0] as { onRemoved?: (id: string) => void };
    observer.onRemoved?.('s2');
    expect(mocks.shellKill).toHaveBeenCalledWith('s2');
  });
});
