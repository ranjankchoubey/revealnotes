/**
 * Paper, ruling and pages: everything under the ink. Drawn in device pixels (identity transform) so hairlines stay
 * crisp, for any rectangle of the document ([Surface]): the screen, a tile, a thumbnail or an export page.
 */
import { cssColor, luma, type Rgba } from "../../core/color";
import type { Background, XDocument, XPage } from "../../format/types";
import type { Ctx, PaintEnv } from "./env";

export interface Surface {
  /** Document point at device pixel (0, 0). */
  readonly x: number;
  readonly y: number;
  /** Device px per document px. */
  readonly scale: number;
  /** Size in device px. */
  readonly width: number;
  readonly height: number;
  /** Device px per CSS px: rulings keep a constant density on screen. */
  readonly dpr: number;
}

/**
 * Paint the backdrop of [doc] on [paper] over the whole surface. Around a note's pages is the [desk]: by default a
 * grey that shows where pages end (the Studio); the paper colour makes pages seamless (presenting, exports).
 */
export function paintBackdrop(
  ctx: Ctx,
  doc: Pick<XDocument, "background" | "pages">,
  paper: Rgba,
  s: Surface,
  env: Pick<PaintEnv, "pdfPage">,
  desk: Rgba | null = null,
): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (doc.pages) paintPages(ctx, doc.pages, paper, s, env, desk);
  else paintRuling(ctx, doc.background, paper, s);
  ctx.restore();
}

const hairline = (dpr: number): number => Math.max(1, Math.round(dpr));
/** Device x of a document x, snapped to the pixel grid for a line of width [w]. */
const snap = (v: number, w: number): number => Math.round(v) + (w % 2 ? 0.5 : 0);

/** Procedural ruling as in XNotes BackgroundPattern: 1 px lines or 1.4 px dots in power-of-two levels that fade in. */
function paintRuling(ctx: Ctx, bg: Background, paper: Rgba, s: Surface): void {
  ctx.fillStyle = cssColor(paper, 1);
  ctx.fillRect(0, 0, s.width, s.height);
  if (bg.pattern === "none") return;
  const zoom = s.scale / s.dpr; // CSS px per document px
  const target = Math.max(bg.spacing, 24);
  let k = 1;
  for (let i = 0; i < 64 && bg.spacing * zoom * k < target; i++) k *= 2;
  for (let i = 0; i < 64 && bg.spacing * zoom * (k / 2) >= target; i++) k /= 2;
  const period = bg.spacing * k;
  const subAlpha = Math.min(1, Math.max(0, (period * zoom - target) / target));
  const lw = hairline(s.dpr);
  const layer = (p: number, alphaScale: number) => {
    if (alphaScale <= 0) return;
    const color = cssColor(bg.patternColor, (bg.patternColor[3] / 255) * alphaScale);
    const x0 = Math.floor(s.x / p) * p;
    const y0 = Math.floor(s.y / p) * p;
    const x1 = s.x + s.width / s.scale;
    const y1 = s.y + s.height / s.scale;
    const sx = (x: number) => (x - s.x) * s.scale;
    const sy = (y: number) => (y - s.y) * s.scale;
    if (bg.pattern === "dots") {
      const r = 1.4 * s.dpr;
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let x = x0; x <= x1; x += p) {
        for (let y = y0; y <= y1; y += p) {
          const cx = Math.round(sx(x));
          const cy = Math.round(sy(y));
          ctx.moveTo(cx + r, cy);
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
        }
      }
      ctx.fill();
      return;
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.beginPath();
    for (let y = y0; y <= y1; y += p) {
      ctx.moveTo(0, snap(sy(y), lw));
      ctx.lineTo(s.width, snap(sy(y), lw));
    }
    if (bg.pattern === "grid") {
      for (let x = x0; x <= x1; x += p) {
        ctx.moveTo(snap(sx(x), lw), 0);
        ctx.lineTo(snap(sx(x), lw), s.height);
      }
    }
    ctx.stroke();
  };
  layer(period / 2, subAlpha);
  layer(period, 1);
}

/** Notebook pages on a desk: each page's paper (or PDF page) and its ruling, lines anchored at the page origin. */
function paintPages(
  ctx: Ctx,
  pages: readonly XPage[],
  paper: Rgba,
  s: Surface,
  env: Pick<PaintEnv, "pdfPage">,
  desk: Rgba | null,
): void {
  ctx.fillStyle = desk ? cssColor(desk, 1) : luma(paper) < 128 ? "#0b0b0e" : "#d9dade";
  ctx.fillRect(0, 0, s.width, s.height);
  const sx = (x: number) => (x - s.x) * s.scale;
  const sy = (y: number) => (y - s.y) * s.scale;
  const lw = hairline(s.dpr);
  for (const pg of pages) {
    const b = pg.bounds;
    const x0 = sx(b.minX);
    const y0 = sy(b.minY);
    const x1 = sx(b.maxX);
    const y1 = sy(b.maxY);
    if (x1 < 0 || y1 < 0 || x0 > s.width || y0 > s.height) continue;
    ctx.fillStyle = cssColor(pg.color ?? (pg.pdfPage !== null ? [255, 255, 255, 255] : paper), 1);
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    if (pg.pdfPage !== null) {
      const img = env.pdfPage(pg.pdfPage, pg.pdfTurn, x1 - x0);
      if (img) ctx.drawImage(img, x0, y0, x1 - x0, y1 - y0);
      continue;
    }
    const step = pg.spacing;
    if (pg.pattern === "none" || step * (s.scale / s.dpr) < 4) continue;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
    ctx.clip();
    ctx.strokeStyle = ctx.fillStyle = cssColor(pg.patternColor);
    ctx.lineWidth = lw;
    ctx.beginPath();
    const visX0 = Math.max(b.minX, s.x);
    const visY0 = Math.max(b.minY, s.y);
    const visX1 = Math.min(b.maxX, s.x + s.width / s.scale);
    const visY1 = Math.min(b.maxY, s.y + s.height / s.scale);
    const minX = Math.max(b.minX + step, b.minX + Math.floor(Math.max(0, visX0 - b.minX) / step) * step);
    const maxX = Math.min(b.maxX, visX1 + step);
    const minY = Math.max(b.minY + step, b.minY + Math.floor(Math.max(0, visY0 - b.minY) / step) * step);
    const maxY = Math.min(b.maxY, visY1 + step);
    if (pg.pattern === "dots") {
      const r = 1.4 * s.dpr;
      for (let x = minX; x < maxX; x += step) {
        for (let y = minY; y < maxY; y += step) {
          ctx.moveTo(Math.round(sx(x)) + r, Math.round(sy(y)));
          ctx.arc(Math.round(sx(x)), Math.round(sy(y)), r, 0, Math.PI * 2);
        }
      }
      ctx.fill();
    } else {
      for (let y = minY; y < maxY; y += step) {
        ctx.moveTo(x0, snap(sy(y), lw));
        ctx.lineTo(x1, snap(sy(y), lw));
      }
      if (pg.pattern === "grid") {
        for (let x = minX; x < maxX; x += step) {
          ctx.moveTo(snap(sx(x), lw), y0);
          ctx.lineTo(snap(sx(x), lw), y1);
        }
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}
