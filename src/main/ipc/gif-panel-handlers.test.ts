import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHarness, makeElectronMockBase, type IpcRegistry } from './ipc-test-harness.test-helper';

const registry = vi.hoisted<IpcRegistry>(() => ({ handlers: new Map(), listeners: new Map() }));
const mocks = vi.hoisted(() => ({
  db: { config: {} as Record<string, string> },
  saveDb: vi.fn(),
  showOpenDialog: vi.fn(),
  gif: {
    saved: undefined as unknown,
    persist: (() => {}) as (settings: unknown) => void,
    getSettings: vi.fn(() => ({ enabled: true })),
    updateSettings: vi.fn((patch: unknown) => patch),
    addSources: vi.fn((paths: string[]) => ({ sources: paths })),
    removeSource: vi.fn(),
    getLibrary: vi.fn(() => []),
    readImage: vi.fn(),
  },
}));

vi.mock('electron', () => ({ ...makeElectronMockBase(registry), dialog: { showOpenDialog: mocks.showOpenDialog } }));
vi.mock('../db/database', () => ({ getDb: () => mocks.db, saveDb: mocks.saveDb }));
vi.mock('../gif-panel/gif-panel-service', () => ({
  GifPanelService: class {
    constructor(saved: unknown, persist: (settings: unknown) => void) {
      mocks.gif.saved = saved;
      mocks.gif.persist = persist;
    }
    getSettings = mocks.gif.getSettings;
    updateSettings = mocks.gif.updateSettings;
    addSources = mocks.gif.addSources;
    removeSource = mocks.gif.removeSource;
    getLibrary = mocks.gif.getLibrary;
    readImage = mocks.gif.readImage;
  },
}));
import { IPC } from '../../shared/constants';
import { registerGifPanelHandlers } from './gif-panel-handlers';

const harness = createHarness(registry);

beforeEach(() => {
  harness.reset();
  vi.clearAllMocks();
  mocks.db.config = {};
});

describe('GIF panel handlers', () => {
  it('restores saved preferences and falls back to defaults when they are malformed', () => {
    mocks.db.config.gifPanel = JSON.stringify({ enabled: true, sources: ['/gifs'] });
    registerGifPanelHandlers(harness.ctx);
    expect(mocks.gif.saved).toEqual({ enabled: true, sources: ['/gifs'] });

    mocks.db.config.gifPanel = '{not json';
    registerGifPanelHandlers(harness.ctx);
    expect(mocks.gif.saved).toBeUndefined();

    mocks.db.config = {};
    registerGifPanelHandlers(harness.ctx);
    expect(mocks.gif.saved).toBeNull();
  });

  it('persists settings and rolls the stored value back when the save fails', () => {
    registerGifPanelHandlers(harness.ctx);

    mocks.gif.persist({ enabled: true });
    expect(mocks.db.config.gifPanel).toBe('{"enabled":true}');
    expect(mocks.saveDb).toHaveBeenCalledOnce();

    mocks.saveDb.mockImplementation(() => { throw new Error('disk full'); });
    expect(() => mocks.gif.persist({ enabled: false })).toThrow('disk full');
    expect(mocks.db.config.gifPanel).toBe('{"enabled":true}');

    mocks.db.config = {};
    expect(() => mocks.gif.persist({ enabled: false })).toThrow('disk full');
    expect(mocks.db.config).not.toHaveProperty('gifPanel');
  });

  it('routes each request to the service', async () => {
    registerGifPanelHandlers(harness.ctx);

    expect(await harness.invoke(IPC.GIF_PANEL_GET_SETTINGS)).toEqual({ enabled: true });
    await harness.invoke(IPC.GIF_PANEL_UPDATE_SETTINGS, { enabled: false });
    await harness.invoke(IPC.GIF_PANEL_REMOVE_SOURCE, '/gifs');
    await harness.invoke(IPC.GIF_PANEL_GET_LIBRARY);
    await harness.invoke(IPC.GIF_PANEL_READ_IMAGE, 'image-1');

    expect(mocks.gif.updateSettings).toHaveBeenCalledWith({ enabled: false });
    expect(mocks.gif.removeSource).toHaveBeenCalledWith('/gifs');
    expect(mocks.gif.getLibrary).toHaveBeenCalledOnce();
    expect(mocks.gif.readImage).toHaveBeenCalledWith('image-1');
  });

  it('adds only the folders the user picked in the dialog', async () => {
    registerGifPanelHandlers(harness.ctx);

    mocks.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    expect(await harness.invoke(IPC.GIF_PANEL_ADD_SOURCES, '/not/from/dialog')).toEqual({ enabled: true });
    expect(mocks.gif.addSources).not.toHaveBeenCalled();

    mocks.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/gifs/a', '/gifs/b'] });
    expect(await harness.invoke(IPC.GIF_PANEL_ADD_SOURCES)).toEqual({ sources: ['/gifs/a', '/gifs/b'] });
    expect(mocks.showOpenDialog.mock.calls[0][1].properties).toEqual(['openDirectory', 'multiSelections']);
  });

  it('rejects requests from other windows and from subframes', () => {
    registerGifPanelHandlers(harness.ctx);
    const mainWebContents = harness.ctx.mainWindow.webContents;

    for (const event of [{ sender: {}, senderFrame: {} }, { sender: mainWebContents, senderFrame: {} }]) {
      for (const channel of [IPC.GIF_PANEL_GET_SETTINGS, IPC.GIF_PANEL_READ_IMAGE, IPC.GIF_PANEL_ADD_SOURCES]) {
        expect(() => registry.handlers.get(channel)!(event)).toThrow('main window');
      }
    }
    expect(mocks.gif.getSettings).not.toHaveBeenCalled();
  });
});
