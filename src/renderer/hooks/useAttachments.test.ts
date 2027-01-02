// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EnvironmentInfo, SessionInfo } from '../../shared/types';
import { ASK_ABOVE_BYTES, PASTE_GAP_MS, useAttachments } from './useAttachments';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const environments: EnvironmentInfo[] = [
  { id: 'local', name: 'Local', type: 'local', config: {}, envVars: {}, sessionCount: 0 },
  { id: 'ssh', name: 'devbox', type: 'ssh', config: {}, envVars: {}, sessionCount: 0 },
];
const session = (id: string, environmentId: string | null, state: SessionInfo['state'] = 'running'): SessionInfo => ({
  id, environmentId, state, workingDir: '/p', label: id, createdAt: '',
});
const file = (name: string, size = 3) => {
  const made = new File(['abc'], name);
  Object.defineProperty(made, 'size', { value: size });
  return made;
};

const pasteInto = vi.fn();
const cancel = vi.fn();
const deliver = vi.fn();
let progress: (id: string, sent: number, total: number) => void;
let root: Root;
let hook: ReturnType<typeof useAttachments>;

function Harness({ sessions }: { sessions: SessionInfo[] }) {
  hook = useAttachments({ sessions, environments, pasteInto });
  return null;
}
const render = (sessions = [session('here', 'local'), session('there', 'ssh')]) =>
  act(async () => { root.render(createElement(Harness, { sessions })); });
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  deliver.mockImplementation(async (_id: string, _session: string, item: File) => `/up/${item.name}`);
  vi.stubGlobal('electronAPI', {
    attachments: { deliver, cancel, onProgress: (listener: typeof progress) => { progress = listener; return () => {}; } },
  });
  root = createRoot(document.createElement('div'));
  await render();
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('pastes a local file straight away, without showing a transfer', async () => {
  act(() => hook.attach('here', [file('a.txt')]));
  expect(hook.transfers).toEqual([]);
  await settle();
  expect(pasteInto.mock.calls).toEqual([['here', '/up/a.txt ']]);
});

it('pastes several files one at a time, across transfers too', async () => {
  act(() => { hook.attach('here', [file('a'), file('b')]); hook.attach('here', [file('c')]); });
  await settle();
  expect(pasteInto).toHaveBeenCalledTimes(1);
  await settle(PASTE_GAP_MS);
  expect(pasteInto).toHaveBeenCalledTimes(2);
  await settle(PASTE_GAP_MS);
  expect(pasteInto.mock.calls.map(([, text]) => text).sort()).toEqual(['/up/a ', '/up/b ', '/up/c ']);
});

it('shows progress over all files of a copy', async () => {
  const finish: Array<(text: string) => void> = [];
  deliver.mockImplementation(() => new Promise<string>(resolve => { finish.push(resolve); }));
  act(() => hook.attach('there', [file('a', 3), file('b', 100)]));
  expect(hook.transfers[0]).toMatchObject({ phase: 'copying', subject: '2 files', target: 'devbox', totalBytes: 3 + 100 });
  await act(async () => { finish[0]('/up/1'); await vi.advanceTimersByTimeAsync(0); });
  act(() => progress(deliver.mock.calls[1][0] as string, 50, 100));
  expect(hook.transfers[0].sentBytes).toBe(3 + 50);
  await act(async () => { finish[1]('/up/2'); await vi.advanceTimersByTimeAsync(PASTE_GAP_MS); });
  expect(hook.transfers).toEqual([]);
});

it('asks before a large copy and copies only after a yes', async () => {
  act(() => hook.attach('there', [file('big.iso', ASK_ABOVE_BYTES + 1)]));
  await settle();
  expect(hook.transfers[0].phase).toBe('confirm');
  expect(deliver).not.toHaveBeenCalled();
  act(() => hook.confirm(hook.transfers[0].id));
  await settle();
  expect(pasteInto).toHaveBeenCalledWith('there', '/up/big.iso ');
});

it('types nothing after a cancel, a failure or the end of the session', async () => {
  let finish!: (text: string) => void;
  deliver.mockImplementation(() => new Promise<string>(resolve => { finish = resolve; }));
  act(() => hook.attach('there', [file('a')]));
  act(() => hook.cancel(hook.transfers[0].id));
  expect(cancel).toHaveBeenCalledWith(deliver.mock.calls[0][0]);
  expect(hook.transfers).toEqual([]);
  await act(async () => { finish('/up/a'); await vi.advanceTimersByTimeAsync(0); });

  deliver.mockRejectedValueOnce(new Error("Error invoking remote method 'x': Error: The disk is full"));
  act(() => hook.attach('there', [file('a')]));
  await settle();
  expect(hook.transfers[0]).toMatchObject({ phase: 'failed' });
  expect(hook.transfers[0].error).toContain('The disk is full');
  act(() => hook.cancel(hook.transfers[0].id));

  act(() => hook.attach('there', [file('a')]));
  await render([session('there', 'ssh', 'stopped')]);
  await act(async () => { finish('/up/a'); await vi.advanceTimersByTimeAsync(0); });
  expect(hook.transfers[0].error).toContain('session ended');
  expect(pasteInto).not.toHaveBeenCalled();
  act(() => hook.attach('there', [file('b')]));
  expect(hook.transfers).toHaveLength(1);
});
