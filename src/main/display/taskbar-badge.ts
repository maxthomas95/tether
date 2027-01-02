import { nativeImage, type NativeImage } from 'electron';
import zlib from 'node:zlib';
import type { TaskbarBadgeKind, TaskbarBadgeState } from '../../shared/types';

const SIZE = 32;
const CENTER = (SIZE - 1) / 2;
const OUTER_RADIUS = 14.5;
const INNER_RADIUS = 12.5;

type Rgb = readonly [number, number, number];
const DARK_INK: Rgb = [17, 17, 27];
const BLOCKED_FILL: Rgb = [245, 158, 11];
const FINISHED_FILL: Rgb = [56, 189, 248];

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let bit = 0; bit < 8; bit++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([len, typeAndData, crc]);
}

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function blend(a: Rgb, b: Rgb, t: number): Rgb {
  const k = clamp01(t);
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
  ];
}

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : clamp01(((px - ax) * dx + (py - ay) * dy) / lengthSq);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function exclamationCoverage(x: number, y: number): number {
  const stemX = Math.max(0, Math.abs(x - CENTER) - 1.7);
  const stemY = Math.max(0, 6.5 - y, y - 18.2);
  const stemDist = Math.hypot(stemX, stemY);
  const dotDist = Math.hypot(x - CENTER, y - 22.8) - 2.05;
  return clamp01(0.7 - Math.min(stemDist, dotDist));
}

function checkmarkCoverage(x: number, y: number): number {
  const d1 = distanceToSegment(x, y, 9.4, 16.0, 13.8, 20.5);
  const d2 = distanceToSegment(x, y, 13.8, 20.5, 22.3, 11.1);
  return clamp01(2.1 - Math.min(d1, d2));
}

function badgePixelRgba(x: number, y: number, kind: Exclude<TaskbarBadgeKind, 'none'>): readonly [number, number, number, number] | null {
  const dist = Math.hypot(x - CENTER, y - CENTER);
  const outerAlpha = clamp01(OUTER_RADIUS - dist);
  if (outerAlpha <= 0) return null;

  const fill = kind === 'blocked' ? BLOCKED_FILL : FINISHED_FILL;
  const fillMix = clamp01(INNER_RADIUS - dist);
  let rgb = blend(DARK_INK, fill, fillMix);
  if (fillMix > 0) {
    const glyph = kind === 'blocked' ? exclamationCoverage(x, y) : checkmarkCoverage(x, y);
    if (glyph > 0) rgb = blend(rgb, DARK_INK, glyph * fillMix);
  }
  return [rgb[0], rgb[1], rgb[2], Math.round(outerAlpha * 255)];
}

/**
 * Render a 32x32 RGBA PNG overlay badge for the Windows taskbar (`!` for
 * sessions needing input, `✓` for unseen finished sessions). Pure Node zlib
 * encoding keeps it deterministic and free of external assets or endian issues.
 */
export function renderBadgePng(kind: Exclude<TaskbarBadgeKind, 'none'>): Buffer {
  const raw = Buffer.alloc(SIZE * (1 + SIZE * 4));

  for (let y = 0; y < SIZE; y++) {
    const rowStart = y * (1 + SIZE * 4);
    raw[rowStart] = 0; // filter: None
    for (let x = 0; x < SIZE; x++) {
      const rgba = badgePixelRgba(x, y, kind);
      if (!rgba) continue;
      const offset = rowStart + 1 + x * 4;
      raw[offset] = rgba[0];
      raw[offset + 1] = rgba[1];
      raw[offset + 2] = rgba[2];
      raw[offset + 3] = rgba[3];
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function describeTaskbarBadge(state: TaskbarBadgeState): string {
  if (state.kind === 'none' || state.count <= 0) return '';
  if (state.kind === 'blocked') {
    return state.count === 1 ? '1 session needs you' : `${state.count} sessions need you`;
  }
  return state.count === 1 ? '1 session finished' : `${state.count} sessions finished`;
}

export function normalizeTaskbarBadgeState(input: unknown): TaskbarBadgeState {
  if (!input || typeof input !== 'object') return { kind: 'none', count: 0 };
  const raw = input as { kind?: unknown; count?: unknown };
  const kind: TaskbarBadgeKind = raw.kind === 'blocked' || raw.kind === 'finished' ? raw.kind : 'none';
  const count = typeof raw.count === 'number' && Number.isFinite(raw.count)
    ? Math.max(0, Math.min(999, Math.floor(raw.count)))
    : 0;
  return kind === 'none' || count === 0 ? { kind: 'none', count: 0 } : { kind, count };
}

export interface TaskbarBadgeWindow {
  isDestroyed(): boolean;
  setOverlayIcon?(overlay: NativeImage | null, description: string): void;
}

export interface TaskbarBadgeControllerOptions {
  platform?: NodeJS.Platform;
  createImage?: (png: Buffer) => NativeImage;
}

export class TaskbarBadgeController {
  private readonly platform: NodeJS.Platform;
  private readonly createImage: (png: Buffer) => NativeImage;
  private readonly icons = new Map<Exclude<TaskbarBadgeKind, 'none'>, NativeImage>();
  private lastKey: string | null = null;

  constructor(private readonly win: TaskbarBadgeWindow, opts: TaskbarBadgeControllerOptions = {}) {
    this.platform = opts.platform ?? process.platform;
    this.createImage = opts.createImage ?? (png => nativeImage.createFromBuffer(png, { width: SIZE, height: SIZE, scaleFactor: 2 }));
  }

  apply(raw: unknown): void {
    if (this.platform !== 'win32') return;
    if (this.win.isDestroyed() || typeof this.win.setOverlayIcon !== 'function') return;

    const state = normalizeTaskbarBadgeState(raw);
    const key = `${state.kind}:${state.count}`;
    if (key === this.lastKey) return;
    this.lastKey = key;

    if (state.kind === 'none') {
      this.win.setOverlayIcon(null, '');
      return;
    }

    let icon = this.icons.get(state.kind);
    if (!icon) {
      icon = this.createImage(renderBadgePng(state.kind));
      this.icons.set(state.kind, icon);
    }
    this.win.setOverlayIcon(icon, describeTaskbarBadge(state));
  }
}
