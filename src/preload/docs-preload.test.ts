import { beforeAll, describe, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({
  exposed: new Map<string, unknown>(),
  invoke: vi.fn(async () => ({ themes: [] })),
  on: vi.fn(),
  removeListener: vi.fn(),
}));

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (name: string, api: unknown) => { electron.exposed.set(name, api); } },
  ipcRenderer: { invoke: electron.invoke, on: electron.on, removeListener: electron.removeListener },
}));

interface DocsApi {
  listThemes(): Promise<unknown>;
  onThemeChanged(cb: (name: string, themes: unknown[]) => void): () => void;
  onNavigate(cb: (target: { page?: string; anchor?: string }) => void): () => void;
}
let api: DocsApi;

beforeAll(async () => {
  await import('./docs-preload');
  api = electron.exposed.get('docsAPI') as DocsApi;
});

describe('docs window bridge', () => {
  it('exposes only the docs API', () => {
    expect([...electron.exposed.keys()]).toEqual(['docsAPI']);
    expect(Object.keys(api).sort((a, b) => a.localeCompare(b))).toEqual(['listThemes', 'onNavigate', 'onThemeChanged']);
  });

  it('lists themes over IPC', async () => {
    await expect(api.listThemes()).resolves.toEqual({ themes: [] });
    expect(electron.invoke).toHaveBeenCalledWith('themes:list');
  });

  it.each([
    ['onThemeChanged', 'docs:theme-changed', ['nord', [{ name: 'x' }]], ['nord', [{ name: 'x' }]]],
    ['onNavigate', 'docs:navigate', [{ page: 'settings', anchor: 'vault' }], [{ page: 'settings', anchor: 'vault' }]],
  ] as const)('%s forwards %s without the IPC event and unsubscribes', (method, channel, payload, expected) => {
    const cb = vi.fn();
    const unsubscribe = (api[method] as (cb: (...args: unknown[]) => void) => () => void)(cb);
    const [registered, handler] = electron.on.mock.calls.at(-1)!;
    expect(registered).toBe(channel);
    (handler as (...args: unknown[]) => void)({ sender: 'ignored' }, ...payload);
    expect(cb).toHaveBeenCalledWith(...expected);
    unsubscribe();
    expect(electron.removeListener).toHaveBeenLastCalledWith(channel, handler);
  });
});
