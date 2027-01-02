import { describe, expect, it, vi } from 'vitest';
import type { NativeImage } from 'electron';

vi.mock('electron', () => ({
  nativeImage: {
    createFromBuffer: vi.fn((buf: Buffer) => ({ __png: buf }) as unknown as NativeImage),
  },
}));

import {
  TaskbarBadgeController,
  describeTaskbarBadge,
  normalizeTaskbarBadgeState,
  renderBadgePng,
} from './taskbar-badge';

describe('renderBadgePng', () => {
  it('produces valid 32x32 RGBA PNGs with distinct artwork for blocked and finished', () => {
    const blocked = renderBadgePng('blocked');
    const finished = renderBadgePng('finished');

    for (const png of [blocked, finished]) {
      expect(png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true);
      expect(png.subarray(12, 16).toString('ascii')).toBe('IHDR');
      expect(png.readUInt32BE(16)).toBe(32);
      expect(png.readUInt32BE(20)).toBe(32);
    }
    expect(blocked.equals(finished)).toBe(false);
  });
});

describe('normalizeTaskbarBadgeState and descriptions', () => {
  it('sanitizes invalid payloads to none', () => {
    expect(normalizeTaskbarBadgeState(null)).toEqual({ kind: 'none', count: 0 });
    expect(normalizeTaskbarBadgeState({ kind: 'other', count: 5 })).toEqual({ kind: 'none', count: 0 });
    expect(normalizeTaskbarBadgeState({ kind: 'blocked', count: 0 })).toEqual({ kind: 'none', count: 0 });
    expect(normalizeTaskbarBadgeState({ kind: 'blocked', count: -3 })).toEqual({ kind: 'none', count: 0 });
    expect(normalizeTaskbarBadgeState({ kind: 'finished', count: 2.9 })).toEqual({ kind: 'finished', count: 2 });
  });

  it('formats singular and plural descriptions', () => {
    expect(describeTaskbarBadge({ kind: 'none', count: 0 })).toBe('');
    expect(describeTaskbarBadge({ kind: 'blocked', count: 1 })).toBe('1 session needs you');
    expect(describeTaskbarBadge({ kind: 'blocked', count: 3 })).toBe('3 sessions need you');
    expect(describeTaskbarBadge({ kind: 'finished', count: 1 })).toBe('1 session finished');
    expect(describeTaskbarBadge({ kind: 'finished', count: 4 })).toBe('4 sessions finished');
  });
});

describe('TaskbarBadgeController', () => {
  it('applies, caches, deduplicates and clears overlay icons on Windows', () => {
    const setOverlayIcon = vi.fn();
    const createImage = vi.fn((buf: Buffer) => ({ size: buf.length }) as unknown as NativeImage);
    const controller = new TaskbarBadgeController(
      { isDestroyed: () => false, setOverlayIcon },
      { platform: 'win32', createImage },
    );

    controller.apply({ kind: 'blocked', count: 1 });
    controller.apply({ kind: 'blocked', count: 1 }); // duplicate no-op
    controller.apply({ kind: 'blocked', count: 2 }); // reuses cached icon
    controller.apply({ kind: 'finished', count: 1 });
    controller.apply({ kind: 'none', count: 0 });

    expect(createImage).toHaveBeenCalledTimes(2);
    expect(setOverlayIcon).toHaveBeenCalledTimes(4);
    expect(setOverlayIcon).toHaveBeenNthCalledWith(1, expect.anything(), '1 session needs you');
    expect(setOverlayIcon).toHaveBeenNthCalledWith(2, expect.anything(), '2 sessions need you');
    expect(setOverlayIcon).toHaveBeenNthCalledWith(3, expect.anything(), '1 session finished');
    expect(setOverlayIcon).toHaveBeenNthCalledWith(4, null, '');
  });

  it('no-ops on non-Windows platforms or destroyed windows', () => {
    const setOverlayIcon = vi.fn();
    new TaskbarBadgeController({ isDestroyed: () => false, setOverlayIcon }, { platform: 'darwin' })
      .apply({ kind: 'blocked', count: 1 });
    new TaskbarBadgeController({ isDestroyed: () => true, setOverlayIcon }, { platform: 'win32' })
      .apply({ kind: 'blocked', count: 1 });
    expect(setOverlayIcon).not.toHaveBeenCalled();
  });
});
