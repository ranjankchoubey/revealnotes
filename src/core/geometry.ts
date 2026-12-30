/** Plain 2D geometry shared by every layer. Coordinates are document (content) pixels unless noted. */

export interface Point {
  x: number;
  y: number;
}

/** A point as a tuple, used for dense polylines (lasso rings, laser trails). */
export type Vec2 = [number, number];

/** Axis-aligned box. An "empty" box has min = +Infinity and max = -Infinity. */
export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const emptyBounds = (): Bounds => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });

export const boundsOf = (minX: number, minY: number, maxX: number, maxY: number): Bounds => ({ minX, minY, maxX, maxY });

export const isEmptyBounds = (b: Bounds): boolean => !(b.minX <= b.maxX && b.minY <= b.maxY);

/** Grow [b] in place to include the disc of radius [r] at (x, y). */
export function growBounds(b: Bounds, x: number, y: number, r = 0): void {
  if (x - r < b.minX) b.minX = x - r;
  if (y - r < b.minY) b.minY = y - r;
  if (x + r > b.maxX) b.maxX = x + r;
  if (y + r > b.maxY) b.maxY = y + r;
}

/** Grow [b] in place to include [o]; empty boxes are ignored. */
export function unionInto(b: Bounds, o: Bounds): void {
  if (isEmptyBounds(o)) return;
  growBounds(b, o.minX, o.minY);
  growBounds(b, o.maxX, o.maxY);
}

export function unionAll(boxes: Iterable<Bounds>): Bounds {
  const out = emptyBounds();
  for (const b of boxes) unionInto(out, b);
  return out;
}

export function pointsBounds(points: Iterable<Point>, pad = 0): Bounds {
  const out = emptyBounds();
  for (const p of points) growBounds(out, p.x, p.y, pad);
  return out;
}

export const boundsWidth = (b: Bounds): number => Math.max(0, b.maxX - b.minX);
export const boundsHeight = (b: Bounds): number => Math.max(0, b.maxY - b.minY);
export const boundsCenter = (b: Bounds): Point => ({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 });

export const inflate = (b: Bounds, d: number): Bounds => ({
  minX: b.minX - d,
  minY: b.minY - d,
  maxX: b.maxX + d,
  maxY: b.maxY + d,
});

export const intersects = (a: Bounds, b: Bounds): boolean =>
  !(a.maxX < b.minX || a.minX > b.maxX || a.maxY < b.minY || a.minY > b.maxY);

export const containsBounds = (outer: Bounds, inner: Bounds): boolean =>
  inner.minX >= outer.minX && inner.maxX <= outer.maxX && inner.minY >= outer.minY && inner.maxY <= outer.maxY;

export const containsPoint = (b: Bounds, x: number, y: number, tol = 0): boolean =>
  x >= b.minX - tol && x <= b.maxX + tol && y >= b.minY - tol && y <= b.maxY + tol;

export const boundsArea = (b: Bounds): number => boundsWidth(b) * boundsHeight(b);

/** Intersection over union of two boxes, 0..1. */
export function iou(a: Bounds, b: Bounds): number {
  const ix = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const iy = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  if (ix <= 0 || iy <= 0) return 0;
  const inter = ix * iy;
  const union = boundsArea(a) + boundsArea(b) - inter;
  return union > 0 ? inter / union : 0;
}

/** Squared distance from (px, py) to the segment a–b. */
export function distToSegmentSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  const cx = ax + t * dx - px;
  const cy = ay + t * dy - py;
  return cx * cx + cy * cy;
}

/** Even-odd point-in-polygon test; the ring is implicitly closed. */
export function pointInPolygon(ring: readonly Vec2[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function ringBounds(ring: readonly Vec2[]): Bounds {
  const out = emptyBounds();
  for (const [x, y] of ring) growBounds(out, x, y);
  return out;
}

/** The four corners of a box as a closed ring, clockwise from the top-left. */
export const boxRing = (b: Bounds): Vec2[] => [
  [b.minX, b.minY],
  [b.maxX, b.minY],
  [b.maxX, b.maxY],
  [b.minX, b.maxY],
];

/** True when segments p1–p2 and p3–p4 cross (touching counts). */
export function segmentsIntersect(p1: Vec2, p2: Vec2, p3: Vec2, p4: Vec2): boolean {
  const d = (a: Vec2, b: Vec2, c: Vec2) => (c[0] - a[0]) * (b[1] - a[1]) - (b[0] - a[0]) * (c[1] - a[1]);
  const d1 = d(p3, p4, p1);
  const d2 = d(p3, p4, p2);
  const d3 = d(p1, p2, p3);
  const d4 = d(p1, p2, p4);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (a: Vec2, b: Vec2, c: Vec2) =>
    Math.min(a[0], b[0]) <= c[0] && c[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= c[1] && c[1] <= Math.max(a[1], b[1]);
  return (
    (d1 === 0 && on(p3, p4, p1)) || (d2 === 0 && on(p3, p4, p2)) || (d3 === 0 && on(p1, p2, p3)) || (d4 === 0 && on(p1, p2, p4))
  );
}
