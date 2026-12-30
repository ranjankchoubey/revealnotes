import { describe, expect, it } from "vitest";
import { fixture } from "../test/fixtures";
import { jpegInfo, pdfText, writePdf, type PdfPage } from "./pdf";

const rgb = fixture("rgb-4x2.jpg");
const grey = fixture("grey-3x5.jpg");
const progressive = fixture("rgb-4x2-progressive.jpg");

const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join("");

async function openWithPdfJs(bytes: Uint8Array) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  return pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
}

describe("jpegInfo", () => {
  it("reads size and colour components from the frame header", () => {
    expect(jpegInfo(rgb)).toEqual({ width: 4, height: 2, components: 3 });
    expect(jpegInfo(grey)).toEqual({ width: 3, height: 5, components: 1 });
    expect(jpegInfo(progressive)).toEqual({ width: 4, height: 2, components: 3 });
  });

  it("rejects what is not a JPEG", () => {
    expect(jpegInfo(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(jpegInfo(rgb.subarray(0, 12))).toBeNull();
    expect(jpegInfo(new Uint8Array())).toBeNull();
  });
});

describe("writePdf", () => {
  const pages: PdfPage[] = [
    { jpeg: rgb, width: 595.28, height: 841.89 },
    { jpeg: grey, width: 842, height: 595 },
  ];
  const bytes = writePdf(pages, { title: "Équations — Part 1", date: new Date("2026-03-04T05:06:07Z") });
  const text = latin1(bytes);

  it("has a valid cross-reference table: 20-byte entries pointing at their objects", () => {
    const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)?.[1]);
    expect(text.slice(startxref, startxref + 5)).toBe("xref\n");
    const head = /^xref\n0 (\d+)\n/.exec(text.slice(startxref))!;
    const count = Number(head[1]);
    const table = text.slice(startxref + head[0].length, startxref + head[0].length + 20 * count);
    expect(table.slice(0, 20)).toBe("0000000000 65535 f\r\n");
    for (let n = 1; n < count; n++) {
      const entry = table.slice(20 * n, 20 * n + 20);
      expect(entry).toMatch(/^\d{10} 00000 n\r\n$/);
      const offset = Number(entry.slice(0, 10));
      expect(text.slice(offset, offset + `${n} 0 obj`.length)).toBe(`${n} 0 obj`);
    }
    expect(text.slice(startxref + head[0].length + 20 * count)).toMatch(/^trailer\n<< \/Size \d+ \/Root 1 0 R \/Info 3 0 R >>/);
  });

  it("labels each picture with its real colour space", () => {
    expect(text).toContain("/Width 4 /Height 2 /ColorSpace /DeviceRGB");
    expect(text).toContain("/Width 3 /Height 5 /ColorSpace /DeviceGray");
  });

  it("opens in pdf.js with the right pages, sizes and title", async () => {
    const pdf = await openWithPdfJs(bytes);
    expect(pdf.numPages).toBe(2);
    const p1 = await pdf.getPage(1);
    expect(p1.view[2]).toBeCloseTo(595.28, 2);
    expect(p1.view[3]).toBeCloseTo(841.89, 2);
    const p2 = await pdf.getPage(2);
    expect(p2.view.slice(2)).toEqual([842, 595]);
    const ops = await p1.getOperatorList();
    expect(ops.fnArray.length).toBeGreaterThan(0);
    const { info } = (await pdf.getMetadata()) as { info: Record<string, unknown> };
    expect(info.Title).toBe("Équations — Part 1");
    expect(info.Creator).toBe("RevealNotes");
    await pdf.loadingTask.destroy();
  });

  it("refuses an empty list, non-JPEG pictures and impossible page sizes", () => {
    expect(() => writePdf([])).toThrow(RangeError);
    expect(() => writePdf([{ jpeg: new Uint8Array([1, 2, 3]), width: 10, height: 10 }])).toThrow(/not a JPEG/);
    expect(() => writePdf([{ jpeg: rgb, width: 0, height: 10 }])).toThrow(RangeError);
    expect(() => writePdf([{ jpeg: rgb, width: 20000, height: 10 }])).toThrow(RangeError);
    expect(() => writePdf([{ jpeg: rgb, width: Number.NaN, height: 10 }])).toThrow(RangeError);
  });
});

describe("pdfText", () => {
  it("writes UTF-16BE hex with a byte-order mark", () => {
    expect(pdfText("Aé")).toBe("<FEFF004100E9>");
    expect(pdfText("")).toBe("<FEFF>");
  });
});
