import { describe, expect, it } from "vitest";
import type { Bounds } from "../core/geometry";
import { SHEETS, orient, sliceArea, stepArea } from "./pages";

const box = (x: number, y: number, w: number, h: number): Bounds => ({ minX: x, minY: y, maxX: x + w, maxY: y + h });
const A4 = SHEETS.a4.height / SHEETS.a4.width;

describe("orient", () => {
  it("turns the sheet to match the area", () => {
    expect(orient(SHEETS.a4, box(0, 0, 100, 50))).toEqual({ width: 841.89, height: 595.28 });
    expect(orient(SHEETS.a4, box(0, 0, 50, 100))).toEqual({ width: 595.28, height: 841.89 });
  });
});

describe("sliceArea", () => {
  it("keeps an area that nearly fits on one page", () => {
    const area = box(0, 0, 1000, 1000 * A4 * 1.1);
    expect(sliceArea(area, [], A4)).toEqual([area]);
  });

  it("cuts a long canvas into full-width pages that cover it exactly", () => {
    const area = box(0, 0, 1000, 5000);
    const pages = sliceArea(area, [], A4);
    expect(pages.length).toBe(4);
    expect(pages[0].minY).toBe(0);
    expect(pages.at(-1)!.maxY).toBe(5000);
    for (let i = 1; i < pages.length; i++) expect(pages[i].minY).toBe(pages[i - 1].maxY);
    for (const p of pages) {
      expect(p.minX).toBe(0);
      expect(p.maxX).toBe(1000);
      expect(p.maxY - p.minY).toBeLessThanOrEqual(1000 * A4 + 1e-9);
    }
  });

  it("cuts between lines of writing, not through them", () => {
    // Lines 80 px tall every 100 px: gaps at 80..100, 180..200, …
    const lines = Array.from({ length: 40 }, (_, i) => box(0, i * 100, 1000, 80));
    const pages = sliceArea(box(0, 0, 1000, 4000), lines, A4);
    expect(pages.length).toBeGreaterThan(1);
    for (const p of pages.slice(0, -1)) {
      const cut = p.maxY;
      expect(lines.some((l) => l.minY < cut && l.maxY > cut), `cut at ${cut}`).toBe(false);
    }
  });

  it("cuts a wide whiteboard into columns", () => {
    const pages = sliceArea(box(0, 0, 6000, 1000), [], A4);
    expect(pages.length).toBeGreaterThan(1);
    for (const p of pages) expect([p.minY, p.maxY]).toEqual([0, 1000]);
  });
});

describe("stepArea", () => {
  const content = box(0, 0, 2000, 3000);

  it("uses the step's own framing when it has one", () => {
    expect(stepArea(box(10, 10, 5, 5), box(0, 0, 400, 300), content)).toEqual(box(0, 0, 400, 300));
  });

  it("frames the ink with a margin, never tighter than a part of the page", () => {
    const a = stepArea(box(1000, 1000, 20, 10), null, content);
    expect(a.maxX - a.minX).toBeCloseTo(700);
    expect(a.maxY - a.minY).toBeCloseTo(600);
    expect((a.minX + a.maxX) / 2).toBeCloseTo(1010);
    const big = stepArea(box(0, 0, 1500, 800), null, content);
    expect(big.minX).toBeLessThan(0);
    expect(big.maxX).toBeGreaterThan(1500);
  });
});
