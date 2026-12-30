/** One still picture of a scene, painted in a single pass: thumbnails, handout pages, previews. */
import { cssColor, type Rgba } from "../core/color";
import { boundsHeight, boundsWidth, inflate, intersects, type Bounds } from "../core/geometry";
import type { TapeItem, XDocument, XItem } from "../format/types";
import { paintBackdrop } from "./paint/backdrop";
import type { Ctx, PaintEnv } from "./paint/env";
import { bleedOf, paintItem } from "./paint/item";
import type { Assets } from "./renderer";

export interface StillScene {
  readonly items: readonly XItem[];
  readonly backdrop: Pick<XDocument, "background" | "pages">;
  readonly paper: Rgba;
  /** Colour around a note's pages; null = the Studio's grey desk. */
  readonly desk?: Rgba | null;
}

export interface StillOptions {
  /** Document area to show, fitted and centred inside [frame]. */
  area: Bounds;
  /** Part of the picture the area goes in, device px; default the whole picture (the rest is plain paper). */
  frame?: { x: number; y: number; width: number; height: number };
  /** Space kept around [area] inside the frame, device px. */
  margin?: number;
  /** Fill the frame, cutting what overflows, rather than fit inside it (for a page the picture has the shape of). */
  cover?: boolean;
  /** Opacity per item 0–255 (scene order); omitted = every item fully drawn. */
  alpha?: Uint8Array;
  peeled?: (it: TapeItem) => boolean;
}

/** Scale and origin that fit [area] in a [width]×[height] picture. */
export function fitStill(
  area: Bounds,
  width: number,
  height: number,
  margin = 0,
  cover = false,
): { scale: number; x: number; y: number } {
  const aw = Math.max(1e-3, boundsWidth(area));
  const ah = Math.max(1e-3, boundsHeight(area));
  const sx = (width - 2 * margin) / aw;
  const sy = (height - 2 * margin) / ah;
  const scale = Math.max(1e-6, cover ? Math.max(sx, sy) : Math.min(sx, sy));
  return {
    scale,
    x: (area.minX + area.maxX) / 2 - width / 2 / scale,
    y: (area.minY + area.maxY) / 2 - height / 2 / scale,
  };
}

/** Paint [scene] over the whole [width]×[height] device-px surface of [ctx]. */
export function paintStill(ctx: Ctx, width: number, height: number, scene: StillScene, assets: Assets, opts: StillOptions): void {
  const f = opts.frame ?? { x: 0, y: 0, width, height };
  const fit = fitStill(opts.area, f.width, f.height, opts.margin ?? 0, opts.cover);
  const scale = fit.scale;
  // Document point at the picture's top-left corner.
  const x = fit.x - f.x / scale;
  const y = fit.y - f.y / scale;
  const env: PaintEnv = {
    scale,
    image: (a) => assets.image(a),
    pdfPage: (p, t, px) => assets.pdfPage(p, t, px),
    peeled: opts.peeled ?? (() => false),
  };
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = cssColor(scene.paper, 1);
  ctx.fillRect(0, 0, width, height);
  if (opts.frame) {
    ctx.beginPath();
    ctx.rect(f.x, f.y, f.width, f.height);
    ctx.clip();
  }
  paintBackdrop(ctx, scene.backdrop, scene.paper, { x, y, scale, width, height, dpr: 1 }, env, scene.desk ?? null);
  ctx.setTransform(scale, 0, 0, scale, -x * scale, -y * scale);
  const view: Bounds = { minX: x, minY: y, maxX: x + width / scale, maxY: y + height / scale };
  for (const it of scene.items) {
    const a = opts.alpha ? opts.alpha[it.index] : 255;
    if (!a || !intersects(inflate(it.bounds, bleedOf(it)), view)) continue;
    ctx.globalAlpha = a / 255;
    paintItem(ctx, it, env);
  }
  ctx.restore();
}
