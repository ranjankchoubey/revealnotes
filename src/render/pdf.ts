/**
 * PDF pages behind .xnote ink, drawn with pdf.js. pdf.js is loaded on first use (its own chunk and worker), so
 * notes without a PDF never pay for it.
 */
import type * as Pdfjs from "pdfjs-dist";
import type { PageSource, PageSourceOpener } from "./assets";

type PdfLib = typeof Pdfjs;

let lib: Promise<PdfLib> | null = null;

function loadLib(): Promise<PdfLib> {
  lib ??= import("pdfjs-dist").then((m) => {
    m.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).href;
    return m;
  });
  lib.catch(() => (lib = null));
  return lib;
}

// Rendered pages kept at once, in pixels (about 160 MB of canvas memory).
const PIXEL_BUDGET = 40e6;
const MIN_WIDTH = 256;
const MAX_WIDTH = 3072;

interface Rendered {
  canvas: HTMLCanvasElement;
  width: number;
  used: number;
}

interface Job {
  key: string;
  page: number;
  turn: number;
  width: number;
}

export class PdfPages implements PageSource {
  private readonly cache = new Map<string, Rendered>();
  private queue: Job[] = [];
  private busy = false;
  private tick = 0;
  private closed = false;

  private constructor(
    private readonly pdf: Pdfjs.PDFDocumentProxy,
    private readonly onReady: (page: number) => void,
  ) {}

  /** Open [bytes]. Throws when pdf.js cannot read them. */
  static async open(bytes: Uint8Array, onReady: (page: number) => void): Promise<PdfPages> {
    const m = await loadLib();
    // pdf.js takes ownership of the buffer it is given, so hand it a copy.
    const pdf = await m.getDocument({ data: bytes.slice() }).promise;
    return new PdfPages(pdf, onReady);
  }

  get pageCount(): number {
    return this.pdf.numPages;
  }

  /**
   * The page as a picture at least [pxWide] px wide (power-of-two steps, so zooming re-renders only when the page
   * would look soft), or the best one so far; null until the first render finishes.
   */
  page(page: number, turn: number, pxWide: number): HTMLCanvasElement | null {
    if (this.closed || page < 0 || page >= this.pdf.numPages) return null;
    const key = `${page}:${turn}`;
    const want = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, 2 ** Math.ceil(Math.log2(Math.max(1, pxWide)))));
    const have = this.cache.get(key);
    if (have) have.used = ++this.tick;
    if ((!have || have.width < want) && !this.queue.some((q) => q.key === key && q.width >= want)) {
      this.queue = this.queue.filter((q) => q.key !== key);
      this.queue.push({ key, page, turn, width: want });
      void this.pump();
    }
    return have?.canvas ?? null;
  }

  /** Render a page now, independent of the cache (exports). Caller owns the canvas. */
  async render(page: number, turn: number, width: number): Promise<HTMLCanvasElement> {
    return renderPage(this.pdf, page, turn, Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(width))));
  }

  async close(): Promise<void> {
    this.closed = true;
    this.queue = [];
    for (const r of this.cache.values()) r.canvas.width = r.canvas.height = 0;
    this.cache.clear();
    await this.pdf.loadingTask.destroy();
  }

  /** One page at a time, latest request first, so the page on screen wins. */
  private async pump(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length && !this.closed) {
        const job = this.queue.pop()!;
        try {
          const canvas = await renderPage(this.pdf, job.page, job.turn, job.width);
          if (this.closed) return;
          const old = this.cache.get(job.key);
          if (old) old.canvas.width = old.canvas.height = 0;
          this.cache.set(job.key, { canvas, width: job.width, used: ++this.tick });
          this.evict();
          this.onReady(job.page);
        } catch {
          // A page pdf.js cannot draw stays plain paper.
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private evict(): void {
    let total = 0;
    for (const r of this.cache.values()) total += r.canvas.width * r.canvas.height;
    const byAge = [...this.cache.entries()].sort((a, b) => a[1].used - b[1].used);
    for (const [key, r] of byAge) {
      if (total <= PIXEL_BUDGET || this.cache.size <= 1) break;
      total -= r.canvas.width * r.canvas.height;
      r.canvas.width = r.canvas.height = 0;
      this.cache.delete(key);
    }
  }
}

/** Page pictures from the note's own PDF (the app's PageSourceOpener). */
export const openPdfPages: PageSourceOpener = async (doc, onReady) => (doc.pdfBytes ? PdfPages.open(doc.pdfBytes, onReady) : null);

async function renderPage(pdf: Pdfjs.PDFDocumentProxy, index: number, turn: number, width: number): Promise<HTMLCanvasElement> {
  const page = await pdf.getPage(index + 1);
  const rotation = (page.rotate + 90 * turn) % 360;
  const unit = page.getViewport({ scale: 1, rotation });
  const viewport = page.getViewport({ scale: width / unit.width, rotation });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No canvas");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport }).promise;
  page.cleanup();
  return canvas;
}
