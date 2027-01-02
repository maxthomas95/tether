import { describe, expect, it, vi } from 'vitest';
import type { Terminal } from '@xterm/xterm';
import { attachWebglRenderer, type WebglAddonCtor } from './terminal-webgl';

describe('attachWebglRenderer', () => {
  it('loads WebglAddon and falls back cleanly on context loss', () => {
    const callbacks: Array<() => void> = [];
    const addonDispose = vi.fn();
    const subDispose = vi.fn();
    const FakeAddon = class {
      onContextLoss(cb: () => void) {
        callbacks.push(cb);
        return { dispose: subDispose };
      }
      dispose = addonDispose;
    } as unknown as WebglAddonCtor;

    const loadAddon = vi.fn();
    const terminal = { loadAddon } as unknown as Terminal;
    const onFallback = vi.fn();

    const attached = attachWebglRenderer(terminal, onFallback, FakeAddon);
    expect(attached).not.toBeNull();
    expect(loadAddon).toHaveBeenCalledOnce();

    callbacks[0]?.();
    expect(addonDispose).toHaveBeenCalledOnce();
    expect(subDispose).toHaveBeenCalledOnce();
    expect(onFallback).toHaveBeenCalledWith('context-loss');

    // Calling dispose again after context loss is a safe no-op
    attached?.dispose();
    expect(addonDispose).toHaveBeenCalledOnce();
  });

  it('reports unsupported when WebGL initialization throws', () => {
    const FailingAddon = class {
      onContextLoss() {
        return { dispose: () => {} };
      }
      dispose() {}
    } as unknown as WebglAddonCtor;

    const terminal = {
      loadAddon: () => { throw new Error('WebGL2 unavailable'); },
    } as unknown as Terminal;
    const onFallback = vi.fn();

    expect(attachWebglRenderer(terminal, onFallback, FailingAddon)).toBeNull();
    expect(onFallback).toHaveBeenCalledWith('unsupported');
  });
});
