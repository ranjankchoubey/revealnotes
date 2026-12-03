import type { Bounds, CanvasDoc, PageInfo } from "../format/xcanvas";
import { detectDocumentPages } from "./clustering";
import { render, type PaperMode } from "../render/draw";

export interface PdfPageInput {
  imageBytes: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
  ptWidth: number;
  ptHeight: number;
}

const enc = new TextEncoder();
const strToBytes = (s: string) => enc.encode(s);

/**
 * Builds a valid, self-contained multi-page PDF 1.4 document embedding high-resolution JPEG pages.
 * Fully standards-compliant and zero-dependency.
 */
export function buildPdfDocument(pages: PdfPageInput[]): Uint8Array {
  if (pages.length === 0) {
    // 1x1 white fallback
    pages = [
      {
        imageBytes: new Uint8Array([
          0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48, 0x00,
          0x48, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
          0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
          0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
          0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
          0xff, 0xff, 0xff, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff,
          0xc4, 0x00, 0x1f, 0x00, 0x00, 0x01, 0x05, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00,
          0x00, 0x00, 0x00, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0xff, 0xda,
          0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xbf, 0x80, 0xff, 0xd9,
        ]),
        pixelWidth: 1,
        pixelHeight: 1,
        ptWidth: 595.28,
        ptHeight: 841.89,
      },
    ];
  }

  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  const offsets: number[] = [0];

  function addBytes(buf: Uint8Array) {
    chunks.push(buf);
    byteLength += buf.length;
  }

  function addString(str: string) {
    addBytes(strToBytes(str));
  }

  addString("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n");

  // Obj 1: Catalog
  offsets.push(byteLength);
  addString("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  // Obj 2: Pages root
  const numPages = pages.length;
  const kids: string[] = [];
  for (let i = 0; i < numPages; i++) {
    kids.push(`${3 + i * 3} 0 R`);
  }
  offsets.push(byteLength);
  addString(`2 0 obj\n<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${numPages} >>\nendobj\n`);

  for (let i = 0; i < numPages; i++) {
    const page = pages[i];
    const pageObjId = 3 + i * 3;
    const contentObjId = 4 + i * 3;
    const imageObjId = 5 + i * 3;
    const imName = `/Im${i + 1}`;
    const w = page.ptWidth.toFixed(2);
    const h = page.ptHeight.toFixed(2);

    // Page object
    offsets.push(byteLength);
    addString(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /ProcSet [/PDF /ImageC] /XObject << ${imName} ${imageObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );

    // Content stream
    const streamContent = `q\n${w} 0 0 ${h} 0 0 cm\n${imName} Do\nQ\n`;
    const streamContentBytes = strToBytes(streamContent);
    offsets.push(byteLength);
    addString(`${contentObjId} 0 obj\n<< /Length ${streamContentBytes.length} >>\nstream\n`);
    addBytes(streamContentBytes);
    addString("endstream\nendobj\n");

    // Image XObject
    offsets.push(byteLength);
    addString(
      `${imageObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${page.pixelWidth} /Height ${page.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.imageBytes.length} >>\nstream\n`
    );
    addBytes(page.imageBytes);
    addString("\nendstream\nendobj\n");
  }

  const startXref = byteLength;
  addString(`xref\n0 ${offsets.length}\n0000000000 65535 f \r\n`);
  for (let i = 1; i < offsets.length; i++) {
    const offStr = offsets[i].toString().padStart(10, "0");
    addString(`${offStr} 00000 n \r\n`);
  }

  addString(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${startXref}\n%%EOF\n`);

  const out = new Uint8Array(byteLength);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}

async function renderPageToJpeg(
  doc: CanvasDoc,
  pageBounds: Bounds,
  pageInfo: PageInfo | null,
  paper: PaperMode,
  dpi: number
): Promise<PdfPageInput> {
  const bw = Math.max(1, pageBounds.maxX - pageBounds.minX);
  const bh = Math.max(1, pageBounds.maxY - pageBounds.minY);

  const maxDim = Math.max(bw, bh);
  const scale = Math.min(2, Math.max(1, 2400 / maxDim));
  const pixelWidth = Math.round(bw * scale);
  const pixelHeight = Math.round(bh * scale);

  const ptWidth = (bw / dpi) * 72;
  const ptHeight = (bh / dpi) * 72;

  const canvas = document.createElement("canvas");
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not create 2D canvas context");

  const pageDoc: CanvasDoc = pageInfo ? { ...doc, pages: [pageInfo] } : doc;

  let waiting = false;
  const draw = () => {
    waiting = false;
    render(ctx, {
      doc: pageDoc,
      view: { zoom: 1, scrollX: pageBounds.minX, scrollY: pageBounds.minY },
      width: bw,
      height: bh,
      paper,
      onAsset: () => (waiting = true),
    });
  };

  draw();
  for (let attempt = 0; attempt < 8; attempt++) {
    if (!waiting && attempt > 0) break;
    await new Promise((r) => setTimeout(r, 150));
    draw();
  }

  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.92));
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error("Failed to encode canvas to JPEG");

  const imageBytes = new Uint8Array(await blob.arrayBuffer());
  return {
    imageBytes,
    pixelWidth,
    pixelHeight,
    ptWidth,
    ptHeight,
  };
}

/**
 * Renders every page of the document and packages them into a multi-page PDF document.
 */
export async function buildLessonPdf(
  doc: CanvasDoc,
  paper: PaperMode,
  onProgress?: (current: number, total: number) => void
): Promise<Uint8Array> {
  const dpi = doc.dpi || 150;

  interface PageTarget {
    bounds: Bounds;
    pageInfo: PageInfo | null;
  }

  const targets: PageTarget[] = [];
  if (doc.pages && doc.pages.length > 0) {
    for (const pg of doc.pages) {
      targets.push({ bounds: pg.bounds, pageInfo: pg });
    }
  } else {
    const detected = detectDocumentPages(doc);
    for (const dp of detected) {
      targets.push({ bounds: dp.bounds, pageInfo: null });
    }
  }

  if (targets.length === 0) {
    targets.push({ bounds: doc.bounds, pageInfo: null });
  }

  const total = targets.length;
  const pdfPages: PdfPageInput[] = [];

  for (let i = 0; i < targets.length; i++) {
    onProgress?.(i + 1, total);
    const { bounds, pageInfo } = targets[i];
    const pageData = await renderPageToJpeg(doc, bounds, pageInfo, paper, dpi);
    pdfPages.push(pageData);
  }

  return buildPdfDocument(pdfPages);
}
