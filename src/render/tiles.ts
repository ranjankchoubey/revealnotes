/**
 * Ink is rendered into square tiles at power-of-two scales and kept, so panning only composites bitmaps and a
 * zoom re-renders what is on screen once. Tiles are opaque: paper, ruling and ink, blended exactly as on screen.
 */
import type { Bounds } from "../core/geometry";
import { LruCache } from "../core/lru";
import { clamp } from "../core/math";

/** Tile side in device px. */
export const TILE_PX = 512;
export const MIN_LEVEL = -12;
export const MAX_LEVEL = 6;

/** The level whose scale (2^level device px per document px) is nearest to [deviceScale]. */
export const levelFor = (deviceScale: number): number =>
  clamp(Math.round(Math.log2(Math.max(deviceScale, 1e-9))), MIN_LEVEL, MAX_LEVEL);

/** Document px covered by one tile side at [level]. */
export const tileSpan = (level: number): number => TILE_PX / 2 ** level;

export function tileRect(level: number, tx: number, ty: number): Bounds {
  const span = tileSpan(level);
  return { minX: tx * span, minY: ty * span, maxX: (tx + 1) * span, maxY: (ty + 1) * span };
}

/** Inclusive tile index range covering [b] at [level]. */
export function tilesCovering(b: Bounds, level: number): { tx0: number; ty0: number; tx1: number; ty1: number } {
  const span = tileSpan(level);
  return {
    tx0: Math.floor(b.minX / span),
    ty0: Math.floor(b.minY / span),
    tx1: Math.floor(b.maxX / span),
    ty1: Math.floor(b.maxY / span),
  };
}

export type TileCanvas = OffscreenCanvas | HTMLCanvasElement;

export interface Tile {
  readonly key: string;
  readonly level: number;
  readonly tx: number;
  readonly ty: number;
  readonly rect: Bounds;
  readonly canvas: TileCanvas;
  /** Holds a picture (perhaps an outdated one). */
  drawn: boolean;
  /** Needs rendering again: the picture, if any, is outdated. */
  stale: boolean;
}

const keyOf = (level: number, tx: number, ty: number): string => `${level}/${tx}/${ty}`;

export class TileCache {
  private readonly tiles: LruCache<string, Tile>;
  private readonly pool: TileCanvas[] = [];

  constructor(
    private readonly makeCanvas: () => TileCanvas,
    capacity: number,
  ) {
    this.tiles = new LruCache(capacity, (_, t) => this.pool.push(t.canvas));
  }

  get size(): number {
    return this.tiles.size;
  }

  /** How many tiles to keep. */
  setCapacity(n: number): void {
    this.tiles.resize(n);
  }

  /** The tile if it is cached (marks it recently used). */
  get(level: number, tx: number, ty: number): Tile | undefined {
    return this.tiles.get(keyOf(level, tx, ty));
  }

  peek(level: number, tx: number, ty: number): Tile | undefined {
    return this.tiles.peek(keyOf(level, tx, ty));
  }

  /** The cached tile, or a new empty, stale one. */
  obtain(level: number, tx: number, ty: number): Tile {
    const key = keyOf(level, tx, ty);
    const hit = this.tiles.get(key);
    if (hit) return hit;
    const canvas = this.pool.pop() ?? this.makeCanvas();
    if (canvas.width !== TILE_PX) canvas.width = TILE_PX;
    if (canvas.height !== TILE_PX) canvas.height = TILE_PX;
    const tile: Tile = { key, level, tx, ty, rect: tileRect(level, tx, ty), canvas, drawn: false, stale: true };
    this.tiles.set(key, tile);
    return tile;
  }

  /** Mark tiles touching [rect] (all tiles when null) as needing a fresh render. */
  invalidate(rect: Bounds | null): void {
    for (const [, t] of this.tiles.entries()) {
      if (t.stale) continue;
      if (rect && (t.rect.maxX < rect.minX || t.rect.minX > rect.maxX || t.rect.maxY < rect.minY || t.rect.minY > rect.maxY)) continue;
      t.stale = true;
    }
  }

  /** Mark tiles touching any of [rects] stale (one pass over the cache). */
  invalidateAll(rects: readonly Bounds[]): void {
    if (!rects.length) return;
    for (const [, t] of this.tiles.entries()) {
      if (t.stale) continue;
      for (const r of rects) {
        if (t.rect.maxX < r.minX || t.rect.minX > r.maxX || t.rect.maxY < r.minY || t.rect.minY > r.maxY) continue;
        t.stale = true;
        break;
      }
    }
  }

  /** Drop every tile (keeping canvases for reuse). */
  clear(): void {
    this.tiles.clear();
  }

  /** Release the canvases' memory (the renderer is going away). */
  dispose(): void {
    this.tiles.clear();
    for (const c of this.pool) {
      c.width = 0;
      c.height = 0;
    }
    this.pool.length = 0;
  }
}
