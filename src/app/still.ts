/** Helpers for still pictures (thumbnails, handouts): canvases, fully loaded pictures, encoding. */
import { intersects, type Bounds } from "../core/geometry";
import type { XDocument } from "../format/types";
import { AssetStore, type PageSourceOpener } from "../render/assets";
import { openPdfPages } from "../render/pdf";
import type { Assets } from "../render/renderer";

export type StillCanvas = OffscreenCanvas | HTMLCanvasElement;
export type StillContext = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

export function createStillCanvas(width: number, height: number): { canvas: StillCanvas; ctx: StillContext } | null {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  let canvas: StillCanvas;
  if (typeof OffscreenCanvas === "function") canvas = new OffscreenCanvas(w, h);
  else if (typeof document !== "undefined") canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
  else return null;
  let ctx: StillContext | null = null;
  try {
    // Both canvas kinds take the same arguments; the cast only merges their overloads.
    ctx = (canvas as HTMLCanvasElement).getContext("2d", { alpha: false });
  } catch {
    ctx = null;
  }
  return ctx ? { canvas, ctx } : null;
}

export async function encodeCanvas(canvas: StillCanvas, type: string, quality?: number): Promise<Blob | null> {
  if ("convertToBlob" in canvas) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** Free a picture's memory now rather than at garbage collection. */
export function release(pic: CanvasImageSource): void {
  if (typeof ImageBitmap !== "undefined" && pic instanceof ImageBitmap) pic.close();
  else if (typeof HTMLCanvasElement !== "undefined" && pic instanceof HTMLCanvasElement) pic.width = pic.height = 0;
  else if (typeof OffscreenCanvas !== "undefined" && pic instanceof OffscreenCanvas) pic.width = pic.height = 0;
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T | undefined> =>
  Promise.race([p, new Promise<undefined>((r) => setTimeout(() => r(undefined), ms))]);

export interface StillPictures extends Assets {
  /** Make the PDF pages behind [areas] ready, and let go of the others. */
  prepare(areas: readonly Bounds[]): Promise<void>;
  dispose(): void;
}

/**
 * Pictures for still rendering: every image decoded up front, PDF pages rendered about [pxWide] px wide on
 * [prepare]. Waits at most [timeoutMs] for a slow picture (it is then left out).
 */
export async function stillPictures(
  doc: XDocument,
  pxWide: number,
  { timeoutMs = 8000, openPages = openPdfPages }: { timeoutMs?: number; openPages?: PageSourceOpener } = {},
): Promise<StillPictures> {
  const store = new AssetStore(doc, () => {}, openPages);
  await withTimeout(store.loadAll(), timeoutMs);
  const pdf = doc.pages?.some((pg) => pg.pdfPage !== null) ? await withTimeout(store.pageSource(), timeoutMs).catch(() => null) : null;
  const pages = new Map<string, CanvasImageSource>();
  return {
    image: (a) => store.image(a),
    pdfPage: (p, t) => pages.get(`${p}:${t}`) ?? null,
    async prepare(areas) {
      if (!pdf || !doc.pages) return;
      const wanted = new Map<string, { page: number; turn: number }>();
      for (const pg of doc.pages) {
        if (pg.pdfPage !== null && areas.some((a) => intersects(a, pg.bounds))) {
          wanted.set(`${pg.pdfPage}:${pg.pdfTurn}`, { page: pg.pdfPage, turn: pg.pdfTurn });
        }
      }
      for (const [key, pic] of pages) {
        if (wanted.has(key)) continue;
        release(pic);
        pages.delete(key);
      }
      for (const [key, { page, turn }] of wanted) {
        if (pages.has(key)) continue;
        const pic = await withTimeout(pdf.render(page, turn, pxWide), timeoutMs).catch(() => undefined);
        if (pic) pages.set(key, pic);
      }
    },
    dispose() {
      store.dispose();
      for (const pic of pages.values()) release(pic);
      pages.clear();
    },
  };
}

/** Pictures for one still of [areas] (see stillPictures). */
export async function stillAssets(doc: XDocument, areas: readonly Bounds[], pxWide: number, timeoutMs = 8000): Promise<StillPictures> {
  const pictures = await stillPictures(doc, pxWide, { timeoutMs });
  await pictures.prepare(areas);
  return pictures;
}
