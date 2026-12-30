/**
 * The presenter's own marks, drawn over the lesson and never saved: a neon laser line that fades a moment after
 * the pointer lifts (in XNotes' paintNeon style), a glowing laser dot that follows a hovering mouse or stylus, and
 * pen or highlighter ink. Lines pass smoothly through every sampled point (Catmull-Rom curves), so a fast circle
 * stays round. Points are document px, flat: x0, y0, x1, y1, …
 */
import type { Ctx } from "./env";

/** How long a laser line takes to fade, once it has stayed its time after the pointer lifted. */
export const LASER_FADE_MS = 450;
/** Laser line width, CSS px. */
const LASER_PX = 5;

export interface LaserLine {
  readonly pts: number[];
  /** "#rrggbb" */
  readonly color: string;
  /** performance.now() when the pointer lifted; null while drawing. */
  liftedAt: number | null;
}

export interface InkLine {
  readonly kind: "pen" | "highlighter";
  readonly pts: number[];
  /** "#rrggbb" */
  readonly color: string;
  /** Document px (constant on screen at the zoom it was drawn at). */
  readonly width: number;
}

/** Opacity of a laser line at [now]: full while drawn and for [holdMs] after, then a short fade. */
export function laserAlpha(line: LaserLine, now: number, holdMs: number): number {
  if (line.liftedAt === null) return 1;
  const t = now - line.liftedAt - holdMs;
  return t <= 0 ? 1 : Math.max(0, 1 - t / LASER_FADE_MS);
}

/** Add (x, y) to [pts] unless it is within [minGap] document px of the last point. */
export function addPoint(pts: number[], x: number, y: number, minGap: number): boolean {
  const n = pts.length;
  if (n >= 2 && Math.hypot(x - pts[n - 2], y - pts[n - 1]) < minGap) return false;
  pts.push(x, y);
  return true;
}

/** A smooth path through every point of [pts]: Catmull-Rom segments as cubic Béziers. */
export function tracePath(ctx: Ctx, pts: readonly number[]): void {
  const n = pts.length / 2;
  if (n < 1) return;
  ctx.moveTo(pts[0], pts[1]);
  if (n === 1) {
    ctx.lineTo(pts[0] + 0.01, pts[1]);
    return;
  }
  const x = (i: number) => pts[2 * Math.min(n - 1, Math.max(0, i))];
  const y = (i: number) => pts[2 * Math.min(n - 1, Math.max(0, i)) + 1];
  for (let i = 0; i < n - 1; i++) {
    ctx.bezierCurveTo(
      x(i) + (x(i + 1) - x(i - 1)) / 6,
      y(i) + (y(i + 1) - y(i - 1)) / 6,
      x(i + 1) - (x(i + 2) - x(i)) / 6,
      y(i + 1) - (y(i + 2) - y(i)) / 6,
      x(i + 1),
      y(i + 1),
    );
  }
}

/** [hex] moved [f] of the way to white. */
function lighten(hex: string, f: number): string {
  const n = parseInt(hex.slice(1, 7), 16);
  const ch = (v: number) => Math.round(v + (255 - v) * f);
  return `rgb(${ch((n >> 16) & 255)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

/**
 * Laser lines in neon: a wide faint bloom, a tighter bright one, the line lifted toward white, a white-hot core.
 * Constant width on screen ([zoom]: CSS px per document px; [dpr]: device px per CSS px). Returns whether any line
 * is still showing.
 */
export function paintLasers(
  ctx: Ctx,
  lines: readonly LaserLine[],
  now: number,
  holdMs: number,
  zoom: number,
  dpr: number,
): boolean {
  const w = LASER_PX / zoom;
  let showing = false;
  for (const line of lines) {
    const a = laserAlpha(line, now, holdMs);
    if (a <= 0 || !line.pts.length) continue;
    showing = true;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    tracePath(ctx, line.pts);
    const pass = (color: string, width: number, alpha: number, blurPx: number) => {
      ctx.globalAlpha = a * alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.shadowColor = blurPx ? color : "transparent";
      ctx.shadowBlur = blurPx * dpr;
      ctx.stroke();
    };
    pass(line.color, w * 2.2, 0.42, 22);
    pass(line.color, w * 1.3, 0.85, 8);
    pass(lighten(line.color, 0.12), w, 1, 0);
    pass("#ffffff", w * 0.3, 1, 0);
    ctx.restore();
  }
  return showing;
}

/** The laser's dot at (x, y), glowing in [color]; [alpha] fades it out when the pointer rests. */
export function paintLaserDot(ctx: Ctx, x: number, y: number, color: string, alpha: number, zoom: number, dpr: number): void {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.shadowColor = color;
  ctx.shadowBlur = 18 * dpr;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, 7 / zoom, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = lighten(color, 0.85);
  ctx.beginPath();
  ctx.arc(x, y, 2.6 / zoom, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Pen lines solid, highlighter lines wide and see-through, in the order drawn. */
export function paintInk(ctx: Ctx, lines: readonly InkLine[]): void {
  for (const line of lines) {
    if (!line.pts.length) continue;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.globalAlpha = line.kind === "highlighter" ? 0.38 : 1;
    ctx.strokeStyle = line.color;
    ctx.lineWidth = line.width;
    ctx.beginPath();
    tracePath(ctx, line.pts);
    ctx.stroke();
    ctx.restore();
  }
}
