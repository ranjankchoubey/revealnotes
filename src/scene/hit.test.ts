import { describe, expect, it } from "vitest";
import type { Point, Vec2 } from "../core/geometry";
import { canvasOf } from "../format/testing";
import type { ShapeItem, XItem } from "../format/types";
import type { Contour, ShapePath } from "../ink/shapes/types";
import { hitItem, pickAt, ringInside, ringMembers } from "./hit";

const items = (list: unknown[], extra: Record<string, Uint8Array> = {}): XItem[] => canvasOf(list, extra).items;

const one = (item: unknown, extra: Record<string, Uint8Array> = {}): XItem => items([item], extra)[0];

/** A pen line from (x0, y) to (x1, y), [width] wide at full pressure. */
const line = (x0: number, x1: number, y: number, width = 4, extra: Record<string, unknown> = {}) => ({
  kind: "stroke",
  tool: "pen",
  config: { base_width: width, rgba: [0, 0, 0, 255] },
  samples: Array.from({ length: 11 }, (_, i) => [x0 + ((x1 - x0) * i) / 10, y, 1]),
  ...extra,
});

const rectangle = (x0: number, y0: number, x1: number, y1: number, extra: Record<string, unknown> = {}) => ({
  kind: "shape",
  shape: "rectangle",
  start: [x0, y0],
  end: [x1, y1],
  stroke_width: 2,
  ...extra,
});

const square = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

describe("hitItem", () => {
  it("a stroke is hit along its ink, within its width and the tolerance", () => {
    const s = one(line(0, 100, 0));
    expect(hitItem(s, 50, 1, 0)).toBe(true);
    expect(hitItem(s, 50, -1.9, 0)).toBe(true);
    expect(hitItem(s, 50, 5, 0)).toBe(false);
    expect(hitItem(s, 50, 5, 3.5)).toBe(true);
    expect(hitItem(s, 150, 0, 0)).toBe(false);
  });

  it("a dashed pen is hit across its whole width, however light the pressure", () => {
    const thin = { ...line(0, 100, 0, 10), tool: "dashed" };
    thin.samples = thin.samples.map(([x, y]) => [x, y, 0.05]);
    const s = one(thin);
    expect(hitItem(s, 50, 4.5, 0)).toBe(true);
    expect(hitItem(s, 50, 5.5, 0)).toBe(false);
  });

  it("a stroke is not hit where a room cut hides it", () => {
    const s = one(line(0, 100, 0, 4, { cuts: [[50, 0, 1, 0]] }));
    expect(hitItem(s, 25, 0, 0)).toBe(true);
    expect(hitItem(s, 49, 0, 0)).toBe(true);
    expect(hitItem(s, 75, 0, 0)).toBe(false);
    expect(hitItem(s, 51, 0, 5)).toBe(false);
  });

  it("an unfilled rectangle is hit on its outline, not in its empty middle", () => {
    const s = one(rectangle(0, 0, 100, 100));
    expect(hitItem(s, 50, 50, 0)).toBe(false);
    expect(hitItem(s, 0, 50, 0)).toBe(true);
    expect(hitItem(s, 100.9, 50, 0)).toBe(true);
    expect(hitItem(s, 2, 50, 0)).toBe(false);
    expect(hitItem(s, 2, 50, 1.5)).toBe(true);
    expect(hitItem(s, 150, 50, 10)).toBe(false);
  });

  it("a filled rectangle is hit anywhere inside", () => {
    const s = one(rectangle(0, 0, 100, 100, { fill_rgba: [255, 0, 0, 128] }));
    expect(hitItem(s, 50, 50, 0)).toBe(true);
    expect(hitItem(s, 99, 1, 0)).toBe(true);
    expect(hitItem(s, 120, 50, 0)).toBe(false);
  });

  it("a shape's label is hit inside its box, even in an unfilled shape", () => {
    const labelled = one(rectangle(0, 0, 400, 200, { label: { text: "Hello" } }));
    const plain = one(rectangle(0, 0, 400, 200));
    expect(hitItem(labelled, 200, 100, 0)).toBe(true);
    expect(hitItem(plain, 200, 100, 0)).toBe(false);
    expect(hitItem(labelled, 30, 30, 0)).toBe(false);
  });

  it("a fill path follows its own fill rule", () => {
    const ring = (x0: number, y0: number, x1: number, y1: number, clockwise: boolean): Contour => {
      const pts = clockwise ? square(x0, y0, x1, y1) : square(x0, y0, x1, y1).reverse();
      return {
        start: { x: pts[0][0], y: pts[0][1] },
        segs: pts.slice(1).map(([x, y]) => ({ t: "L" as const, end: { x, y } })),
        closed: true,
      };
    };
    const fill = (fillRule: ShapePath["fillRule"], sameWay: boolean): ShapeItem => ({
      kind: "shape",
      key: "fill_test",
      index: 0,
      sourceIndex: 0,
      page: null,
      raw: {},
      bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100 },
      shapeKind: "fill",
      paths: [{ contours: [ring(0, 0, 100, 100, true), ring(25, 25, 75, 75, sameWay)], role: "FILL_ONLY", fillRule }],
      stroke: [0, 0, 0, 255],
      width: 3,
      fill: [0, 0, 255, 255],
      dash: null,
      neon: null,
      label: null,
    });
    expect(hitItem(fill("evenodd", true), 50, 50, 0)).toBe(false);
    expect(hitItem(fill("evenodd", true), 10, 50, 0)).toBe(true);
    expect(hitItem(fill("nonzero", true), 50, 50, 0)).toBe(true);
    expect(hitItem(fill("nonzero", false), 50, 50, 0)).toBe(false);
    expect(hitItem(fill("nonzero", false), 10, 50, 0)).toBe(true);
  });

  it("a turned picture is hit inside its turned frame only", () => {
    const png = new Uint8Array([137, 80, 78, 71]);
    const im = one(
      { kind: "image", asset: "assets/image-1.png", rect: [0, 0, 100, 50], angle: Math.PI / 2 },
      { "assets/image-1.png": png },
    );
    expect(im.kind).toBe("image");
    // 100×50 about (50, 25), turned a quarter: x 25..75, y -25..75.
    expect(hitItem(im, 50, 70, 0)).toBe(true);
    expect(hitItem(im, 50, -20, 0)).toBe(true);
    expect(hitItem(im, 90, 25, 0)).toBe(false);
    expect(hitItem(im, 77, 25, 0)).toBe(false);
    expect(hitItem(im, 77, 25, 3)).toBe(true);
  });

  it("tape is hit under its body only", () => {
    const tape = one({ kind: "tape", mode: "straight", points: [[0, 0], [200, 0]], width: 36, pattern: "stripes" });
    expect(hitItem(tape, 100, 0, 0)).toBe(true);
    expect(hitItem(tape, 100, 30, 0)).toBe(false);
    expect(hitItem(tape, 100, 17, 0)).toBe(true);
    expect(hitItem(tape, 100, 20, 3)).toBe(true);
  });

  it("text and boxes for unknown kinds are hit anywhere in their box", () => {
    const box = one({ kind: "sticker", rect: [0, 0, 50, 50] });
    expect(hitItem(box, 25, 25, 0)).toBe(true);
    expect(hitItem(box, 60, 25, 0)).toBe(false);
    expect(hitItem(box, 52, 25, 3)).toBe(true);
  });
});

describe("pickAt", () => {
  const list = items([rectangle(0, 0, 100, 100, { fill_rgba: [0, 0, 0, 255] }), line(0, 100, 50), line(0, 100, 50)]);

  it("picks the topmost item hit", () => {
    expect(pickAt(list, 50, 50, 0)).toBe(list[2]);
    expect(pickAt(list, 50, 10, 0)).toBe(list[0]);
    expect(pickAt(list, 500, 500, 10)).toBeNull();
  });

  it("skips what is not visible, and searches only the candidates given", () => {
    expect(pickAt(list, 50, 50, 0, { visible: (it) => it.index !== 2 })).toBe(list[1]);
    expect(pickAt(list, 50, 50, 0, { candidates: [0, 1] })).toBe(list[1]);
    expect(pickAt(list, 50, 50, 0, { candidates: [0] })).toBe(list[0]);
    expect(pickAt(list, 50, 50, 0, { candidates: [] })).toBeNull();
    expect(pickAt(list, 50, 50, 0, { candidates: [7] })).toBeNull();
  });
});

describe("ringMembers and ringInside", () => {
  it("ink inside the ring, or crossing it, is in; ink clear of it is out", () => {
    const [inside, crossing, outside] = items([line(10, 40, 20), line(-50, 50, 30), line(200, 300, 30)]);
    const ring = square(0, 0, 100, 100);
    expect(ringMembers([inside, crossing, outside], ring)).toEqual([inside, crossing]);
    expect(ringInside([inside, crossing, outside], ring)).toEqual([inside]);
  });

  it("a ring round writing inside an unfilled box leaves the box out until it meets the outline", () => {
    const box = one(rectangle(0, 0, 400, 400, { label: { text: "Title" } }));
    expect(ringMembers([box], square(20, 20, 380, 380))).toEqual([]);
    expect(ringMembers([box], square(-20, -20, 50, 50))).toEqual([box]);
    // The label is never what a ring meets.
    expect(ringMembers([box], square(150, 150, 250, 250))).toEqual([]);
  });

  it("a cut stroke is met only where it shows", () => {
    const s = one(line(0, 100, 0, 4, { cuts: [[50, 0, 1, 0]] }));
    expect(ringMembers([s], square(70, -10, 90, 10))).toEqual([]);
    expect(ringMembers([s], square(10, -10, 30, 10))).toEqual([s]);
  });

  it("tape counts by its outline; pictures by their frame", () => {
    const png = new Uint8Array([137, 80, 78, 71]);
    const [tape, im] = items(
      [
        { kind: "tape", mode: "straight", points: [[0, 0], [200, 0]], width: 36 },
        { kind: "image", asset: "assets/image-1.png", rect: [300, 0, 100, 100] },
      ],
      { "assets/image-1.png": png },
    );
    expect(ringMembers([tape, im], square(50, -10, 150, 10))).toEqual([]);
    expect(ringMembers([tape, im], square(50, -30, 150, 10))).toEqual([tape]);
    expect(ringMembers([tape, im], square(290, -10, 410, 110))).toEqual([im]);
  });

  it("takes the ring as tuples or points alike, and needs three corners", () => {
    const s = one(line(10, 40, 20));
    const asPoints: Point[] = square(0, 0, 100, 100).map(([x, y]) => ({ x, y }));
    expect(ringMembers([s], asPoints)).toEqual([s]);
    expect(ringInside([s], asPoints)).toEqual([s]);
    expect(ringMembers([s], asPoints.slice(0, 2))).toEqual([]);
    expect(ringInside([s], asPoints.slice(0, 2))).toEqual([]);
  });
});
