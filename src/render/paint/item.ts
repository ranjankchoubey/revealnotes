/** Painting any document item. */
import { cssColor } from "../../core/color";
import type { ImageItem, PlaceholderItem, TapeItem, TextItem, XItem } from "../../format/types";
import { TAPE_DASH, TAPE_OUTLINE_WIDTH } from "../../ink/shapes/tape";
import type { Ctx, PaintEnv, Tint } from "./env";
import { paintShape, shapeBleed } from "./shape";
import { paintStroke, strokeBleed } from "./stroke";

/** AndroidRenderer.drawImage: frame centre, turn, crop to the frame, mirror, quarter-turn the picture. */
function paintImage(ctx: Ctx, it: ImageItem, img: CanvasImageSource): void {
  const [x, y, w, h] = it.rect;
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2);
  if (it.angle) ctx.rotate(it.angle);
  if (it.part) {
    ctx.beginPath();
    ctx.rect(-w / 2, -h / 2, w, h);
    ctx.clip();
  }
  if (it.flip.x || it.flip.y) ctx.scale(it.flip.x ? -1 : 1, it.flip.y ? -1 : 1);
  if (it.orientation) ctx.rotate((it.orientation * Math.PI) / 180);
  const swap = it.orientation === 90 || it.orientation === 270;
  const uw = swap ? h : w;
  const uh = swap ? w : h;
  if (it.part) {
    const [px, py, pw, ph] = it.part;
    const W = uw / pw;
    const H = uh / ph;
    const ox = (0.5 - (px + pw / 2)) * W;
    const oy = (0.5 - (py + ph / 2)) * H;
    ctx.drawImage(img, ox - W / 2, oy - H / 2, W, H);
  } else {
    ctx.drawImage(img, -uw / 2, -uh / 2, uw, uh);
  }
  ctx.restore();
}

/** Masking tape: the opaque strip with its printed pattern, or once peeled just its dashed edge. */
function paintTape(ctx: Ctx, it: TapeItem, peeled: boolean, tint: Tint): void {
  ctx.save();
  const trace = (pts: readonly { x: number; y: number }[], closed: boolean) => {
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    if (closed) ctx.closePath();
  };
  const color = tint ?? it.color;
  if (peeled) {
    ctx.strokeStyle = cssColor(color, 1);
    ctx.lineWidth = TAPE_OUTLINE_WIDTH;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.setLineDash(TAPE_DASH);
    for (const o of it.outline) {
      trace(o.pts, o.closed);
      ctx.stroke();
    }
  } else {
    // One piece at a time, so overlapping capsules never cancel out under a winding rule.
    ctx.fillStyle = cssColor(color, 1);
    for (const piece of it.body) {
      trace(piece, true);
      ctx.fill();
    }
    if (!tint) {
      ctx.fillStyle = cssColor(it.printColor, 1);
      for (const m of it.marks) {
        trace(m, true);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

function paintText(ctx: Ctx, it: TextItem, tint: Tint): void {
  ctx.save();
  ctx.font = `${it.fontSize}px ${it.font}`;
  ctx.fillStyle = cssColor(tint ?? it.color);
  ctx.textBaseline = "top";
  it.lines.forEach((line, i) => ctx.fillText(line, it.x, it.y + i * it.lineHeight));
  ctx.restore();
}

/** Something this reader cannot draw exactly (audio, kinds newer than RevealNotes): its box, dashed. */
function paintPlaceholder(ctx: Ctx, it: PlaceholderItem, env: PaintEnv): void {
  const b = it.bounds;
  ctx.save();
  ctx.strokeStyle = "rgba(150,150,150,0.85)";
  ctx.lineWidth = 1.5 / env.scale;
  ctx.setLineDash([6 / env.scale, 4 / env.scale]);
  ctx.strokeRect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY);
  ctx.restore();
}

/** Paint [it] fully revealed (or [written] of a stroke). */
export function paintItem(ctx: Ctx, it: XItem, env: PaintEnv, tint: Tint = null, written = 1): void {
  switch (it.kind) {
    case "stroke":
      paintStroke(ctx, it, env, written, tint);
      return;
    case "shape":
      paintShape(ctx, it, tint);
      return;
    case "tape":
      paintTape(ctx, it, env.peeled(it), tint);
      return;
    case "text":
      paintText(ctx, it, tint);
      return;
    case "image": {
      const img = env.image(it.asset);
      if (img) paintImage(ctx, it, img);
      return;
    }
    case "placeholder":
      paintPlaceholder(ctx, it, env);
      return;
  }
}

/** How far an item's paint can reach outside its bounds (glows), document px. */
export function bleedOf(it: XItem): number {
  if (it.kind === "stroke") return strokeBleed(it);
  if (it.kind === "shape") return shapeBleed(it);
  return 0;
}
