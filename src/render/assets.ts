/** Pictures inside a document (images, PDF pages), decoded on demand for the renderer. */
import { unionInto, emptyBounds, isEmptyBounds, type Bounds } from "../core/geometry";
import type { XDocument } from "../format/types";
import type { Assets } from "./renderer";

/** A rendered page. */
export type PagePicture = HTMLCanvasElement | OffscreenCanvas | ImageBitmap;

/** Pictures of the PDF pages behind an .xnote's ink. */
export interface PageSource {
  /** The page as a picture at least [pxWide] px wide, or the best one so far; null until one is ready. */
  page(page: number, turn: number, pxWide: number): CanvasImageSource | null;
  /** The page drawn now about [width] px wide, for exports. The caller owns the result. */
  render(page: number, turn: number, width: number): Promise<PagePicture>;
  close(): void | Promise<void>;
}

/**
 * Opens the page pictures of [doc] (null when it has none). Injected, so code that never shows a PDF (the exported
 * player, which carries pictures instead) does not pull in a PDF library. [onReady] gets a page once it can be drawn.
 */
export type PageSourceOpener = (doc: Pick<XDocument, "pdfBytes" | "pages">, onReady: (page: number) => void) => Promise<PageSource | null>;

type Picture = ImageBitmap | HTMLImageElement;

async function decodePicture(bytes: Uint8Array, mime: string): Promise<Picture> {
  const blob = new Blob([bytes as BlobPart], { type: mime });
  // createImageBitmap is fastest but cannot read SVG in every browser; an <img> can.
  if (mime !== "image/svg+xml" && typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(blob);
    } catch {
      // fall through
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export class AssetStore implements Assets {
  private readonly pictures = new Map<string, Picture | "loading" | "failed">();
  private readonly pending = new Set<Promise<unknown>>();
  private pdf: PageSource | null = null;
  private pdfOpening: Promise<void> | null = null;
  private disposed = false;

  /** [onReady] gets the document area to redraw once something has loaded; [openPages] supplies PDF pages. */
  constructor(
    private readonly doc: Pick<XDocument, "assets" | "pdfBytes" | "pages" | "items">,
    private readonly onReady: (area: Bounds) => void,
    private readonly openPages: PageSourceOpener | null = null,
  ) {}

  image(asset: string): CanvasImageSource | null {
    const have = this.pictures.get(asset);
    if (have === undefined) this.load(asset);
    return have && have !== "loading" && have !== "failed" ? have : null;
  }

  pdfPage(page: number, turn: number, pxWide: number): CanvasImageSource | null {
    if (this.pdf) return this.pdf.page(page, turn, pxWide);
    this.openPdf();
    return null;
  }

  /** Decode every image now (thumbnails and exports need them all). */
  async loadAll(): Promise<void> {
    for (const name of this.doc.assets.keys()) this.image(name);
    await this.settled();
  }

  /** Resolves when nothing is loading. */
  async settled(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  /** The page pictures, opened (exports render pages from them directly); null when there are none. */
  async pageSource(): Promise<PageSource | null> {
    this.openPdf();
    await this.pdfOpening;
    return this.pdf;
  }

  dispose(): void {
    this.disposed = true;
    for (const p of this.pictures.values()) if (typeof p === "object" && "close" in p) p.close();
    this.pictures.clear();
    void this.pdf?.close();
    this.pdf = null;
  }

  private track<T>(p: Promise<T>): void {
    this.pending.add(p);
    void p.finally(() => this.pending.delete(p));
  }

  private load(asset: string): void {
    const a = this.doc.assets.get(asset);
    if (!a) {
      this.pictures.set(asset, "failed");
      return;
    }
    this.pictures.set(asset, "loading");
    this.track(
      decodePicture(a.bytes, a.mime).then(
        (pic) => {
          if (this.disposed) return;
          this.pictures.set(asset, pic);
          const area = emptyBounds();
          for (const it of this.doc.items) if (it.kind === "image" && it.asset === asset) unionInto(area, it.bounds);
          if (!isEmptyBounds(area)) this.onReady(area);
        },
        () => this.pictures.set(asset, "failed"),
      ),
    );
  }

  private openPdf(): void {
    if (this.pdfOpening || !this.openPages || !this.doc.pages?.some((pg) => pg.pdfPage !== null)) return;
    const opening = this.openPages(this.doc, (page) => {
      for (const pg of this.doc.pages ?? []) if (pg.pdfPage === page) this.onReady(pg.bounds);
    }).then(
      (pdf) => {
        if (!pdf) return;
        if (this.disposed) {
          void pdf.close();
          return;
        }
        this.pdf = pdf;
        for (const pg of this.doc.pages ?? []) if (pg.pdfPage !== null) this.onReady(pg.bounds);
      },
      (e: unknown) => console.warn("The note's PDF could not be read; its pages stay blank.", e),
    );
    this.pdfOpening = opening;
    this.track(opening);
  }
}
