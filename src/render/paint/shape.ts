/** Shapes, connectors, drawn text and fills, painted as XNotes' ShapePainter paints them. */
import { cssColor, mixToward, type Rgba } from "../../core/color";
import type { ShapeItem } from "../../format/types";
import type { Contour, PathRole, ShapePath } from "../../ink/shapes/types";
import { blurFor, type Ctx, type Tint } from "./env";

const paths = new WeakMap<ShapePath, Path2D>();

function contourInto(path: Path2D, c: Contour): void {
  path.moveTo(c.start.x, c.start.y);
  for (const s of c.segs) {
    if (s.t === "L") path.lineTo(s.end.x, s.end.y);
    else path.bezierCurveTo(s.c1.x, s.c1.y, s.c2.x, s.c2.y, s.end.x, s.end.y);
  }
  if (c.closed) path.closePath();
}

export function shapePath2d(p: ShapePath): Path2D {
  let out = paths.get(p);
  if (!out) {
    out = new Path2D();
    for (const c of p.contours) contourInto(out, c);
    paths.set(p, out);
  }
  return out;
}

/** ShapePainter.fillColor: what a path of [role] fills with; null = unfilled. */
export function fillColor(role: PathRole, fill: Rgba | null, outline: Rgba): Rgba | null {
  switch (role) {
    case "OUTLINE":
    case "FILL_ONLY":
      return fill;
    case "SHADE_DARK":
      return fill && mixToward(fill, 0, 0.25);
    case "SHADE_LIGHT":
      return fill && mixToward(fill, 255, 0.35);
    case "HEAD_FILLED":
      return outline;
    default:
      return null;
  }
}

/** ShapePainter.strokePen: the dash a path of [role] is stroked with ([] = solid); undefined = not stroked. */
export function strokeDash(role: PathRole, dash: [number, number] | null, width: number): number[] | undefined {
  switch (role) {
    case "OUTLINE":
    case "STROKE_ONLY":
      return dash ?? [];
    case "HIDDEN":
      return dash ?? [4 + width * 2, 3 + width * 1.5];
    case "HEAD":
    case "HEAD_FILLED":
      return [];
    default:
      return undefined;
  }
}

function strokePaths(ctx: Ctx, it: ShapeItem, color: Rgba, width: number): void {
  if (width <= 0) return;
  ctx.strokeStyle = cssColor(color);
  ctx.lineWidth = width;
  for (const p of it.paths) {
    const dash = strokeDash(p.role, it.dash, width);
    if (!dash) continue;
    ctx.setLineDash(dash);
    ctx.stroke(shapePath2d(p));
  }
  ctx.setLineDash([]);
}

const withAlpha = (c: Rgba, a: number): Rgba => [c[0], c[1], c[2], a];

/** A shape as XNotes paints it: fills by role, the outline (glowing when neon), then the label. */
export function paintShape(ctx: Ctx, it: ShapeItem, tint: Tint = null): void {
  const outline = tint ? withAlpha(tint, it.stroke[3]) : it.stroke;
  const fill = it.fill && tint ? withAlpha(tint, Math.min(it.fill[3], 90)) : it.fill;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  for (const p of it.paths) {
    const c = fillColor(p.role, fill, outline);
    if (!c) continue;
    ctx.fillStyle = cssColor(c);
    ctx.fill(shapePath2d(p), p.fillRule);
  }
  if (it.neon !== null && !tint) {
    const s = it.neon;
    // Outline.paintNeon: a blurred layer, the outline itself, then a thin white core.
    ctx.save();
    ctx.globalAlpha *= 0.25 + 0.55 * s;
    ctx.shadowColor = cssColor(outline, 1);
    ctx.shadowBlur = blurFor(ctx, Math.max(it.width * (1.2 + 2.6 * s), 4));
    strokePaths(ctx, it, withAlpha(outline, 255), it.width);
    ctx.restore();
    strokePaths(ctx, it, outline, it.width);
    strokePaths(ctx, it, [255, 255, 255, 255], Math.max(it.width * 0.4, 1));
  } else {
    strokePaths(ctx, it, outline, it.width);
  }
  const l = it.label;
  if (l) {
    ctx.translate(l.cx, l.cy);
    if (l.rotation) ctx.rotate(l.rotation);
    ctx.font = `${l.size}px ${l.font}`;
    ctx.fillStyle = cssColor(tint ? withAlpha(tint, l.color[3]) : l.color);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    l.lines.forEach((line, i) => ctx.fillText(line, 0, -l.h / 2 + (i + 0.5) * l.lineHeight));
  }
  ctx.restore();
}

/** How far a shape's paint spreads past its box (neon glow), document px. */
export const shapeBleed = (it: ShapeItem): number =>
  it.neon !== null ? Math.max(it.width * (1.2 + 2.6 * it.neon), 4) * 2 : 0;
