/**
 * The PDF for students: the whole lesson at once, with no reveal steps. Every page of the notes with everything the
 * finished lesson shows (not hidden ink, nor ink not in a step when the lesson keeps that back). An infinite canvas
 * is cut into printable pages between lines of writing. Pages are painted like thumbnails and written with
 * share/pdf.ts.
 */
import { boundsHeight, boundsWidth, emptyBounds, isEmptyBounds, unionInto, type Bounds } from "../../core/geometry";
import type { XDocument } from "../../format/types";
import { indexLesson, shownAt } from "../../lesson/derive";
import type { Lesson } from "../../lesson/model";
import { isDarkPaper } from "../../render/palette";
import { paintStill } from "../../render/snapshot";
import type { DocScene } from "../../scene/scene";
import { SHEETS, orient, sliceArea, type Sheet, type SheetName } from "../../share/pages";
import { writePdf, type PdfPage } from "../../share/pdf";
import { createStillCanvas, encodeCanvas, release, stillPictures, type StillContext } from "../still";

export interface HandoutOptions {
  /** Paper size for a canvas cut into pages (a note's own pages keep their shape). */
  sheet: SheetName;
}

export interface HandoutPage {
  /** Document area shown. */
  area: Bounds;
  /** Page size in points. */
  sheet: Sheet;
  /** Keep a margin around the area (not for a note's own pages, which have theirs). */
  margin: boolean;
}

export interface HandoutPlan {
  pages: HandoutPage[];
  /** Opacity per scene item: what the finished lesson shows. */
  alpha: Uint8Array;
}

/** Long side of a page picture, px (about 170 dpi on A4). */
const PAGE_PX = 2000;
const JPEG_QUALITY = 0.88;
/** Room around canvas ink, as a share of the page's short side. */
const MARGIN = 0.045;

/** A note's own page printed at its own shape, as long as the chosen sheet. */
function pageSheet(sheet: Sheet, area: Bounds): Sheet {
  const long = Math.max(sheet.width, sheet.height);
  const w = Math.max(1, boundsWidth(area));
  const h = Math.max(1, boundsHeight(area));
  return w >= h ? { width: long, height: (long * h) / w } : { width: (long * w) / h, height: long };
}

/** The pages of the PDF, without painting them. */
export function planHandout(lesson: Lesson, doc: XDocument, scene: DocScene, opts: HandoutOptions): HandoutPlan {
  const index = indexLesson(lesson, scene.keys.slice(0, scene.docCount));
  const alpha = new Uint8Array(scene.items.length);
  const content = emptyBounds();
  const boxes: Bounds[] = [];
  for (let i = 0; i < alpha.length; i++) {
    if (!shownAt(index.slots[i], lesson.steps.length, lesson.settings.unplaced)) continue;
    alpha[i] = 255;
    unionInto(content, scene.items[i].bounds);
    boxes.push(scene.items[i].bounds);
  }
  const sheet = SHEETS[opts.sheet];

  // A note's own pages: those with something on them (ink, or a PDF page behind it).
  if (doc.pages?.length) {
    const pages = doc.pages
      .filter((pg) => pg.pdfPage !== null || scene.query(pg.bounds).some((i) => alpha[i]))
      .map((pg) => ({ area: pg.bounds, sheet: pageSheet(sheet, pg.bounds), margin: false }));
    return { pages, alpha };
  }
  if (isEmptyBounds(content)) return { pages: [], alpha };
  const turned = orient(sheet, content);
  const aspect = Math.max(turned.width, turned.height) / Math.min(turned.width, turned.height);
  return { pages: sliceArea(content, boxes, aspect).map((area) => ({ area, sheet: turned, margin: true })), alpha };
}

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** [text] cut with an ellipsis to fit [max] px. */
function fitText(ctx: StillContext, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= max) lo = mid;
    else hi = mid - 1;
  }
  return `${text.slice(0, lo).trimEnd()}…`;
}

/**
 * The PDF's bytes. [onProgress] gets (pages done, total); aborting [signal] stops between pages with an
 * AbortError.
 */
export async function buildHandout(
  lesson: Lesson,
  doc: XDocument,
  scene: DocScene,
  opts: HandoutOptions,
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<Uint8Array> {
  const { pages, alpha } = planHandout(lesson, doc, scene, opts);
  if (!pages.length) throw new Error("There is nothing on the notes to print yet.");
  const pictures = await stillPictures(doc, PAGE_PX);
  const faint = isDarkPaper(scene.paper) ? "rgba(245,245,248,0.55)" : "rgba(24,24,30,0.5)";
  const watermark = lesson.settings.watermark.trim();
  // Nothing but the notes: no titles or page numbers, and paper (not the Studio's grey desk) around pages.
  const still = { ...scene, desk: scene.paper };
  const out: PdfPage[] = [];
  try {
    for (const [n, page] of pages.entries()) {
      signal?.throwIfAborted();
      onProgress?.(n, pages.length);
      const long = Math.max(page.sheet.width, page.sheet.height);
      const w = Math.round((page.sheet.width / long) * PAGE_PX);
      const h = Math.round((page.sheet.height / long) * PAGE_PX);
      const surface = createStillCanvas(w, h);
      if (!surface) throw new Error("This browser cannot draw the PDF pages.");
      const { canvas, ctx } = surface;
      try {
        const unit = Math.min(w, h);
        await pictures.prepare([page.area]);
        signal?.throwIfAborted();
        // A note's page fills its PDF page edge to edge; a piece of canvas keeps a paper margin.
        paintStill(ctx, w, h, still, pictures, page.margin ? { area: page.area, alpha, margin: Math.round(unit * MARGIN) } : { area: page.area, alpha, cover: true });
        if (watermark) {
          const pad = Math.round(unit * 0.025);
          ctx.save();
          ctx.font = `${Math.round(unit * 0.017)}px ${FONT}`;
          ctx.fillStyle = faint;
          ctx.textAlign = "right";
          ctx.textBaseline = "bottom";
          ctx.fillText(fitText(ctx, watermark, w / 2), w - pad, h - pad);
          ctx.restore();
        }
        const blob = await encodeCanvas(canvas, "image/jpeg", JPEG_QUALITY);
        if (!blob) throw new Error("This browser could not save a PDF page as a picture.");
        out.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: page.sheet.width, height: page.sheet.height });
      } finally {
        release(canvas);
      }
    }
  } finally {
    pictures.dispose();
  }
  signal?.throwIfAborted();
  onProgress?.(pages.length, pages.length);
  return writePdf(out);
}

/** Rough size of the PDF before making it (bytes), for the export dialog. */
export function estimateHandout(pages: number): number {
  return pages * 260_000;
}
