/**
 * A minimal PDF 1.4 writer for picture pages: each page is one JPEG stretched over the page. That is all a
 * handout of handwriting needs, and it keeps exports free of a PDF library. Follows ISO 32000-1 §7.5 (file
 * structure): binary marker comment, one object per catalog/pages/info/page/contents/image, a cross-reference
 * table of fixed 20-byte entries and a trailer.
 */

export interface PdfPage {
  /** A baseline or progressive JPEG (grey, RGB or CMYK). */
  readonly jpeg: Uint8Array;
  /** Page size in points (1/72 inch). */
  readonly width: number;
  readonly height: number;
}

export interface PdfMeta {
  title?: string;
  creator?: string;
  date?: Date;
}

export interface JpegInfo {
  width: number;
  height: number;
  /** 1 grey, 3 colour (YCbCr/RGB), 4 CMYK. */
  components: number;
}

/** Size and colour components of a JPEG, read from its frame header; null when [b] is not a JPEG. */
export function jpegInfo(b: Uint8Array): JpegInfo | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) {
      i++; // fill byte
      continue;
    }
    // Markers without a length.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      i += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // image data before any frame header
    const length = (b[i + 2] << 8) | b[i + 3];
    if (length < 2) return null;
    // SOF0–SOF15, except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (i + 9 >= b.length) return null;
      const height = (b[i + 5] << 8) | b[i + 6];
      const width = (b[i + 7] << 8) | b[i + 8];
      const components = b[i + 9];
      return width > 0 && height > 0 ? { width, height, components } : null;
    }
    i += 2 + length;
  }
  return null;
}

/** The largest page side PDF readers accept (ISO 32000-1 Annex C: 14 400 units). */
export const MAX_PAGE_POINTS = 14400;

const COLOR_SPACES: Record<number, string> = { 1: "/DeviceGray", 3: "/DeviceRGB", 4: "/DeviceCMYK" };

/** A number as PDF writes it: plain decimal, at most 3 places. */
function pdfNumber(n: number): string {
  const s = n.toFixed(3).replace(/\.?0+$/, "");
  return s === "-0" ? "0" : s;
}

/** A text string any reader shows correctly: UTF-16BE with a byte-order mark, in hex. */
export function pdfText(s: string): string {
  let hex = "<FEFF";
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0");
  return `${hex}>`;
}

/** D:YYYYMMDDHHmmSSZ in UTC. */
function pdfDate(d: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `(D:${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}Z)`;
}

/** PDF syntax is ASCII; anything else here would be a bug. */
function ascii(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 0x7f) throw new Error("PDF syntax must be ASCII.");
    out[i] = c;
  }
  return out;
}

class Writer {
  private readonly chunks: Uint8Array[] = [];
  /** Byte offset of each object, by object number (0 is the free-list head). */
  readonly offsets: number[] = [0];
  length = 0;

  bytes(b: Uint8Array): void {
    this.chunks.push(b);
    this.length += b.length;
  }

  text(s: string): void {
    this.bytes(ascii(s));
  }

  obj(n: number, body: string): void {
    this.offsets[n] = this.length;
    this.text(`${n} 0 obj\n${body}\nendobj\n`);
  }

  stream(n: number, dict: string, data: Uint8Array): void {
    this.offsets[n] = this.length;
    this.text(`${n} 0 obj\n<< ${dict}${dict ? " " : ""}/Length ${data.length} >>\nstream\n`);
    this.bytes(data);
    this.text("\nendstream\nendobj\n");
  }

  result(): Uint8Array {
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const c of this.chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }
}

/** One PDF with a page per picture, in order. Throws on an empty list, a non-JPEG or an impossible page size. */
export function writePdf(pages: readonly PdfPage[], meta: PdfMeta = {}): Uint8Array {
  if (!pages.length) throw new RangeError("A PDF needs at least one page.");
  const images = pages.map((p, i) => {
    const info = jpegInfo(p.jpeg);
    if (!info) throw new Error(`Page ${i + 1} is not a JPEG picture.`);
    const space = COLOR_SPACES[info.components];
    if (!space) throw new Error(`Page ${i + 1} has an unsupported colour layout (${info.components} components).`);
    for (const side of [p.width, p.height]) {
      if (!Number.isFinite(side) || side <= 0 || side > MAX_PAGE_POINTS) {
        throw new RangeError(`Page ${i + 1} must be between 1 and ${MAX_PAGE_POINTS} points on each side.`);
      }
    }
    return { info, space };
  });

  const w = new Writer();
  w.text("%PDF-1.4\n");
  // A comment of bytes above 127, so transfer tools treat the file as binary.
  w.bytes(Uint8Array.of(0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a));

  const pageObj = (i: number) => 4 + 3 * i;
  w.obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  w.obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  const info = [
    meta.title ? `/Title ${pdfText(meta.title)}` : "",
    `/Creator ${pdfText(meta.creator ?? "RevealNotes")}`,
    `/Producer ${pdfText("RevealNotes")}`,
    `/CreationDate ${pdfDate(meta.date ?? new Date())}`,
  ].filter(Boolean);
  w.obj(3, `<< ${info.join(" ")} >>`);

  pages.forEach((p, i) => {
    const { info: jpeg, space } = images[i];
    const width = pdfNumber(p.width);
    const height = pdfNumber(p.height);
    const n = pageObj(i);
    w.obj(
      n,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] ` +
        `/Resources << /XObject << /Im0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`,
    );
    w.stream(n + 1, "", ascii(`q\n${width} 0 0 ${height} 0 0 cm\n/Im0 Do\nQ`));
    // Adobe-style CMYK JPEGs store inverted values.
    const decode = jpeg.components === 4 ? " /Decode [1 0 1 0 1 0 1 0]" : "";
    w.stream(
      n + 2,
      `/Type /XObject /Subtype /Image /Width ${jpeg.width} /Height ${jpeg.height} /ColorSpace ${space} ` +
        `/BitsPerComponent 8 /Filter /DCTDecode${decode}`,
      p.jpeg,
    );
  });

  const count = w.offsets.length;
  const xref = w.length;
  // Each entry is exactly 20 bytes: 10-digit offset, space, 5-digit generation, space, type, 2-byte end of line.
  let table = `xref\n0 ${count}\n0000000000 65535 f\r\n`;
  for (let n = 1; n < count; n++) table += `${String(w.offsets[n]).padStart(10, "0")} 00000 n\r\n`;
  w.text(table);
  w.text(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return w.result();
}
