import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { isEmptyBounds } from "../core/geometry";
import { fixture } from "../test/fixtures";
import { clipByCuts, decodeDocument, decodeStroke, isNoteFileName, mimeFor, newStrokeRaw } from "./decode";
import {
  DecodeError,
  type DecodeErrorCode,
  type DecodeLimits,
  type PlaceholderItem,
  type ShapeItem,
  type StrokeItem,
  type TapeItem,
  type TextItem,
  type XDocument,
} from "./types";

const FIXTURES = ["untitled_1.xcanvas", "untitled_2.xnote", "allkinds.xcanvas", "lecture.xcanvas", "pdfnote.xnote"];

const zip = (manifest: unknown, extra: Record<string, Uint8Array> = {}) =>
  zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)), ...extra });

const canvas = (items: unknown[], extra: Record<string, Uint8Array> = {}) =>
  zip({ format: "xcanvas", version: 1, dpi: 150, items }, extra);

const note = (pages: unknown[], extra: Record<string, unknown> = {}) =>
  zip({ format: "xnote", version: 1, dpi: 150, writer: 67, pages, ...extra });

const decode = (bytes: Uint8Array, limits?: Partial<DecodeLimits>) =>
  decodeDocument("test.xcanvas", bytes, limits ? { limits } : undefined);

/** A short pen stroke along y = [y] from x = [x0], with [config]. */
const stroke = (config: Record<string, unknown> = {}, extra: Record<string, unknown> = {}, x0 = 0, y = 0) => ({
  kind: "stroke",
  tool: "pen",
  config: { base_width: 4, rgba: [10, 20, 30, 255], ...config },
  samples: [
    [x0, y, 1],
    [x0 + 20, y, 1],
    [x0 + 40, y, 1],
    [x0 + 60, y, 1],
  ],
  ...extra,
});

function codeOf(run: () => unknown): DecodeErrorCode | null {
  try {
    run();
  } catch (e) {
    if (e instanceof DecodeError) return e.code;
    throw e;
  }
  return null;
}

/** [bytes] with the central directory record of [name] changed, as a damaged or hostile file would have it. */
function patchEntry(bytes: Uint8Array, name: string, patch: { method?: number; originalSize?: number }): Uint8Array {
  const out = bytes.slice();
  const view = new DataView(out.buffer);
  const want = strToU8(name);
  for (let i = 0; i + 46 <= out.length; i++) {
    if (view.getUint32(i, true) !== 0x02014b50) continue;
    const len = view.getUint16(i + 28, true);
    const at = out.subarray(i + 46, i + 46 + len);
    if (len !== want.length || !at.every((b, k) => b === want[k])) continue;
    if (patch.method !== undefined) view.setUint16(i + 10, patch.method, true);
    if (patch.originalSize !== undefined) view.setUint32(i + 24, patch.originalSize, true);
    return out;
  }
  throw new Error(`no entry ${name}`);
}

describe("decodeDocument: the fixtures", () => {
  it.each(FIXTURES)("%s decodes whole, with unique keys and finite bounds", (name) => {
    const doc = decodeDocument(name, fixture(name));
    expect(doc.name).toBe(name);
    expect(doc.items.length).toBeGreaterThan(0);
    expect(doc.warnings).toEqual([]);
    expect(new Set(doc.items.map((it) => it.key)).size).toBe(doc.items.length);
    doc.items.forEach((it, i) => {
      expect(it.index).toBe(i);
      expect(isEmptyBounds(it.bounds)).toBe(false);
      expect([it.bounds.minX, it.bounds.minY, it.bounds.maxX, it.bounds.maxY].every(Number.isFinite)).toBe(true);
    });
    expect(isEmptyBounds(doc.bounds)).toBe(false);
    expect(doc.signature).toMatch(/^[0-9a-f]{14}$/);
  });

  it("a canvas has no pages and puts no item on one", () => {
    const doc = decodeDocument("lecture.xcanvas", fixture("lecture.xcanvas"));
    expect(doc.format).toBe("xcanvas");
    expect(doc.pages).toBeNull();
    expect(doc.items.length).toBe(64);
    expect(doc.items.every((it) => it.page === null)).toBe(true);
    expect(doc.writer).toBe(47);
    expect(doc.pdfBytes).toBeNull();
    expect(doc.background).toEqual({
      pattern: "grid",
      patternColor: [150, 150, 150, 64],
      spacing: 64,
      paperColor: null,
    });
  });

  it("untitled_2.xnote has its page, and every item on it, inside it", () => {
    const doc = decodeDocument("untitled_2.xnote", fixture("untitled_2.xnote"));
    expect(doc.format).toBe("xnote");
    expect(doc.pages).toHaveLength(1);
    expect(doc.items).toHaveLength(27);
    expect(doc.items.every((it) => it.page === 0)).toBe(true);
    const keyed = /^[a-z]+_[0-9a-f]{14}(-\d+)?$/;
    expect(doc.items.every((it) => keyed.test(it.key) && it.sourceIndex === it.index)).toBe(true);
    const page = doc.pages![0];
    expect(page.pattern).toBe("grid");
    expect(page.patternColor).toEqual([150, 150, 150, 76]);
    // The rulings' 10.837333 mm default at 150 dpi.
    expect(page.spacing).toBeCloseTo(64, 4);
  });

  it("pdfnote.xnote has two PDF pages, centred and stacked, and its PDF", () => {
    const doc = decodeDocument("pdfnote.xnote", fixture("pdfnote.xnote"));
    const [a, b] = doc.pages!;
    expect([a.pdfPage, a.pdfTurn, b.pdfPage, b.pdfTurn]).toEqual([0, 0, 0, 1]);
    expect(a.bounds).toEqual({ minX: 187.5, minY: 0, maxX: 1462.5, maxY: 1650 });
    expect(b.bounds).toEqual({ minX: 0, minY: 1650 + 48, maxX: 1650, maxY: 1650 + 48 + 1275 });
    expect([a.pattern, b.pattern]).toEqual(["none", "none"]);
    expect(doc.pdfBytes!.length).toBe(474);
    expect(doc.writer).toBeNull();
    expect(doc.dpi).toBe(150);
  });

  it("allkinds.xcanvas reads every kind, and only the picture it names", () => {
    const doc = decodeDocument("allkinds.xcanvas", fixture("allkinds.xcanvas"));
    const kinds = new Map<string, number>();
    for (const it of doc.items) kinds.set(it.kind, (kinds.get(it.kind) ?? 0) + 1);
    expect(Object.fromEntries(kinds)).toEqual({ shape: 92, image: 5, stroke: 2, tape: 3 });
    expect([...doc.assets.keys()]).toEqual(["assets/image-1.png"]);
    expect(doc.assets.get("assets/image-1.png")!.mime).toBe("image/png");
    const shapes = doc.items.filter((it): it is ShapeItem => it.kind === "shape").map((s) => s.shapeKind);
    expect(shapes).toEqual(expect.arrayContaining(["glyphs", "fill", "connector", "arrow", "ellipse"]));
  });

  it("a decoded document survives a structured clone (it crosses to and from the decode worker)", () => {
    const doc = decodeDocument("allkinds.xcanvas", fixture("allkinds.xcanvas"));
    const copy = structuredClone(doc);
    expect(copy.items.length).toBe(doc.items.length);
    expect(copy.assets.get("assets/image-1.png")!.bytes).toEqual(doc.assets.get("assets/image-1.png")!.bytes);
    expect((copy.items.find((it) => it.kind === "stroke") as StrokeItem).ribbon.centers).toBeInstanceOf(Float64Array);
  });

  it("the document box covers every item and page; a blank one still has a box", () => {
    const doc = decode(canvas([]));
    expect(doc.items).toEqual([]);
    expect(doc.bounds).toEqual({ minX: 0, minY: 0, maxX: 1000, maxY: 1000 });
    const one = decode(canvas([stroke({}, {}, 5000, 7000)]));
    expect(one.bounds.minX).toBeCloseTo(4998, 6);
    expect(one.bounds.maxY).toBeCloseTo(7002, 6);
  });
});

describe("decodeDocument: places", () => {
  it("sourceIndex counts the entries that are not items; index counts the items kept", () => {
    const doc = decode(
      canvas([42, stroke(), null, { kind: "text", text: "a canvas has no text" }, "x", stroke({}, {}, 100)]),
    );
    expect(doc.items.map((it) => [it.index, it.sourceIndex])).toEqual([
      [0, 1],
      [1, 5],
    ]);
  });

  it("an .xnote's items sit on their page, page coordinates placed in the document", () => {
    const doc = decodeDocument(
      "n.xnote",
      note([
        { width: 400, height: 300, items: [stroke({}, {}, 10, 10)] },
        "not a page",
        { width: 200, height: 100, items: [7, stroke({}, {}, 10, 10)] },
      ]),
    );
    const [a, b] = doc.pages!;
    expect(a.bounds).toEqual({ minX: 0, minY: 0, maxX: 400, maxY: 300 });
    expect(b.bounds).toEqual({ minX: 100, minY: 348, maxX: 300, maxY: 448 });
    expect(doc.items.map((it) => [it.page, it.sourceIndex])).toEqual([
      [0, 0],
      [1, 1],
    ]);
    // The same stroke on two pages: moved by its page's corner, and two different keys.
    expect(doc.items[1].bounds.minX - doc.items[0].bounds.minX).toBeCloseTo(100, 9);
    expect(doc.items[1].bounds.minY - doc.items[0].bounds.minY).toBeCloseTo(348, 9);
    expect(doc.items[0].key).not.toBe(doc.items[1].key);
  });

  it("pages: no area takes the previous size and drops the PDF, turns normalize, no pages is one A4", () => {
    const doc = decodeDocument(
      "n.xnote",
      note([
        { width: 100, height: 200, pdf_page: 0, pdf_turn: 5 },
        { width: 0, height: 50, pdf_page: 1, pdf_turn: 1 },
        { width: 100, height: 200, pdf_page: 2, pdf_turn: -1 },
        { width: 100, height: 200, pdf_turn: 3 },
        { width: 100, height: 200, pdf_page: -4 },
      ]),
    );
    const p = doc.pages!;
    expect(p.map((x) => [x.pdfPage, x.pdfTurn])).toEqual([
      [0, 1],
      [null, 0],
      [2, 3],
      [null, 0],
      [null, 0],
    ]);
    expect(p[1].bounds.maxX - p[1].bounds.minX).toBe(100);
    expect(p[1].bounds.maxY - p[1].bounds.minY).toBe(200);
    const blank = decodeDocument("b.xnote", note([]));
    expect(blank.pages).toHaveLength(1);
    expect(blank.pages![0].bounds.maxX).toBeCloseTo((210 / 25.4) * 150, 9);
    expect(blank.pages![0].bounds.maxY).toBeCloseTo((297 / 25.4) * 150, 9);
  });

  it("page paper: own template first, the note's settings only while it shows the same template", () => {
    const doc = decodeDocument(
      "n.xnote",
      note(
        [
          { width: 100, height: 100 },
          { width: 100, height: 100, style: { template: "dots", page_color: [1, 2, 3, 255] } },
          { width: 100, height: 100, style: { pattern: "lines", spacing: 5 } },
          { width: 100, height: 100, style: { template: "my-notebook" } },
          { width: 100, height: 100, pdf_page: 0, style: { template: "my-notebook" } },
        ],
        { style: { template: "grid", pattern_color: [9, 9, 9, 99], spacing: 100, page_color: [7, 7, 7, 255] } },
      ),
    );
    const [a, b, c, d, e] = doc.pages!;
    expect([a.pattern, a.patternColor, a.spacing, a.color]).toEqual(["grid", [9, 9, 9, 99], 100, [7, 7, 7, 255]]);
    // Another template keeps none of the note's ruling settings (written by XNotes 67, no borrowing).
    expect([b.pattern, b.patternColor, b.color]).toEqual(["dots", [150, 150, 150, 128], [1, 2, 3, 255]]);
    expect(b.spacing).toBeCloseTo(64, 4);
    // A spacing below the template's 2.709333 mm minimum is raised to it.
    expect(c.spacing).toBeCloseTo((2.709333 * 150) / 25.4, 9);
    expect([d.pattern, e.pattern]).toEqual(["none", "none"]);
    expect(doc.background.pattern).toBe("grid");
    // Only the plain page with a custom template is warned about; the PDF page shows its PDF.
    expect(doc.warnings).toEqual([
      { code: "template", count: 1, message: "A page uses a custom template and is shown on plain paper." },
    ]);
  });

  it("a note written before XNotes 67 lets a page borrow the note's ruling colour and spacing", () => {
    const pages = [{ width: 100, height: 100, style: { template: "lines" } }];
    const style = { template: "grid", pattern_color: [9, 9, 9, 99], spacing: 100 };
    const old = decodeDocument("o.xnote", zip({ format: "xnote", version: 1, writer: 60, pages, style }));
    expect([old.pages![0].pattern, old.pages![0].patternColor, old.pages![0].spacing]).toEqual([
      "lines",
      [9, 9, 9, 99],
      100,
    ]);
    const now = decodeDocument("n.xnote", zip({ format: "xnote", version: 1, writer: 67, pages, style }));
    expect(now.pages![0].patternColor).toEqual([150, 150, 150, 128]);
  });

  it("the canvas background takes XNotes' defaults and clamps its spacing", () => {
    expect(decode(zip({ format: "xcanvas", version: 1, items: [] })).background).toEqual({
      pattern: "grid",
      patternColor: [150, 150, 150, 64],
      spacing: 64,
      paperColor: null,
    });
    const at = (spacing: unknown) =>
      decode(zip({ format: "xcanvas", version: 1, background: { spacing, pattern: "dots" }, items: [] })).background;
    expect([at(5).spacing, at(500).spacing, at("NaN").spacing, at("40").spacing]).toEqual([16, 200, 64, 40]);
    expect(at(5).pattern).toBe("dots");
  });
});

describe("decodeDocument: errors", () => {
  it("throws a DecodeError naming the file for each way a file cannot be opened", () => {
    const named = (run: () => unknown) => {
      try {
        run();
      } catch (e) {
        return e instanceof Error ? e.message : "";
      }
      return "";
    };
    expect(codeOf(() => decodeDocument("a.xcanvas", strToU8("hello, not a zip")))).toBe("not-zip");
    expect(codeOf(() => decodeDocument("a.xcanvas", new Uint8Array(0)))).toBe("not-zip");
    expect(codeOf(() => decodeDocument("a.xcanvas", zipSync({})))).toBe("no-manifest");
    expect(codeOf(() => decodeDocument("a.xcanvas", zipSync({ "other.json": strToU8("{}") })))).toBe("no-manifest");
    const raw = (text: string) => zipSync({ "manifest.json": strToU8(text) });
    expect(codeOf(() => decodeDocument("a.xcanvas", raw("{not json")))).toBe("bad-json");
    expect(codeOf(() => decodeDocument("a.xcanvas", raw("[1, 2]")))).toBe("bad-json");
    expect(codeOf(() => decodeDocument("a.xcanvas", zip({ format: "xpaper", items: [] })))).toBe("unsupported-format");
    expect(codeOf(() => decodeDocument("a.xcanvas", zip({ items: [] })))).toBe("unsupported-format");
    expect(named(() => decodeDocument("lecture 3.xcanvas", strToU8("x")))).toContain("lecture 3.xcanvas");
    expect(named(() => decodeDocument("lecture 3.xnote", zip({ format: "x" })))).toContain("lecture 3.xnote");
  });

  it("too-large: the file, the manifest, or the pictures it would unpack", () => {
    const bytes = canvas([stroke()]);
    expect(codeOf(() => decode(bytes, { maxFileBytes: bytes.length - 1 }))).toBe("too-large");
    expect(codeOf(() => decode(bytes, { maxFileBytes: bytes.length }))).toBeNull();
    expect(codeOf(() => decode(bytes, { maxUnzippedBytes: 50 }))).toBe("too-large");
    const picture = { kind: "image", asset: "assets/image-1.png", rect: [0, 0, 10, 10] };
    const big = canvas([picture], { "assets/image-1.png": new Uint8Array(5000) });
    expect(codeOf(() => decode(big, { maxUnzippedBytes: 4000 }))).toBe("too-large");
    expect(codeOf(() => decode(big, { maxUnzippedBytes: 6000 }))).toBeNull();
    // A picture that claims 2 GB is refused before anything is inflated.
    const lying = patchEntry(big, "assets/image-1.png", { originalSize: 0x7fffffff });
    expect(codeOf(() => decode(lying))).toBe("too-large");
    // Limits merge over the defaults: an unknown or NaN limit is ignored.
    expect(codeOf(() => decode(bytes, { maxItems: Number.NaN }))).toBeNull();
  });

  it("a picture that claims less than it holds is cut to what it claims (fflate sizes the output)", () => {
    const picture = { kind: "image", asset: "assets/image-1.png", rect: [0, 0, 10, 10] };
    const short = patchEntry(canvas([picture], { "assets/image-1.png": new Uint8Array(5000) }), "assets/image-1.png", {
      originalSize: 16,
    });
    const doc = decode(short);
    expect(doc.assets.get("assets/image-1.png")!.bytes.length).toBe(16);
    expect(doc.items[0].kind).toBe("image");
  });
});

describe("decodeDocument: limits and unreadable items", () => {
  it("keeps the first maxItems items and says how many there were", () => {
    const doc = decode(canvas([stroke(), stroke({}, {}, 100), stroke({}, {}, 200), 5, stroke({}, {}, 300)]), {
      maxItems: 2,
    });
    expect(doc.items.map((it) => it.sourceIndex)).toEqual([0, 1]);
    expect(doc.warnings).toEqual([
      { code: "limit", count: 2, message: "This file has 4 items; only the first 2 are shown." },
    ]);
  });

  it("cuts a stroke with more than maxSamplesPerStroke samples", () => {
    const samples = Array.from({ length: 10 }, (_, i) => [i * 10, 0, 1]);
    const doc = decode(canvas([{ kind: "stroke", config: { base_width: 2 }, samples }]), { maxSamplesPerStroke: 4 });
    const s = doc.items[0] as StrokeItem;
    expect(s.bounds.maxX).toBeLessThan(31 + 1e-9);
    expect(doc.warnings).toEqual([
      { code: "limit", count: 1, message: "A very long stroke was cut short at 4 points." },
    ]);
  });

  it("caps a shape's count at maxShapeCount", () => {
    const line = (n: number) => ({ kind: "shape", shape: "math_number_line", start: [0, 0], end: [300, 40], n });
    const capped = decode(canvas([line(5000)]), { maxShapeCount: 10 });
    const ten = decode(canvas([line(10)]));
    expect((capped.items[0] as ShapeItem).paths).toEqual((ten.items[0] as ShapeItem).paths);
    expect(capped.warnings.map((w) => [w.code, w.count])).toEqual([["limit", 1]]);
    expect(decode(canvas([line(5000)])).warnings.map((w) => w.code)).toEqual(["limit"]);
  });

  it("a stroke out at 1e400 cannot be read and is left out; one past float range shows as a box", () => {
    const text =
      '{"format":"xcanvas","version":1,"items":[' +
      '{"kind":"stroke","samples":[[0,0,1],[1e400,0,1]]},' +
      '{"kind":"stroke","samples":[[0,0,1],[1e39,0,1]]},' +
      '{"kind":"stroke","samples":[[0,0,1],[10,0,1]]}]}';
    const doc = decode(zipSync({ "manifest.json": strToU8(text) }));
    expect(doc.items.map((it) => [it.kind, it.sourceIndex])).toEqual([
      ["placeholder", 1],
      ["stroke", 2],
    ]);
    const box = doc.items[0] as PlaceholderItem;
    expect(box.rawKind).toBe("stroke");
    expect(box.bounds.maxX).toBeCloseTo(1e39 + 1.5, -30);
    expect(doc.warnings).toEqual([
      { code: "unreadable-item", count: 1, message: "An item could not be read and was left out." },
      { code: "unreadable-item", count: 1, message: "An item could not be read and is shown as a box." },
    ]);
  });

  it("kinds XNotes does not have show as boxes where they have coordinates, else are left out", () => {
    const doc = decode(
      canvas([{ kind: "sticker", rect: [10, 20, 30, 40] }, { kind: "sticker" }, { kind: "sticker", start: [1, 2] }]),
    );
    expect(doc.items.map((it) => (it as PlaceholderItem).rawKind)).toEqual(["sticker", "sticker"]);
    expect(doc.items[0].bounds).toEqual({ minX: 10, minY: 20, maxX: 40, maxY: 60 });
    expect(doc.warnings).toEqual([
      { code: "approximated", count: 2, message: "2 items of kinds RevealNotes does not know are shown as boxes." },
      { code: "skipped", count: 1, message: "An item of a kind RevealNotes does not know was left out." },
    ]);
  });

  it("audio shows as a box when its recording is in the file, and is dropped without it", () => {
    const clip = (asset: string, rect?: number[]) => ({ kind: "audio", asset, ...(rect ? { rect } : {}) });
    const doc = decode(
      canvas([clip("assets/audio-1.m4a", [0, 0, 100, 20]), clip("assets/audio-2.m4a"), clip("assets/audio-9.m4a")], {
        "assets/audio-1.m4a": new Uint8Array(4),
        "assets/audio-2.m4a": new Uint8Array(4),
      }),
    );
    expect(doc.items.map((it) => [it.kind, it.sourceIndex])).toEqual([
      ["placeholder", 0],
      ["placeholder", 1],
    ]);
    // AudioItem.boxAt: 64 mm × 14 mm centred on the canvas origin.
    const w = (64 / 25.4) * 150;
    const h = (14 / 25.4) * 150;
    expect(doc.items[1].bounds.minX).toBeCloseTo(-w / 2, 9);
    expect(doc.items[1].bounds.maxY).toBeCloseTo(h / 2, 9);
    expect(doc.warnings).toEqual([
      { code: "approximated", count: 2, message: "2 audio clips are shown as boxes (audio does not play)." },
    ]);
  });

  it("pictures: a missing or damaged file shows a box; an unnamed entry is not unpacked", () => {
    const pic = (asset: string) => ({ kind: "image", asset, rect: [0, 0, 10, 10] });
    const bytes = canvas([pic("assets/image-1.png"), pic("assets/image-2.png"), pic("assets/image-9.png")], {
      "assets/image-1.png": new Uint8Array(64),
      "assets/image-2.png": new Uint8Array(64),
      "assets/image-3.png": new Uint8Array(64),
    });
    const doc = decode(patchEntry(bytes, "assets/image-2.png", { method: 99 }));
    expect(doc.items.map((it) => it.kind)).toEqual(["image", "placeholder", "placeholder"]);
    expect([...doc.assets.keys()]).toEqual(["assets/image-1.png"]);
    expect(doc.warnings).toEqual([
      { code: "approximated", count: 1, message: "A picture in the file is damaged and is shown as a box." },
      { code: "approximated", count: 1, message: "A picture is missing from the file and is shown as a box." },
    ]);
  });

  it("a newer format version is read, with a warning naming the file", () => {
    const doc = decodeDocument("v2.xcanvas", zip({ format: "xcanvas", version: 2, items: [] }));
    expect(doc.version).toBe(2);
    expect(doc.warnings.map((w) => w.code)).toEqual(["untested-version"]);
    expect(doc.warnings[0].message).toContain("v2.xcanvas");
    expect(decodeDocument("v.xcanvas", zip({ format: "xcanvas", items: [] })).warnings[0].message).toContain(
      "does not say which",
    );
  });
});

describe("decodeDocument: XNotes defaults", () => {
  const one = <T>(item: unknown): T => decode(canvas([item])).items[0] as T;

  it("stroke alpha follows Stroke.renderColor: opacity when set, the highlighter's own alpha, truncated", () => {
    expect(one<StrokeItem>(stroke()).alpha).toBe(1);
    expect(one<StrokeItem>(stroke({ opacity: 0.5 })).alpha).toBe(127 / 255);
    expect(one<StrokeItem>(stroke({ opacity: 0.01 })).alpha).toBe(25 / 255);
    expect(one<StrokeItem>(stroke({ opacity: 0.5, rgba: [10, 20, 30, 128] })).alpha).toBe(64 / 255);
    expect(one<StrokeItem>(stroke({ rgba: [10, 20, 30, 128] })).alpha).toBe(128 / 255);
    const hi = one<StrokeItem>({ ...stroke({ opacity: 0.9 }), tool: "highlighter" });
    expect([hi.alpha, hi.blend, hi.color]).toEqual([89 / 255, "multiply", [10, 20, 30, 255]]);
    const inverse = one<StrokeItem>({
      ...stroke({ highlighter_inverse: true, highlighter_alpha: 0.5 }),
      tool: "highlighter",
    });
    expect([inverse.alpha, inverse.blend]).toEqual([127 / 255, "screen"]);
    expect(one<StrokeItem>(stroke()).blend).toBe("source-over");
  });

  it("neon glows opaque on every pen but the highlighter and the dashed pen", () => {
    const neon = one<StrokeItem>(stroke({ neon: true, opacity: 0.5 }));
    expect(neon.alpha).toBe(1);
    expect(neon.neon).toEqual({
      strength: 0.6,
      wide: Math.max(4 * (1.8 + 5 * 0.6), 6),
      tight: Math.max(4 * (0.7 + 1.8 * 0.6), 2.5),
    });
    expect(one<StrokeItem>({ ...stroke({ neon: true }), tool: "highlighter" }).neon).toBeNull();
    const dashed = one<StrokeItem>({ ...stroke({ neon: true, dash_length: 6 }), tool: "dashed" });
    expect([dashed.neon, dashed.dashed]).toEqual([null, { width: 4, on: 6, gap: 8 }]);
  });

  it("a stroke without a colour, width or tool is XNotes' legacy green pen, 3 wide", () => {
    const s = one<StrokeItem>({ kind: "stroke", samples: [[0, 0, 1]] });
    expect([s.tool, s.color, s.alpha]).toEqual(["pen", [0, 230, 118, 255], 1]);
    expect(s.bounds).toEqual({ minX: -1.5, minY: -1.5, maxX: 1.5, maxY: 1.5 });
    expect(one<StrokeItem>({ ...stroke(), tool: "calligraphy" }).tool).toBe("calligraphy");
    expect(one<StrokeItem>({ ...stroke(), tool: "brush-of-the-future" }).tool).toBe("pen");
  });

  it("a taper saved without its tip takes the legacy 0.30 (ToolDefaults.LEGACY_TAPER_TIP)", () => {
    const widths = (config: Record<string, unknown>) =>
      Array.from(one<StrokeItem>({ ...stroke({ taper_enabled: true, ...config }), tool: "taper" }).ribbon.halfWidths);
    expect(widths({})).toEqual(widths({ taper_min_factor: 0.3 }));
    expect(widths({})).not.toEqual(widths({ taper_min_factor: 0 }));
  });

  it("a note's legacy taper_length turns the taper on; a canvas ignores it", () => {
    const legacy = stroke({ taper_length: 30 });
    const onPage = decodeDocument("n.xnote", note([{ width: 500, height: 500, items: [legacy] }]));
    const tapered = decodeDocument(
      "n.xnote",
      note([{ width: 500, height: 500, items: [stroke({ taper_enabled: true })] }]),
    );
    const plain = decodeDocument("n.xnote", note([{ width: 500, height: 500, items: [stroke()] }]));
    const ribbon = (d: XDocument) => Array.from((d.items[0] as StrokeItem).ribbon.halfWidths);
    expect(ribbon(onPage)).toEqual(ribbon(tapered));
    expect(ribbon(onPage)).not.toEqual(ribbon(plain));
    const onCanvas = (s: unknown) => Array.from(one<StrokeItem>(s).ribbon.halfWidths);
    expect(onCanvas(legacy)).toEqual(onCanvas(stroke()));
  });

  it("room cuts are kept unit-length and placed with their page; a degenerate one is dropped", () => {
    const s = one<StrokeItem>(stroke({}, { cuts: [[30, 0, 2, 0], [0, 0, 0, 0], [1, 2, 3]] }));
    expect(s.cuts).toEqual([[30, 0, 1, 0]]);
    expect(s.bounds.maxX).toBeCloseTo(30, 9);
  });

  it("a shape without a width or colour is 3 wide in XNotes' green", () => {
    const s = one<ShapeItem>({ kind: "shape", shape: "rectangle", start: [0, 0], end: [100, 50] });
    expect([s.shapeKind, s.width, s.stroke, s.fill, s.dash, s.neon]).toEqual([
      "rectangle",
      3,
      [0, 230, 118, 255],
      null,
      null,
      null,
    ]);
    expect(s.bounds).toEqual({ minX: -1.5, minY: -1.5, maxX: 101.5, maxY: 51.5 });
    const styled = one<ShapeItem>({
      kind: "shape",
      shape: "circle",
      start: [0, 0],
      end: [10, 10],
      dashed: true,
      neon: true,
    });
    expect([styled.dash, styled.neon]).toEqual([[10, 8], 0.6]);
    const unknown = one<ShapeItem>({ kind: "shape", shape: "no-such-shape", start: [0, 0], end: [9, 9] });
    expect(unknown.shapeKind).toBe("rectangle");
  });

  it("a shape label takes the outline's colour, 13 pt, and keeps to its line", () => {
    const s = one<ShapeItem>({
      kind: "shape",
      shape: "rectangle",
      start: [0, 0],
      end: [200, 100],
      stroke_rgba: [1, 2, 3, 255],
      label: { text: "Box" },
    });
    expect(s.label!.color).toEqual([1, 2, 3, 255]);
    expect(s.label!.size).toBeCloseTo((13 * 150) / 72, 9);
    const blank = one<ShapeItem>({ kind: "shape", shape: "square", start: [0, 0], end: [9, 9], label: { text: "" } });
    expect(blank.label).toBeNull();
  });

  it("tape: XNotes' green, 36 wide when the width is missing or not above 0, capped at maxTapeWidth", () => {
    const tape = (extra: Record<string, unknown>) => ({ kind: "tape", points: [[0, 0], [100, 0]], ...extra });
    const height = (t: TapeItem) => t.bounds.maxY - t.bounds.minY;
    const plain = one<TapeItem>(tape({}));
    expect([plain.color, height(plain)]).toEqual([[0, 230, 118, 255], 36]);
    expect(plain.printColor[3]).toBe(255);
    for (const width of [0, -5, "wide", null]) expect(height(one<TapeItem>(tape({ width })))).toBe(36);
    expect(height(one<TapeItem>(tape({ width: 50, rgba: [1, 2, 3, 40] })))).toBe(50);
    expect(one<TapeItem>(tape({ rgba: [1, 2, 3, 40] })).color).toEqual([1, 2, 3, 255]);
    const wide = decode(canvas([tape({ width: 10_000 })]));
    expect(height(wide.items[0] as TapeItem)).toBe(4000);
    expect(wide.warnings).toEqual([{ code: "limit", count: 1, message: "A tape wider than 4000 px was narrowed." }]);
    expect(decode(canvas([{ kind: "tape", points: [[0, 0]] }])).items).toEqual([]);
  });

  it("tape on a note: a width that is there but unreadable reads as 300, as XNotes' note reader has it", () => {
    const tape = (extra: Record<string, unknown>) => ({ kind: "tape", points: [[0, 0], [100, 0]], ...extra });
    const doc = decodeDocument(
      "n.xnote",
      note([{ width: 900, height: 900, items: [tape({ width: "wide" }), tape({ width: null }), tape({})] }]),
    );
    expect(doc.items.map((t) => t.bounds.maxY - t.bounds.minY)).toEqual([300, 300, 36]);
  });

  it("text boxes: on a note only, blank ones dropped, padded like XNotes' box", () => {
    const doc = decodeDocument(
      "n.xnote",
      note([
        { width: 900, height: 900 },
        {
          width: 900,
          height: 900,
          items: [
            { kind: "text", text: "Hello", pos: [10, 20], width: 200 },
            { kind: "text", text: "  \n ", pos: [10, 20] },
            { kind: "text", text: "Hi", pos: [0, 0], rgba: [5, 6, 7, 255], point_size: 26, auto_width: true },
          ],
        },
      ]),
    );
    const [a, b] = doc.items as TextItem[];
    const top = 900 + 48;
    expect([a.x, a.y, a.width, a.color, a.lines]).toEqual([10, top + 20, 200, [236, 236, 236, 255], ["Hello"]]);
    expect(a.bounds.minX).toBe(-2);
    expect(a.bounds.minY).toBe(top + 12);
    expect(a.bounds.maxX).toBe(10 + 200 + 12);
    expect(a.fontSize).toBeCloseTo((13 * 150) / 72, 9);
    expect([b.color, b.lines]).toEqual([[5, 6, 7, 255], ["Hi"]]);
    expect(b.fontSize).toBeCloseTo((26 * 150) / 72, 9);
    expect(b.width).toBeGreaterThanOrEqual(20);
    expect(doc.items).toHaveLength(2);
  });
});

describe("single strokes and file names", () => {
  it("newStrokeRaw writes XNotes stroke JSON, compactly rounded, that decodes back", () => {
    const raw = newStrokeRaw({
      tool: "highlighter",
      rgba: [255, 200, 0, 255],
      baseWidth: 12,
      samples: [
        [1.23456, 7.891, 0.123456],
        [10.005, 20, 1],
      ],
    });
    expect(raw).toEqual({
      kind: "stroke",
      tool: "highlighter",
      config: { base_width: 12, pressure_enabled: true, rgba: [255, 200, 0, 255], highlighter_alpha: 0.35 },
      smooth_scale: 1,
      samples: [
        [1.23, 7.89, 0.123],
        [10.01, 20, 1],
      ],
    });
    const pen = newStrokeRaw({ tool: "pen", rgba: [0, 0, 0, 255], baseWidth: 2, samples: [[0, 0, 0.5]] });
    expect((pen.config as Record<string, unknown>).highlighter_alpha).toBe(1);
    const s = decodeStroke(raw, { key: "ink_1", index: 7, sourceIndex: -1, page: null });
    expect([s.key, s.index, s.page, s.tool, s.blend]).toEqual(["ink_1", 7, null, "highlighter", "multiply"]);
  });

  it("decodeStroke places a page's ink by the page's corner", () => {
    const raw = newStrokeRaw({ tool: "pen", rgba: [0, 0, 0, 255], baseWidth: 2, samples: [[10, 10, 1]] });
    const here = decodeStroke(raw, { key: "k", index: 0, sourceIndex: -1, page: null });
    const there = decodeStroke(raw, { key: "k", index: 0, sourceIndex: -1, page: 2, dx: 100, dy: 2000 });
    expect(there.bounds.minX - here.bounds.minX).toBeCloseTo(100, 9);
    expect(there.bounds.minY - here.bounds.minY).toBeCloseTo(2000, 9);
    expect(there.page).toBe(2);
  });

  it("isNoteFileName and mimeFor go by the extension, in any case", () => {
    expect(["a.xcanvas", "B.XNOTE", "c.XCanvas"].map(isNoteFileName)).toEqual([true, true, true]);
    expect(["a.xcanvas.zip", "xnote", "a.note", "a.revealnotes"].some(isNoteFileName)).toBe(false);
    expect(["a.PNG", "b.jpg", "c.JPEG", "d.webp", "e.gif", "f.svg", "g.bmp", "h.heic"].map(mimeFor)).toEqual([
      "image/png",
      "image/jpeg",
      "image/jpeg",
      "image/webp",
      "image/gif",
      "image/svg+xml",
      "image/bmp",
      "application/octet-stream",
    ]);
  });

  it("clipByCuts keeps what lies on the near side of every edge", () => {
    const square = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    expect(clipByCuts(square, [[4, 0, 1, 0]])).toEqual([
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 4, y: 10 },
      { x: 0, y: 10 },
    ]);
    expect(clipByCuts(square, [[-1, 0, 1, 0]])).toEqual([]);
    expect(clipByCuts(square, [])).toBe(square);
  });
});
