/** The camera: which part of the document is on screen and how large. Pure math, no DOM. */
import type { Bounds, Point } from "../core/geometry";
import { clamp, lerp } from "../core/math";

export interface View {
  /** Document point at the screen's top-left corner. */
  readonly x: number;
  readonly y: number;
  /** CSS px per document px. */
  readonly zoom: number;
}

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 16;

/** Room kept free around fitted content, CSS px (e.g. for toolbars over the canvas). */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

export const toScreen = (v: View, x: number, y: number): Point => ({ x: (x - v.x) * v.zoom, y: (y - v.y) * v.zoom });

export const toDoc = (v: View, sx: number, sy: number): Point => ({ x: v.x + sx / v.zoom, y: v.y + sy / v.zoom });

/** The document rectangle on a [width] × [height] CSS px screen. */
export const visibleBounds = (v: View, width: number, height: number): Bounds => ({
  minX: v.x,
  minY: v.y,
  maxX: v.x + width / v.zoom,
  maxY: v.y + height / v.zoom,
});

/** Zoom by [factor] keeping the document point under screen point (sx, sy) in place. */
export function zoomAround(v: View, sx: number, sy: number, factor: number): View {
  const zoom = clamp(v.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  const p = toDoc(v, sx, sy);
  return { x: p.x - sx / zoom, y: p.y - sy / zoom, zoom };
}

/** Pan by a screen-space delta. */
export const panBy = (v: View, dx: number, dy: number): View => ({ x: v.x - dx / v.zoom, y: v.y - dy / v.zoom, zoom: v.zoom });

/** A view showing [b] whole and centred in the screen minus [insets], with [margin] CSS px around it. */
export function fitBounds(
  b: Bounds,
  width: number,
  height: number,
  opts: { insets?: Insets; margin?: number; maxZoom?: number } = {},
): View {
  const ins = opts.insets ?? NO_INSETS;
  const margin = opts.margin ?? 32;
  const bw = Math.max(1, b.maxX - b.minX);
  const bh = Math.max(1, b.maxY - b.minY);
  const availW = Math.max(1, width - ins.left - ins.right - 2 * margin);
  const availH = Math.max(1, height - ins.top - ins.bottom - 2 * margin);
  const zoom = clamp(Math.min(availW / bw, availH / bh), MIN_ZOOM, opts.maxZoom ?? 4);
  const cx = ins.left + margin + availW / 2;
  const cy = ins.top + margin + availH / 2;
  return { x: (b.minX + b.maxX) / 2 - cx / zoom, y: (b.minY + b.maxY) / 2 - cy / zoom, zoom };
}

/** Document point at the centre of the screen. */
export const centreOf = (v: View, width: number, height: number): Point => toDoc(v, width / 2, height / 2);

/**
 * In-between camera for a move from [a] to [b] at t ∈ [0, 1]: the centre moves in a straight line and the zoom
 * changes at a constant rate (log scale), which reads as a steady glide.
 */
export function lerpView(a: View, b: View, t: number, width: number, height: number): View {
  const ca = centreOf(a, width, height);
  const cb = centreOf(b, width, height);
  const zoom = Math.exp(lerp(Math.log(a.zoom), Math.log(b.zoom), t));
  const cx = lerp(ca.x, cb.x, t);
  const cy = lerp(ca.y, cb.y, t);
  return { x: cx - width / (2 * zoom), y: cy - height / (2 * zoom), zoom };
}

/** True when [b] is entirely on screen (with [margin] CSS px to spare). */
export function showsWhole(v: View, width: number, height: number, b: Bounds, margin = 0): boolean {
  const m = margin / v.zoom;
  const s = visibleBounds(v, width, height);
  return b.minX >= s.minX + m && b.maxX <= s.maxX - m && b.minY >= s.minY + m && b.maxY <= s.maxY - m;
}

export const sameView = (a: View, b: View): boolean => a.x === b.x && a.y === b.y && a.zoom === b.zoom;
