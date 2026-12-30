/**
 * Pen ink, painted as XNotes paints it (Renderer.fillDiskRibbon, Stroke.paintNeon), plus a cheap hairline when a
 * stroke is too thin on screen for its shape to matter.
 */
import { cssColor, lighten } from "../../core/color";
import { LruCache } from "../../core/lru";
import { clipByCuts } from "../../format/decode";
import type { StrokeItem } from "../../format/types";
import { blurFor, type Ctx, type PaintEnv, type Tint } from "./env";

// Ribbon paths are rebuilt on demand; the cache only spares strokes that span several tiles or frames.
const ribbons = new LruCache<StrokeItem, Path2D>(8000);
const arcs = new WeakMap<StrokeItem, Float64Array>();
const widest = new WeakMap<StrokeItem, number>();

/** Forget cached paths (a different document was opened). */
export function clearStrokeCache(): void {
  ribbons.clear();
}

/**
 * Union of a disc at every sample and the tangent hull between neighbouring discs, all wound the same way so one
 * non-zero fill paints the union without seams (XNotes Renderer.fillDiskRibbon).
 */
function ribbonOf(c: ArrayLike<number>, h: ArrayLike<number>, n: number): Path2D {
  const path = new Path2D();
  for (let i = 0; i < n; i++) {
    const r = h[i];
    if (r <= 0) continue;
    const x = c[2 * i];
    const y = c[2 * i + 1];
    path.moveTo(x + r, y);
    path.arc(x, y, r, 0, Math.PI * 2, false);
    path.closePath();
  }
  for (let i = 1; i < n; i++) {
    const x1 = c[2 * i - 2];
    const y1 = c[2 * i - 1];
    const r1 = h[i - 1];
    const x2 = c[2 * i];
    const y2 = c[2 * i + 1];
    const r2 = h[i];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const d = Math.hypot(dx, dy);
    if (d <= Math.abs(r1 - r2) || d < 1e-9) continue; // one disc contains the other
    const ux = dx / d;
    const uy = dy / d;
    const a = (r1 - r2) / d;
    const b = Math.sqrt(Math.max(0, 1 - a * a));
    // Outer tangent directions: a·u ± b·perp(u).
    const n1x = a * ux - b * uy;
    const n1y = a * uy + b * ux;
    const n2x = a * ux + b * uy;
    const n2y = a * uy - b * ux;
    // prettier-ignore
    const p = [
      x1 + r1 * n1x, y1 + r1 * n1y,
      x2 + r2 * n1x, y2 + r2 * n1y,
      x2 + r2 * n2x, y2 + r2 * n2y,
      x1 + r1 * n2x, y1 + r1 * n2y,
    ];
    let area = 0;
    for (let k = 0; k < 4; k++) {
      const j = (k + 1) % 4;
      area += p[2 * k] * p[2 * j + 1] - p[2 * j] * p[2 * k + 1];
    }
    // Match the discs' winding (arc() with anticlockwise = false has positive shoelace area).
    const order = area >= 0 ? [0, 1, 2, 3] : [3, 2, 1, 0];
    path.moveTo(p[2 * order[0]], p[2 * order[0] + 1]);
    for (let k = 1; k < 4; k++) path.lineTo(p[2 * order[k]], p[2 * order[k] + 1]);
    path.closePath();
  }
  return path;
}

export function ribbonPath(s: StrokeItem): Path2D {
  let path = ribbons.get(s);
  if (!path) {
    path = ribbonOf(s.ribbon.centers, s.ribbon.halfWidths, s.ribbon.halfWidths.length);
    ribbons.set(s, path);
  }
  return path;
}

/** Cumulative length along a stroke's centreline. */
export function strokeArc(s: StrokeItem): Float64Array {
  let a = arcs.get(s);
  if (!a) {
    const c = s.ribbon.centers;
    const n = s.ribbon.halfWidths.length;
    a = new Float64Array(Math.max(1, n));
    for (let i = 1; i < n; i++) a[i] = a[i - 1] + Math.hypot(c[2 * i] - c[2 * i - 2], c[2 * i + 1] - c[2 * i - 1]);
    arcs.set(s, a);
  }
  return a;
}

/** Length of a stroke's centreline, document px. */
export const strokeLength = (s: StrokeItem): number => strokeArc(s).at(-1) ?? 0;

function widestHalf(s: StrokeItem): number {
  let w = widest.get(s);
  if (w === undefined) {
    w = s.dashed ? s.dashed.width / 2 : 0;
    for (const h of s.ribbon.halfWidths) if (h > w) w = h;
    widest.set(s, w);
  }
  return w;
}

/** The ribbon written up to fraction [t] of its length: the pen replaying the stroke. */
function partialRibbon(s: StrokeItem, t: number): { centers: Float64Array; halves: Float64Array; n: number } {
  const arc = strokeArc(s);
  const n = s.ribbon.halfWidths.length;
  const target = arc[n - 1] * t;
  let k = 0;
  while (k < n - 1 && arc[k + 1] <= target) k++;
  const c = s.ribbon.centers;
  const h = s.ribbon.halfWidths;
  const centers = new Float64Array(2 * (k + 2));
  const halves = new Float64Array(k + 2);
  centers.set(c.subarray(0, 2 * (k + 1)));
  halves.set(h.subarray(0, k + 1));
  let m = k + 1;
  if (k < n - 1) {
    const span = arc[k + 1] - arc[k];
    const f = span > 0 ? (target - arc[k]) / span : 0;
    centers[2 * m] = c[2 * k] + (c[2 * k + 2] - c[2 * k]) * f;
    centers[2 * m + 1] = c[2 * k + 1] + (c[2 * k + 3] - c[2 * k + 1]) * f;
    halves[m] = h[k] + (h[k + 1] - h[k]) * f;
    m++;
  }
  return { centers, halves, n: m };
}

const HUGE = 1e7;

/** Clip to the near side of every room-cut edge (Stroke.clipRegion). False when nothing is left to draw. */
function clipCuts(ctx: Ctx, s: StrokeItem): boolean {
  if (!s.cuts.length) return true;
  const square = [
    { x: -HUGE, y: -HUGE },
    { x: HUGE, y: -HUGE },
    { x: HUGE, y: HUGE },
    { x: -HUGE, y: HUGE },
  ];
  const poly = clipByCuts(square, s.cuts);
  if (poly.length < 3) return false;
  ctx.beginPath();
  poly.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.clip();
  return true;
}

/** Centreline as a polyline, skipping points closer than [minStep] to the last one kept. */
function centreline(ctx: Ctx, c: Float64Array, upTo: number, minStep: number): void {
  ctx.beginPath();
  ctx.moveTo(c[0], c[1]);
  let lx = c[0];
  let ly = c[1];
  const last = Math.max(0, upTo - 1);
  for (let i = 1; i <= last; i++) {
    const x = c[2 * i];
    const y = c[2 * i + 1];
    if (i < last && Math.abs(x - lx) + Math.abs(y - ly) < minStep) continue;
    ctx.lineTo(x, y);
    lx = x;
    ly = y;
  }
  if (last === 0) ctx.lineTo(c[0] + 0.01, c[1]);
}

/**
 * Paint a stroke. [written] < 1 draws only that fraction of its length (the "write" reveal). [tint] replaces its
 * colour. When the stroke is under about a device pixel wide, a hairline stands in for the ribbon.
 */
export function paintStroke(ctx: Ctx, s: StrokeItem, env: PaintEnv, written = 1, tint: Tint = null): void {
  const n = s.ribbon.halfWidths.length;
  if (n === 0 || written <= 0) return;
  const color = tint ?? s.color;
  ctx.save();
  if (!clipCuts(ctx, s)) {
    ctx.restore();
    return;
  }
  ctx.globalAlpha *= s.alpha;
  ctx.globalCompositeOperation = s.blend;
  const half = widestHalf(s);
  const thin = half * env.scale < 0.6;
  if (s.dashed && n >= 2) {
    const arc = strokeArc(s);
    const limit = arc[n - 1] * Math.min(1, written);
    let upTo = 1;
    while (upTo < n && arc[upTo] <= limit) upTo++;
    centreline(ctx, s.ribbon.centers, upTo, 0);
    ctx.strokeStyle = cssColor(color, 1);
    ctx.lineWidth = Math.max(s.dashed.width, 1 / env.scale);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.setLineDash([s.dashed.on, s.dashed.gap]);
    ctx.stroke();
  } else if (thin && written >= 1) {
    centreline(ctx, s.ribbon.centers, n, 0.75 / env.scale);
    ctx.strokeStyle = cssColor(s.neon ? lighten(color, 0.1) : color, 1);
    ctx.lineWidth = Math.max(2 * half, 1 / env.scale);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
  } else {
    const part = written >= 1 ? null : partialRibbon(s, written);
    const path = part ? ribbonOf(part.centers, part.halves, part.n) : ribbonPath(s);
    if (s.neon && !tint) {
      const glow = s.neon;
      // Stroke.paintNeon: a wide faint bloom, a tight bright one, the tube lifted toward white, a white-hot core.
      for (const [radius, alpha] of [
        [glow.wide, 0.42 * glow.strength],
        [glow.tight, 0.85 * glow.strength],
      ]) {
        if (alpha <= 0) continue;
        ctx.save();
        ctx.globalAlpha *= alpha;
        ctx.shadowColor = cssColor(color, 1);
        ctx.shadowBlur = blurFor(ctx, radius);
        ctx.fillStyle = cssColor(color, 1);
        ctx.fill(path, "nonzero");
        ctx.restore();
      }
      ctx.fillStyle = cssColor(lighten(color, 0.1), 1);
      ctx.fill(path, "nonzero");
      const src = part ?? { centers: s.ribbon.centers, halves: s.ribbon.halfWidths, n };
      const core = new Float64Array(src.n);
      for (let i = 0; i < src.n; i++) core[i] = src.halves[i] * 0.3;
      ctx.fillStyle = "#fff";
      ctx.fill(ribbonOf(src.centers, core, src.n), "nonzero");
    } else {
      ctx.fillStyle = cssColor(color, 1);
      ctx.fill(path, "nonzero");
    }
  }
  ctx.restore();
}

/** How far ink spreads past a stroke's box (neon bloom), document px. */
export const strokeBleed = (s: StrokeItem): number => (s.neon ? s.neon.wide * 1.5 : 0);
