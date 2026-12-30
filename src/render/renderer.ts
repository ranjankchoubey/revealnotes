/**
 * Draws a scene on a canvas, outside React. The document and its looks are rendered into cached tiles (tiles.ts);
 * each frame composites the tiles on screen and then a live layer (lasso, laser, pen, items being revealed).
 * Frames run only when something changed, and tile rendering is spread over frames so input never waits on it.
 */
import { cssColor, type Rgba } from "../core/color";
import { inflate, type Bounds } from "../core/geometry";
import type { XDocument, XItem } from "../format/types";
import { paintBackdrop } from "./paint/backdrop";
import type { Ctx, PaintEnv } from "./paint/env";
import { bleedOf, paintItem } from "./paint/item";
import { ribbonPath } from "./paint/stroke";
import { ACCENT, NEW_INK, stepColor } from "./palette";
import { TILE_PX, TileCache, levelFor, tilesCovering, type Tile, type TileCanvas } from "./tiles";
import { visibleBounds, type View } from "./view";

/** Item drawn with the selection's glow. */
export const MARK_SELECTED = 1;
/** Ink the lesson has not put in a step: a hatched band around it. */
export const MARK_NEW = 2;
/** Tape peeled back in the presenter. */
export const MARK_PEELED = 4;
/** Its glow is strong (the step being worked on) rather than the faint overview one. */
export const MARK_STRONG = 8;

/** How each item looks, indexed like the scene's items. */
export interface Looks {
  /** Opacity 0–255; 0 = not drawn. */
  readonly alpha: Uint8Array;
  /** 0 = none; k = a neon glow under the item in step colour k − 1. The ink keeps its own colours. */
  readonly glow: Uint8Array;
  /** MARK_* flags. */
  readonly mark: Uint8Array;
}

export function looksFor(count: number, alpha = 255): Looks {
  return { alpha: new Uint8Array(count).fill(alpha), glow: new Uint8Array(count), mark: new Uint8Array(count) };
}

export interface Scene {
  /** Drawables in z-order; item.index must equal its position. */
  readonly items: readonly XItem[];
  /** Positions of the items whose bounds meet [b], ascending. */
  query(b: Bounds): readonly number[];
  readonly backdrop: Pick<XDocument, "background" | "pages">;
  readonly paper: Rgba;
  /** Colour around a note's pages; null = the Studio's grey desk. */
  readonly desk?: Rgba | null;
}

/** Pictures the renderer cannot make itself (decoded asynchronously; null until ready). */
export interface Assets {
  image(asset: string): CanvasImageSource | null;
  pdfPage(page: number, turn: number, pxWide: number): CanvasImageSource | null;
}

export interface FrameInfo {
  readonly view: View;
  /** CSS px. */
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  /** Device px per document px. */
  readonly scale: number;
  /** performance.now() of this frame. */
  readonly now: number;
}

/** Draws over the tiles each frame, in document coordinates. Return true to be called again next frame. */
export type LiveLayer = (ctx: CanvasRenderingContext2D, frame: FrameInfo, env: PaintEnv) => boolean;

const contexts = new WeakMap<TileCanvas, Ctx>();
function context2d(canvas: TileCanvas): Ctx {
  let ctx = contexts.get(canvas);
  if (!ctx) {
    // Both canvas kinds take the same arguments; the cast only merges their overloads.
    const made = (canvas as HTMLCanvasElement).getContext("2d", { alpha: false }) as Ctx | null;
    if (!made) throw new Error("This browser cannot draw on a canvas.");
    ctx = made;
    contexts.set(canvas, ctx);
  }
  return ctx;
}

const makeTileCanvas = (): TileCanvas => {
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(TILE_PX, TILE_PX);
  const c = document.createElement("canvas");
  c.width = TILE_PX;
  c.height = TILE_PX;
  return c;
};

/**
 * Glows under the ink, as layers of a band around each item: [radius] in multiples of the base width (4 CSS px),
 * composited at [alpha], softened by [blur] CSS px. Each layer is drawn opaque on a scratch canvas first, so where
 * bands overlap they do not get darker.
 */
interface GlowLayer {
  radius: number;
  alpha: number;
  blur: number;
}
const STRONG_GLOW: readonly GlowLayer[] = [
  { radius: 1.7, alpha: 0.12, blur: 2 },
  { radius: 0.85, alpha: 0.38, blur: 0 },
];
const FAINT_GLOW: readonly GlowLayer[] = [{ radius: 0.85, alpha: 0.14, blur: 0 }];
const SELECTED_GLOW: readonly GlowLayer[] = [
  { radius: 1.7, alpha: 0.14, blur: 2 },
  { radius: 0.85, alpha: 0.5, blur: 0 },
];
const NEW_BAND: readonly GlowLayer[] = [{ radius: 1.1, alpha: 0.5, blur: 0 }];
/** Items fainter than this (ghosted) get no glow. */
const GLOW_MIN_ALPHA = 128;
/** Period of the hatching on ink not in a step, CSS px. */
const HATCH_PX = 7;

/** A band [w] document px wide around an item. */
function halo(ctx: Ctx, it: XItem, w: number): void {
  if (it.kind === "stroke") {
    const p = ribbonPath(it);
    ctx.lineWidth = w * 2;
    ctx.stroke(p);
    ctx.fill(p);
  } else {
    const b = it.bounds;
    ctx.fillRect(b.minX - w, b.minY - w, b.maxX - b.minX + 2 * w, b.maxY - b.minY + 2 * w);
  }
}

export class Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tiles = new TileCache(makeTileCanvas, 48);
  private scene: Scene | null = null;
  private looks: Looks | null = null;
  private current: View = { x: 0, y: 0, zoom: 1 };
  private width = 0;
  private height = 0;
  private dpr = 1;
  private raf = 0;
  private live: LiveLayer | null = null;
  private interacting = false;
  private level: number | null = null;
  private urgent = false;
  private bleed = 0;
  private disposed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly assets: Assets,
  ) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("This browser cannot draw on a canvas.");
    this.ctx = ctx;
  }

  get view(): View {
    return this.current;
  }

  /** CSS size of the canvas. */
  get size(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  /** Show a new scene. Tiles of items that changed (by identity or looks) are redrawn; others are kept. */
  setScene(scene: Scene, looks: Looks): void {
    const old = this.scene;
    const oldLooks = this.looks;
    this.scene = scene;
    this.looks = looks;
    this.bleed = 0;
    for (const it of scene.items) this.bleed = Math.max(this.bleed, bleedOf(it));
    if (!old || old.backdrop !== scene.backdrop || old.paper !== scene.paper || old.desk !== scene.desk || !oldLooks) {
      this.tiles.invalidate(null);
    } else {
      const dirty: Bounds[] = [];
      const n = Math.max(old.items.length, scene.items.length);
      for (let i = 0; i < n; i++) {
        const a = old.items[i];
        const b = scene.items[i];
        if (a !== b) {
          if (a) dirty.push(a.bounds);
          if (b) dirty.push(b.bounds);
        } else if (b && lookChanged(oldLooks, looks, i)) {
          dirty.push(b.bounds);
        }
      }
      this.invalidateRects(dirty);
    }
    this.requestFrame();
  }

  /** Change how items look. Only tiles under items whose look changed are redrawn. */
  setLooks(looks: Looks, opts: { immediate?: boolean } = {}): void {
    const scene = this.scene;
    const old = this.looks;
    this.looks = looks;
    if (!scene) return;
    if (!old || old.alpha.length !== looks.alpha.length) {
      this.tiles.invalidate(null);
    } else {
      const dirty: Bounds[] = [];
      for (let i = 0; i < scene.items.length; i++) if (lookChanged(old, looks, i)) dirty.push(scene.items[i].bounds);
      this.invalidateRects(dirty);
    }
    if (opts.immediate) this.urgent = true;
    this.requestFrame();
  }

  /** Redraw what lies in [rect] (all when omitted), e.g. once a picture has loaded. */
  invalidate(rect?: Bounds): void {
    this.tiles.invalidate(rect ?? null);
    this.requestFrame();
  }

  setView(view: View): void {
    if (view.x === this.current.x && view.y === this.current.y && view.zoom === this.current.zoom) return;
    this.current = view;
    this.requestFrame();
  }

  /** CSS size and device pixel ratio of the canvas element. */
  resize(width: number, height: number, dpr: number): void {
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    if (dpr !== this.dpr) this.tiles.invalidate(null);
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    const perLevel = (Math.ceil(w / TILE_PX) + 1) * (Math.ceil(h / TILE_PX) + 1);
    this.tiles.setCapacity(Math.min(160, Math.max(24, perLevel * 2 + 8)));
    this.requestFrame();
  }

  /** While true (a pinch or wheel zoom in progress), tiles are reused at up to 2× off-scale instead of re-rendered. */
  setInteracting(on: boolean): void {
    if (this.interacting === on) return;
    this.interacting = on;
    this.requestFrame();
  }

  setLiveLayer(layer: LiveLayer | null): void {
    this.live = layer;
    this.requestFrame();
  }

  requestFrame(): void {
    if (this.raf || this.disposed) return;
    this.raf = requestAnimationFrame((now) => {
      this.raf = 0;
      this.frame(now);
    });
  }

  /** Render everything visible now, without spreading work over frames (screenshots, tests). */
  renderNow(): void {
    this.urgent = true;
    this.frame(performance.now());
  }

  dispose(): void {
    this.disposed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.tiles.dispose();
  }

  private invalidateRects(rects: Bounds[]): void {
    if (rects.length > 4000) this.tiles.invalidate(null);
    else this.tiles.invalidateAll(rects.map((r) => inflate(r, this.bleed + 8)));
  }

  private env(scale: number): PaintEnv {
    const looks = this.looks;
    return {
      scale,
      image: (a) => this.assets.image(a),
      pdfPage: (p, t, px) => this.assets.pdfPage(p, t, px),
      peeled: (it) => !!looks && ((looks.mark[it.index] ?? 0) & MARK_PEELED) !== 0,
    };
  }

  private frame(now: number): void {
    const scene = this.scene;
    const looks = this.looks;
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = cssColor(scene?.paper ?? [255, 255, 255, 255], 1);
    ctx.fillRect(0, 0, W, H);
    if (!scene || !looks || this.width <= 0) return;

    const v = this.current;
    const S = v.zoom * this.dpr;
    let level = levelFor(S);
    // Mid-gesture, keep the current level while it is within 2× of the ideal: no re-render storm while zooming.
    if (this.interacting && this.level !== null && Math.abs(Math.log2(S) - this.level) < 1) level = this.level;
    this.level = level;
    const vb = visibleBounds(v, this.width, this.height);
    const range = tilesCovering(vb, level);
    const order: [number, number][] = [];
    for (let ty = range.ty0; ty <= range.ty1; ty++) for (let tx = range.tx0; tx <= range.tx1; tx++) order.push([tx, ty]);
    const cx = (range.tx0 + range.tx1) / 2;
    const cy = (range.ty0 + range.ty1) / 2;
    order.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));

    const budget = this.urgent ? Infinity : this.interacting ? 6 : 12;
    this.urgent = false;
    const deadline = performance.now() + budget;
    const env = this.env(2 ** level);
    let behind = false;
    const shown: Tile[] = [];
    for (const [tx, ty] of order) {
      const tile = this.tiles.obtain(level, tx, ty);
      if (tile.stale) {
        if (performance.now() < deadline) this.renderTile(tile, scene, looks, env);
        else behind = true;
      }
      shown.push(tile);
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = this.interacting ? "low" : "medium";
    for (const tile of shown) {
      const r = tile.rect;
      const x0 = Math.round((r.minX - v.x) * S);
      const y0 = Math.round((r.minY - v.y) * S);
      const x1 = Math.round((r.maxX - v.x) * S);
      const y1 = Math.round((r.maxY - v.y) * S);
      if (tile.drawn) ctx.drawImage(tile.canvas, x0, y0, x1 - x0, y1 - y0);
      else this.drawStandIn(tile, x0, y0, x1 - x0, y1 - y0);
    }

    let again = false;
    if (this.live) {
      ctx.save();
      ctx.setTransform(S, 0, 0, S, -v.x * S, -v.y * S);
      again = this.live(ctx, { view: v, width: this.width, height: this.height, dpr: this.dpr, scale: S, now }, this.env(S));
      ctx.restore();
    }
    if (behind || again) this.requestFrame();
  }

  /** A tile not rendered yet: show a coarser (or finer) cached tile of the same place, scaled. */
  private drawStandIn(tile: Tile, x: number, y: number, w: number, h: number): void {
    const ctx = this.ctx;
    for (let up = 1; up <= 4; up++) {
      const f = 2 ** up;
      const ptx = Math.floor(tile.tx / f);
      const pty = Math.floor(tile.ty / f);
      const parent = this.tiles.peek(tile.level - up, ptx, pty);
      if (parent?.drawn) {
        const sub = TILE_PX / f;
        ctx.drawImage(parent.canvas, (tile.tx - ptx * f) * sub, (tile.ty - pty * f) * sub, sub, sub, x, y, w, h);
        return;
      }
    }
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 2; j++) {
        const child = this.tiles.peek(tile.level + 1, tile.tx * 2 + i, tile.ty * 2 + j);
        if (child?.drawn) ctx.drawImage(child.canvas, x + (i * w) / 2, y + (j * h) / 2, w / 2, h / 2);
      }
    }
  }

  private renderTile(tile: Tile, scene: Scene, looks: Looks, env: PaintEnv): void {
    const ctx = context2d(tile.canvas);
    const s = 2 ** tile.level;
    const r = tile.rect;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    const surface = { x: r.minX, y: r.minY, scale: s, width: TILE_PX, height: TILE_PX, dpr: this.dpr };
    paintBackdrop(ctx, scene.backdrop, scene.paper, surface, env, scene.desk ?? null);
    ctx.setTransform(s, 0, 0, s, -r.minX * s, -r.minY * s);
    const unit = (4 * this.dpr) / s;
    const ids = scene.query(inflate(r, this.bleed + unit * 3 + 2));
    const { alpha, glow, mark } = looks;

    // Under the ink, weakest first: faint step glows, strong ones, the hatched band on ink not in a step, the
    // selection's glow.
    const lit = (id: number) => alpha[id] >= GLOW_MIN_ALPHA;
    const faint = new Set<number>();
    const strong = new Set<number>();
    let flagged = false;
    let selected = false;
    for (const id of ids) {
      if (!lit(id)) continue;
      if (glow[id]) (mark[id] & MARK_STRONG ? strong : faint).add(glow[id]);
      if (mark[id] & MARK_NEW) flagged = true;
      if (mark[id] & MARK_SELECTED) selected = true;
    }
    const isStrong = (id: number) => (mark[id] & MARK_STRONG) !== 0;
    for (const g of faint) this.underlay(ctx, tile, scene, ids, (id) => glow[id] === g && !isStrong(id) && lit(id), cssColor(stepColor(g - 1), 1), FAINT_GLOW);
    for (const g of strong) this.underlay(ctx, tile, scene, ids, (id) => glow[id] === g && isStrong(id) && lit(id), cssColor(stepColor(g - 1), 1), STRONG_GLOW);
    if (flagged) {
      this.underlay(ctx, tile, scene, ids, (id) => (mark[id] & (MARK_NEW | MARK_SELECTED)) === MARK_NEW && lit(id), null, NEW_BAND);
    }
    if (selected) this.underlay(ctx, tile, scene, ids, (id) => (mark[id] & MARK_SELECTED) !== 0 && lit(id), cssColor(ACCENT, 1), SELECTED_GLOW);

    for (const id of ids) {
      const a = alpha[id];
      if (!a) continue;
      ctx.globalAlpha = a / 255;
      paintItem(ctx, scene.items[id], env);
    }
    ctx.globalAlpha = 1;
    tile.drawn = true;
    tile.stale = false;
  }

  /** Paint glow [layers] under the items of [ids] that pass [test], in the CSS colour [paint] (null: hatching). */
  private underlay(
    ctx: Ctx,
    tile: Tile,
    scene: Scene,
    ids: readonly number[],
    test: (id: number) => boolean,
    paint: string | null,
    layers: readonly GlowLayer[],
  ): void {
    const s = 2 ** tile.level;
    const r = tile.rect;
    const unit = (4 * this.dpr) / s;
    const pad = Math.ceil(3 * 3 * this.dpr);
    const scratch = this.scratchCanvas(TILE_PX + 2 * pad);
    const g = scratch.ctx;
    const items = ids.filter(test);
    if (!items.length) return;
    for (const layer of layers) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, scratch.size, scratch.size);
      g.setTransform(s, 0, 0, s, pad - r.minX * s, pad - r.minY * s);
      g.lineJoin = "round";
      g.lineCap = "round";
      const style = paint ?? this.hatch(g, s);
      g.strokeStyle = g.fillStyle = style;
      for (const id of items) halo(g, scene.items[id], unit * layer.radius);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = layer.alpha;
      if (layer.blur) ctx.filter = `blur(${layer.blur * this.dpr}px)`;
      ctx.drawImage(scratch.canvas, -pad, -pad);
      ctx.restore();
    }
  }

  private scratch: { canvas: TileCanvas; ctx: Ctx; size: number } | null = null;

  /** A transparent canvas at least [size] px square, reused between tiles. */
  private scratchCanvas(size: number): { canvas: TileCanvas; ctx: Ctx; size: number } {
    if (this.scratch && this.scratch.size >= size) return this.scratch;
    let canvas: TileCanvas;
    if (typeof OffscreenCanvas === "function") canvas = new OffscreenCanvas(size, size);
    else {
      canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
    }
    const ctx = (canvas as HTMLCanvasElement).getContext("2d") as Ctx | null;
    if (!ctx) throw new Error("This browser cannot draw on a canvas.");
    this.scratch = { canvas, ctx, size };
    this.hatchPattern = null;
    return this.scratch;
  }

  private hatchPattern: CanvasPattern | null = null;

  /** Diagonal orange stripes, [HATCH_PX] CSS px apart whatever the zoom ([s] device px per document px). */
  private hatch(g: Ctx, s: number): CanvasPattern | string {
    if (!this.hatchPattern) {
      const n = Math.max(4, Math.round(HATCH_PX * this.dpr));
      let tileCanvas: TileCanvas;
      if (typeof OffscreenCanvas === "function") tileCanvas = new OffscreenCanvas(n, n);
      else {
        tileCanvas = document.createElement("canvas");
        tileCanvas.width = n;
        tileCanvas.height = n;
      }
      const p = (tileCanvas as HTMLCanvasElement).getContext("2d") as Ctx | null;
      if (!p) return cssColor(NEW_INK, 1);
      p.fillStyle = cssColor(NEW_INK, 1);
      p.beginPath();
      // Where (x + y) mod n < n / 2: a corner triangle and a band across the opposite corner.
      p.moveTo(0, 0);
      p.lineTo(n / 2, 0);
      p.lineTo(0, n / 2);
      p.closePath();
      p.moveTo(n, 0);
      p.lineTo(n, n / 2);
      p.lineTo(n / 2, n);
      p.lineTo(0, n);
      p.closePath();
      p.fill();
      this.hatchPattern = g.createPattern(tileCanvas, "repeat");
      if (!this.hatchPattern) return cssColor(NEW_INK, 1);
    }
    if (typeof DOMMatrix === "function") this.hatchPattern.setTransform(new DOMMatrix([1 / s, 0, 0, 1 / s, 0, 0]));
    return this.hatchPattern;
  }
}

const lookChanged = (a: Looks, b: Looks, i: number): boolean =>
  a.alpha[i] !== b.alpha[i] || a.glow[i] !== b.glow[i] || a.mark[i] !== b.mark[i];
