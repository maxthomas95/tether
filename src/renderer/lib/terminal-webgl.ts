import type { Terminal } from '@xterm/xterm';
import { WebglAddon } from '@xterm/addon-webgl';

export type WebglFallbackReason = 'context-loss' | 'unsupported';

export interface AttachedWebgl {
  dispose: () => void;
}

export interface WebglAddonCtor {
  new (): {
    onContextLoss: (cb: () => void) => { dispose: () => void };
    dispose: () => void;
  };
}

/**
 * Attach xterm's optional WebGL renderer to a mounted terminal with automatic
 * DOM fallback on GPU context loss or unsupported hardware. Never called for
 * off-DOM background terminals.
 */
export function attachWebglRenderer(
  terminal: Terminal,
  onFallback?: (reason: WebglFallbackReason) => void,
  AddonCtor: WebglAddonCtor = WebglAddon,
): AttachedWebgl | null {
  let disposed = false;
  let addon: InstanceType<WebglAddonCtor> | null = null;
  let lossSub: { dispose: () => void } | null = null;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    try { lossSub?.dispose(); } catch { /* ignore */ }
    lossSub = null;
    try { addon?.dispose(); } catch { /* ignore */ }
    addon = null;
  };

  try {
    addon = new AddonCtor();
    lossSub = addon.onContextLoss(() => {
      dispose();
      onFallback?.('context-loss');
    });
    terminal.loadAddon(addon as unknown as WebglAddon);
    return { dispose };
  } catch {
    dispose();
    onFallback?.('unsupported');
    return null;
  }
}
