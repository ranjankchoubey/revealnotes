/**
 * What a point or a ring touches. Hit tests run on each item's true geometry, as XNotes' items answer `contains`
 * (core/model/*Item.kt); the band and lasso follow XNotes' selection rule (canvas/SelectionMath.kt).
 */
import { containsPoint, distToSegmentSq, isEmptyBounds, type Bounds, type Point, type Vec2 } from "../core/geometry";
import type { ShapeItem, StrokeItem, TapeItem, XItem } from "../format/types";
import { flatten, labelCorners, shapePolylines } from "../ink/shapes/item";
import type { PathRole, ShapePath } from "../ink/shapes/types";

type Cut = readonly [number, number, number, number];

/** One run of what an item draws, joined back to its start when [closed]. */
interface Line {
  pts: Point[];
  closed: boolean;
}

// --- plain geometry, as XNotes' Geometry.kt has it ---

/** Even-odd point in polygon (Geometry.pointInPolygon, Geometry.kt:17): false for fewer than three corners. */
function inPolygon(ring: readonly Point[], x: number, y: number): boolean {
  if (ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** How many times [ring] winds round (x, y), counter-clockwise positive. */
function winding(ring: readonly Point[], x: number, y: number): number {
  let w = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j];
    const b = ring[i];
    const side = (b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y);
    if (a.y <= y) {
      if (b.y > y && side > 0) w++;
    } else if (b.y <= y && side < 0) w--;
  }
  return w;
}

/** Inside the region [rings] fill under [rule]. */
function inRings(rings: readonly Point[][], rule: ShapePath["fillRule"], x: number, y: number): boolean {
  if (rule === "evenodd") {
    let inside = false;
    for (const r of rings) if (inPolygon(r, x, y)) inside = !inside;
    return inside;
  }
  let w = 0;
  for (const r of rings) if (r.length >= 3) w += winding(r, x, y);
  return w !== 0;
}

const segDistSq = (p: Point, a: Point, b: Point): number => distToSegmentSq(p.x, p.y, a.x, a.y, b.x, b.y);

const side = (a: Point, b: Point, p: Point): number => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

/** Shortest distance between segments a–b and c–d, 0 when they cross (Geometry.distanceSegmentToSegment). */
function segSegDist(a: Point, b: Point, c: Point, d: Point): number {
  const abc = side(a, b, c);
  const abd = side(a, b, d);
  const cda = side(c, d, a);
  const cdb = side(c, d, b);
  if (((abc > 0 && abd < 0) || (abc < 0 && abd > 0)) && ((cda > 0 && cdb < 0) || (cda < 0 && cdb > 0))) return 0;
  return Math.sqrt(Math.min(segDistSq(a, c, d), segDistSq(b, c, d), segDistSq(c, a, b), segDistSq(d, a, b)));
}

/** True when (x, y) lies within [reach] of the polyline [pts] (Outline.nearPolyline, Outline.kt:44). */
function nearLine(pts: readonly Point[], closed: boolean, x: number, y: number, reach: number): boolean {
  const p = { x, y };
  const r2 = reach * reach;
  if (pts.length === 1) return segDistSq(p, pts[0], pts[0]) <= r2;
  const edges = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < edges; i++) if (segDistSq(p, pts[i], pts[(i + 1) % pts.length]) <= r2) return true;
  return false;
}

// --- room cuts ---

/** True when (x, y) shows through every edge, [slack] past each counting (CutEdges.keeps, CutEdge.kt:45). */
const keeps = (cuts: readonly Cut[], x: number, y: number, slack = 0): boolean =>
  cuts.every(([cx, cy, nx, ny]) => (x - cx) * nx + (y - cy) * ny <= slack);

/** The open polyline [pts] cut into the runs that show (CutEdges.clipLine, CutEdge.kt:99). */
function clipLine(pts: Point[], cuts: readonly Cut[]): Point[][] {
  if (!cuts.length) return [pts];
  if (pts.length === 1) return keeps(cuts, pts[0].x, pts[0].y) ? [pts] : [];
  const runs: Point[][] = [];
  let run: Point[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    let lo = 0;
    let hi = 1;
    for (const [cx, cy, nx, ny] of cuts) {
      const da = (a.x - cx) * nx + (a.y - cy) * ny;
      const db = (b.x - cx) * nx + (b.y - cy) * ny;
      if (da > 0 && db > 0) {
        lo = 1;
        hi = 0;
        break;
      }
      if (da > 0) lo = Math.max(lo, da / (da - db));
      if (db > 0) hi = Math.min(hi, da / (da - db));
    }
    if (lo >= hi) {
      if (run.length) runs.push(run);
      run = [];
      continue;
    }
    const p = { x: a.x + (b.x - a.x) * lo, y: a.y + (b.y - a.y) * lo };
    const q = { x: a.x + (b.x - a.x) * hi, y: a.y + (b.y - a.y) * hi };
    if (lo > 0 && run.length) {
      runs.push(run);
      run = [];
    }
    if (!run.length) run.push(p);
    run.push(q);
    if (hi < 1) {
      runs.push(run);
      run = [];
    }
  }
  if (run.length) runs.push(run);
  return runs;
}

// --- hits ---

/** PathRole.fills and strokes (ShapePath.kt:35-36). */
const FILLS: ReadonlySet<PathRole> = new Set(["OUTLINE", "FILL_ONLY", "SHADE_DARK", "SHADE_LIGHT", "HEAD_FILLED"]);
const STROKES: ReadonlySet<PathRole> = new Set(["OUTLINE", "STROKE_ONLY", "HIDDEN", "HEAD", "HEAD_FILLED"]);

/**
 * Within the ink's interpolated half-width of its centreline (a dashed pen's at least half its width), and never past
 * a room cut: what a cut hides is not there (Stroke.contains, Stroke.kt:791).
 */
function hitStroke(s: StrokeItem, x: number, y: number, tol: number): boolean {
  if (!keeps(s.cuts, x, y)) return false;
  const c = s.ribbon.centers;
  const h = s.ribbon.halfWidths;
  const n = h.length;
  const minR = s.dashed ? s.dashed.width / 2 : 0;
  if (n === 0) return false;
  if (n === 1) {
    const r = Math.max(h[0], minR) + tol;
    return (x - c[0]) ** 2 + (y - c[1]) ** 2 <= r * r;
  }
  for (let i = 1; i < n; i++) {
    const ax = c[2 * i - 2];
    const ay = c[2 * i - 1];
    const dx = c[2 * i] - ax;
    const dy = c[2 * i + 1] - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
    const r = Math.max(h[i - 1] + (h[i] - h[i - 1]) * t, minR) + tol;
    if ((ax + t * dx - x) ** 2 + (ay + t * dy - y) ** 2 <= r * r) return true;
  }
  return false;
}

/**
 * Outline.hits (Outline.kt:26): within half the outline of a stroked path, or inside one that is painted solid (a
 * fill role given a fill colour, or a solid head, as ShapePainter.fillColor has it, ShapePainter.kt:18) under its own
 * fill rule; the label's box too (ShapeItem.kt:461).
 */
function hitShape(s: ShapeItem, x: number, y: number, tol: number): boolean {
  const reach = Math.max(0, s.width) / 2 + tol;
  for (const path of s.paths) {
    const filled = path.role === "HEAD_FILLED" || (s.fill !== null && FILLS.has(path.role));
    const stroked = STROKES.has(path.role);
    if (!filled && !stroked) continue;
    const rings = path.contours.map(flatten);
    if (filled && inRings(rings, path.fillRule, x, y)) return true;
    if (stroked && rings.some((r, i) => nearLine(r, path.contours[i].closed, x, y, reach))) return true;
  }
  return s.label !== null && inPolygon(labelCorners(s.label), x, y);
}

/** Inside [ring], or within [tol] of its edge. */
const inOrNear = (ring: readonly Point[], x: number, y: number, tol: number): boolean =>
  inPolygon(ring, x, y) || (tol > 0 && nearLine(ring, true, x, y, tol));

/** True when (x, y) lies on what [item] draws, within [tol] document px. */
export function hitItem(item: XItem, x: number, y: number, tol: number): boolean {
  if (isEmptyBounds(item.bounds) || !containsPoint(item.bounds, x, y, tol)) return false;
  switch (item.kind) {
    case "stroke":
      return hitStroke(item, x, y, tol);
    case "shape":
      return hitShape(item, x, y, tol);
    case "image":
      // ImageItem.contains (ImageItem.kt:75): inside the turned frame.
      return inOrNear(item.corners, x, y, tol);
    case "tape":
      // TapeItem.contains (TapeItem.kt:168), covered: under one of its pieces.
      return item.body.some((piece) => inOrNear(piece, x, y, tol));
    case "text":
    case "placeholder":
      return true;
  }
}

/**
 * The topmost item under (x, y), or null: the one with the highest index that [hitItem] finds and [visible] allows.
 * [candidates], ascending indices into [items] (a grid query), limits the search.
 */
export function pickAt(
  items: readonly XItem[],
  x: number,
  y: number,
  tol: number,
  opts?: { visible?: (it: XItem) => boolean; candidates?: readonly number[] },
): XItem | null {
  const visible = opts?.visible;
  const order = opts?.candidates;
  const count = order ? order.length : items.length;
  for (let k = count - 1; k >= 0; k--) {
    const it = order ? items[order[k]] : items[k];
    if (it === undefined || (visible && !visible(it))) continue;
    if (hitItem(it, x, y, tol)) return it;
  }
  return null;
}

// --- rings: the band and the lasso ---

/** What an item draws, as lines, and how far its ink spreads either side of them (SelectionMath.kt:115). */
function drawnOf(it: XItem): { lines: Line[]; reach: number } {
  switch (it.kind) {
    case "stroke":
      return strokeDrawn(it);
    case "shape":
      return it.shapeKind === "fill"
        ? fillEdge(it)
        : { lines: shapePolylines(it.paths), reach: Math.max(0, it.width) / 2 };
    case "image":
      return { lines: [{ pts: it.corners, closed: true }], reach: 0 };
    case "tape":
      return tapeDrawn(it);
    default:
      return { lines: [{ pts: boxCorners(it.bounds), closed: true }], reach: 0 };
  }
}

/**
 * The centreline, cut into the runs that show; the reach is the ink's widest half-width (a dashed pen's at least half
 * its width).
 */
function strokeDrawn(s: StrokeItem): { lines: Line[]; reach: number } {
  const c = s.ribbon.centers;
  const pts: Point[] = [];
  for (let i = 0; i < c.length; i += 2) pts.push({ x: c[i], y: c[i + 1] });
  let reach = s.dashed ? s.dashed.width / 2 : 0;
  for (const h of s.ribbon.halfWidths) if (h > reach) reach = h;
  const runs = pts.length ? clipLine(pts, s.cuts) : [];
  return { lines: runs.map((r) => ({ pts: r, closed: false })), reach };
}

/** Tape is all body, so its outline stands in for one (SelectionMath.kt:125). */
const tapeDrawn = (t: TapeItem): { lines: Line[]; reach: number } => ({
  lines: t.outline.map((o) => ({ pts: o.pts, closed: o.closed })),
  reach: 0,
});

/** A dropped colour's outer edge: the rings that bound it, never its holes (SelectionMath.kt:133). */
function fillEdge(fill: ShapeItem): { lines: Line[]; reach: number } {
  const rings = fill.paths
    .filter((p) => p.role === "OUTLINE" || p.role === "FILL_ONLY")
    .flatMap((p) => p.contours.map(flatten))
    .filter((r) => r.length >= 3);
  const outer = rings.filter(
    (ring) => rings.filter((o) => o !== ring && inPolygon(o, ring[0].x, ring[0].y)).length % 2 === 0,
  );
  return { lines: outer.map((pts) => ({ pts, closed: true })), reach: 0 };
}

const boxCorners = (b: Bounds): Point[] => [
  { x: b.minX, y: b.minY },
  { x: b.maxX, y: b.minY },
  { x: b.maxX, y: b.maxY },
  { x: b.minX, y: b.maxY },
];

const asPoint = (p: Vec2 | Point): Point => (Array.isArray(p) ? { x: p[0], y: p[1] } : p);

function boxOf(pts: readonly Point[]): Bounds | null {
  if (!pts.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

/** SelectionMath.Ring.meets (SelectionMath.kt:149): some of what [it] draws is inside [ring] or within reach of it. */
function meets(ring: readonly Point[], box: Bounds, it: XItem): boolean {
  const { lines, reach } = drawnOf(it);
  const drawn = boxOf(lines.flatMap((l) => l.pts));
  if (!drawn) return false;
  const area = {
    minX: drawn.minX - reach,
    minY: drawn.minY - reach,
    maxX: drawn.maxX + reach,
    maxY: drawn.maxY + reach,
  };
  if (area.minX > box.maxX || area.maxX < box.minX || area.minY > box.maxY || area.maxY < box.minY) return false;
  // A line starting inside is in; one starting outside must cross or touch an edge near the item.
  for (const l of lines) if (l.pts.length && inPolygon(ring, l.pts[0].x, l.pts[0].y)) return true;
  const n = ring.length;
  const near: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const meetsArea =
      Math.min(a.x, b.x) <= area.maxX &&
      Math.max(a.x, b.x) >= area.minX &&
      Math.min(a.y, b.y) <= area.maxY &&
      Math.max(a.y, b.y) >= area.minY;
    if (meetsArea) near.push(i);
  }
  if (!near.length) return false;
  const r2 = reach * reach;
  for (const l of lines) {
    const v = l.pts;
    if (v.length === 1) {
      if (near.some((e) => segDistSq(v[0], ring[e], ring[(e + 1) % n]) <= r2)) return true;
      continue;
    }
    const segments = l.closed ? v.length : v.length - 1;
    for (let k = 0; k < segments; k++) {
      const p = v[k];
      const q = v[(k + 1) % v.length];
      for (const e of near) if (segSegDist(p, q, ring[e], ring[(e + 1) % n]) <= reach) return true;
    }
  }
  return false;
}

/**
 * XNotes' band and lasso rule (SelectionMath.kt): an item is in when the closed [ring] touches what it draws (ink, a
 * shape's or connector's outline but never its label, a picture's edge, a box's frame, a fill's or tape's outer edge)
 * or goes all the way round it. Returns the members in the order given.
 */
export function ringMembers(items: readonly XItem[], ring: readonly (Vec2 | Point)[]): XItem[] {
  if (ring.length < 3) return [];
  const pts = ring.map(asPoint);
  const box = boxOf(pts) as Bounds;
  return items.filter((it) => meets(pts, box, it));
}

/** The items drawn entirely inside the closed [ring], so dense neighbours it merely grazes stay out. */
export function ringInside(items: readonly XItem[], ring: readonly (Vec2 | Point)[]): XItem[] {
  if (ring.length < 3) return [];
  const pts = ring.map(asPoint);
  const box = boxOf(pts) as Bounds;
  return items.filter((it) => {
    const b = it.bounds;
    if (isEmptyBounds(b) || b.minX < box.minX || b.maxX > box.maxX || b.minY < box.minY || b.maxY > box.maxY) {
      return false;
    }
    const { lines } = drawnOf(it);
    return lines.length > 0 && lines.every((l) => l.pts.every((p) => inPolygon(pts, p.x, p.y)));
  });
}
