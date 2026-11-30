import { describe, expect, test } from "bun:test";
import type { Bounds, CanvasDoc, CanvasItem, Rgba } from "../src/format/xcanvas";
import {
  analyzeDocumentColors,
  autoSequenceByColor,
  autoSequenceByPageAndAccents,
  autoSequenceByPages,
  autoSequenceByPageSections,
  autoSequenceBySections,
  clusterCanvasItems,
  detectDocumentPages,
  insertStepWithItems,
  isAccentItem,
  isDividerStroke,
  detectStructuralLines,
  partitionLinesIntoSteps,
  sortClusters,
} from "../src/lesson/clustering";

function mockItem(index: number, bounds: Bounds, color: Rgba = [0, 0, 0, 255], tool = "pen"): CanvasItem {
  return {
    index,
    bounds,
    raw: { kind: "stroke" },
    kind: "stroke",
    tool,
    color,
    alpha: 1,
    blend: "source-over",
    dashed: null,
    ribbon: { centers: [], left: [], right: [], halfWidths: [] },
    neon: null,
    cuts: [],
  } as unknown as CanvasItem;
}

describe("Stroke Clustering & Granular Auto-Sequencing", () => {
  test("a single hand-drawn rectangle with 4 strokes merges into 1 cluster", () => {
    // 4 strokes forming a 100x100 rectangle:
    // Top side: x: 100..200, y: 98..102
    // Right side: x: 198..202, y: 100..200
    // Bottom side: x: 100..200, y: 198..202
    // Left side: x: 98..102, y: 100..200
    const top = mockItem(0, { minX: 100, minY: 98, maxX: 200, maxY: 102 });
    const right = mockItem(1, { minX: 198, minY: 100, maxX: 202, maxY: 200 });
    const bottom = mockItem(2, { minX: 100, minY: 198, maxX: 200, maxY: 202 });
    const left = mockItem(3, { minX: 98, minY: 100, maxX: 102, maxY: 200 });

    const clusters = clusterCanvasItems([top, right, bottom, left]);
    expect(clusters.length).toBe(1);
    expect(clusters[0].items.length).toBe(4);
    expect(clusters[0].bounds.minX).toBe(98);
    expect(clusters[0].bounds.maxX).toBe(202);
    expect(clusters[0].bounds.minY).toBe(98);
    expect(clusters[0].bounds.maxY).toBe(202);
  });

  test("multi-stroke digits like '4' or '=' merge into 1 cluster", () => {
    // Digit '4': L-shape + vertical stroke
    const stroke1 = mockItem(0, { minX: 50, minY: 100, maxX: 65, maxY: 120 });
    const stroke2 = mockItem(1, { minX: 60, minY: 95, maxX: 62, maxY: 125 });

    const digit4 = clusterCanvasItems([stroke1, stroke2]);
    expect(digit4.length).toBe(1);
    expect(digit4[0].items.length).toBe(2);

    // '=' sign: two parallel bars with vertical gap
    const bar1 = mockItem(2, { minX: 80, minY: 105, maxX: 100, maxY: 108 });
    const bar2 = mockItem(3, { minX: 80, minY: 116, maxX: 100, maxY: 119 });

    const eqSign = clusterCanvasItems([bar1, bar2]);
    expect(eqSign.length).toBe(1);
    expect(eqSign[0].items.length).toBe(2);
  });

  test("a number written inside an array cell merges with the cell box", () => {
    // 4 strokes forming a box
    const top = mockItem(0, { minX: 100, minY: 100, maxX: 200, maxY: 104 });
    const right = mockItem(1, { minX: 196, minY: 100, maxX: 200, maxY: 200 });
    const bottom = mockItem(2, { minX: 100, minY: 196, maxX: 200, maxY: 200 });
    const left = mockItem(3, { minX: 100, minY: 100, maxX: 104, maxY: 200 });

    // Number '0' inside the box at (140..160, 140..160)
    const number0 = mockItem(4, { minX: 140, minY: 140, maxX: 160, maxY: 160 });

    const clusters = clusterCanvasItems([top, right, bottom, left, number0]);
    expect(clusters.length).toBe(1);
    expect(clusters[0].items.length).toBe(5);
  });

  test("an array of 3 cells (12 strokes total) produces 3 distinct clusters sequenced left-to-right", () => {
    // Cell 0: at x: 100..180
    const c0_top = mockItem(0, { minX: 100, minY: 100, maxX: 180, maxY: 102 });
    const c0_right = mockItem(1, { minX: 178, minY: 100, maxX: 180, maxY: 180 });
    const c0_bottom = mockItem(2, { minX: 100, minY: 178, maxX: 180, maxY: 180 });
    const c0_left = mockItem(3, { minX: 100, minY: 100, maxX: 102, maxY: 180 });

    // Cell 1: at x: 200..280 (gap of 20px)
    const c1_top = mockItem(4, { minX: 200, minY: 100, maxX: 280, maxY: 102 });
    const c1_right = mockItem(5, { minX: 278, minY: 100, maxX: 280, maxY: 180 });
    const c1_bottom = mockItem(6, { minX: 200, minY: 178, maxX: 280, maxY: 180 });
    const c1_left = mockItem(7, { minX: 200, minY: 100, maxX: 202, maxY: 180 });

    // Cell 2: at x: 300..380 (gap of 20px)
    const c2_top = mockItem(8, { minX: 300, minY: 100, maxX: 380, maxY: 102 });
    const c2_right = mockItem(9, { minX: 378, minY: 100, maxX: 380, maxY: 180 });
    const c2_bottom = mockItem(10, { minX: 300, minY: 178, maxX: 380, maxY: 180 });
    const c2_left = mockItem(11, { minX: 300, minY: 100, maxX: 302, maxY: 180 });

    const all12Strokes = [
      c0_top, c0_right, c0_bottom, c0_left,
      c1_top, c1_right, c1_bottom, c1_left,
      c2_top, c2_right, c2_bottom, c2_left,
    ];

    const clusters = clusterCanvasItems(all12Strokes);
    expect(clusters.length).toBe(3);

    const sortedLR = sortClusters(clusters, "lr");
    expect(sortedLR[0].bounds.minX).toBe(100);
    expect(sortedLR[1].bounds.minX).toBe(200);
    expect(sortedLR[2].bounds.minX).toBe(300);
  });

  test("chronological sorting respects draw order even when items are drawn out of spatial order", () => {
    // User drew Cell 2 first (index 0..3 at x: 300)
    const c2 = mockItem(0, { minX: 300, minY: 100, maxX: 380, maxY: 180 });
    // User drew Cell 0 second (index 4..7 at x: 100)
    const c0 = mockItem(4, { minX: 100, minY: 100, maxX: 180, maxY: 180 });
    // User drew Cell 1 third (index 8..11 at x: 200)
    const c1 = mockItem(8, { minX: 200, minY: 100, maxX: 280, maxY: 180 });

    const clusters = clusterCanvasItems([c2, c0, c1]);

    const chrono = sortClusters(clusters, "chrono");
    expect(chrono[0].bounds.minX).toBe(300); // drawn first
    expect(chrono[1].bounds.minX).toBe(100); // drawn second
    expect(chrono[2].bounds.minX).toBe(200); // drawn third

    const lr = sortClusters(clusters, "lr");
    expect(lr[0].bounds.minX).toBe(100); // leftmost
    expect(lr[1].bounds.minX).toBe(200); // middle
    expect(lr[2].bounds.minX).toBe(300); // rightmost
  });

  test("autoSequenceByColor separates black base ink from red accent steps", () => {
    const black: Rgba = [20, 20, 25, 255];
    const red: Rgba = [229, 53, 59, 255];

    // Static base array outline: 4 black strokes
    const base1 = mockItem(0, { minX: 100, minY: 100, maxX: 400, maxY: 102 }, black);
    const base2 = mockItem(1, { minX: 100, minY: 100, maxX: 102, maxY: 200 }, black);
    const base3 = mockItem(2, { minX: 100, minY: 198, maxX: 400, maxY: 200 }, black);
    const base4 = mockItem(3, { minX: 398, minY: 100, maxX: 400, maxY: 200 }, black);

    // Accent indices: 0, 1, 2 in red
    const idx0 = mockItem(4, { minX: 140, minY: 130, maxX: 160, maxY: 170 }, red);
    const idx1 = mockItem(5, { minX: 240, minY: 130, maxX: 250, maxY: 170 }, red);
    const idx2 = mockItem(6, { minX: 340, minY: 130, maxX: 360, maxY: 170 }, red);

    const doc = {
      format: "xcanvas",
      fileName: "array.xcanvas",
      manifestSha256: "test",
      dpi: 150,
      background: { pattern: "grid", patternColor: [0, 0, 0, 0], spacing: 64, paperColor: null },
      bounds: { minX: 100, minY: 100, maxX: 400, maxY: 200 },
      items: [base1, base2, base3, base4, idx0, idx1, idx2],
      warnings: [],
    } as unknown as CanvasDoc;

    const ids = ["b1", "b2", "b3", "b4", "i0", "i1", "i2"];
    const res = autoSequenceByColor(doc, ids, "lr");

    expect(res).not.toBeNull();
    expect(res!.stepCount).toBe(3);
    expect(res!.baseCount).toBe(4);
    expect(res!.accentCount).toBe(3);

    // Base items must be step 0
    expect(res!.stages.get("b1")).toBe(0);
    expect(res!.stages.get("b2")).toBe(0);
    expect(res!.stages.get("b3")).toBe(0);
    expect(res!.stages.get("b4")).toBe(0);

    // Red indices must be step 1, 2, 3 in left-to-right order
    expect(res!.stages.get("i0")).toBe(1);
    expect(res!.stages.get("i1")).toBe(2);
    expect(res!.stages.get("i2")).toBe(3);
  });

  test("analyzeDocumentColors recognizes monochromatic notes and does not misclassify as accents", () => {
    const cyan: Rgba = [0, 196, 255, 255];
    const item1 = mockItem(0, { minX: 100, minY: 100, maxX: 200, maxY: 150 }, cyan);
    const item2 = mockItem(1, { minX: 100, minY: 200, maxX: 200, maxY: 250 }, cyan);
    const item3 = mockItem(2, { minX: 100, minY: 300, maxX: 200, maxY: 350 }, cyan);

    const doc = {
      format: "xcanvas",
      fileName: "cyan.xcanvas",
      manifestSha256: "test",
      dpi: 150,
      background: { pattern: "grid", patternColor: [0, 0, 0, 0], spacing: 64, paperColor: null },
      bounds: { minX: 100, minY: 100, maxX: 200, maxY: 350 },
      items: [item1, item2, item3],
      warnings: [],
    } as unknown as CanvasDoc;

    const analysis = analyzeDocumentColors(doc);
    expect(analysis.totalStrokes).toBe(3);
    expect(analysis.hasAccents).toBe(false);

    // autoSequenceByColor returns null for monochromatic notes so 1000 steps are never created
    const res = autoSequenceByColor(doc, ["1", "2", "3"]);
    expect(res).toBeNull();
  });

  test("autoSequenceBySections divides a note into exact requested number of steps", () => {
    const cyan: Rgba = [0, 196, 255, 255];
    const items = [
      mockItem(0, { minX: 100, minY: 100, maxX: 200, maxY: 120 }, cyan),
      mockItem(1, { minX: 100, minY: 200, maxX: 200, maxY: 220 }, cyan),
      mockItem(2, { minX: 100, minY: 300, maxX: 200, maxY: 320 }, cyan),
      mockItem(3, { minX: 100, minY: 400, maxX: 200, maxY: 420 }, cyan),
      mockItem(4, { minX: 100, minY: 500, maxX: 200, maxY: 520 }, cyan),
      mockItem(5, { minX: 100, minY: 600, maxX: 200, maxY: 620 }, cyan),
    ];

    const doc = {
      format: "xcanvas",
      fileName: "notes.xcanvas",
      manifestSha256: "test",
      dpi: 150,
      background: { pattern: "grid", patternColor: [0, 0, 0, 0], spacing: 64, paperColor: null },
      bounds: { minX: 100, minY: 100, maxX: 200, maxY: 620 },
      items,
      warnings: [],
    } as unknown as CanvasDoc;

    const ids = ["s1", "s2", "s3", "s4", "s5", "s6"];
    const res = autoSequenceBySections(doc, ids, 3);
    expect(res.stepCount).toBe(3);

    // Top items get step 1, middle step 2, bottom step 3
    expect(res.stages.get("s1")).toBe(1);
    expect(res.stages.get("s2")).toBe(1);
    expect(res.stages.get("s3")).toBe(2);
    expect(res.stages.get("s4")).toBe(2);
    expect(res.stages.get("s5")).toBe(3);
    expect(res.stages.get("s6")).toBe(3);
  });

  test("autoSequenceByPages assigns each page of an .xnote to sequential steps", () => {
    const p1_item1 = { ...mockItem(0, { minX: 100, minY: 100, maxX: 300, maxY: 200 }), page: 0 };
    const p1_item2 = { ...mockItem(1, { minX: 100, minY: 300, maxX: 300, maxY: 400 }), page: 0 };
    const p2_item1 = { ...mockItem(2, { minX: 100, minY: 1100, maxX: 300, maxY: 1200 }), page: 1 };
    const p3_item1 = { ...mockItem(3, { minX: 100, minY: 2100, maxX: 300, maxY: 2200 }), page: 2 };

    const doc = {
      format: "xnote",
      fileName: "notebook.xnote",
      manifestSha256: "test",
      dpi: 150,
      background: { pattern: "grid", patternColor: [0, 0, 0, 0], spacing: 64, paperColor: null },
      bounds: { minX: 100, minY: 100, maxX: 300, maxY: 2200 },
      pages: [
        { bounds: { minX: 0, minY: 0, maxX: 800, maxY: 1000 } },
        { bounds: { minX: 0, minY: 1050, maxX: 800, maxY: 2050 } },
        { bounds: { minX: 0, minY: 2100, maxX: 800, maxY: 3100 } },
      ],
      items: [p1_item1, p1_item2, p2_item1, p3_item1],
      warnings: [],
    } as unknown as CanvasDoc;

    const ids = ["p1_1", "p1_2", "p2_1", "p3_1"];
    const res = autoSequenceByPages(doc, ids);

    expect(res.pageCount).toBe(3);
    expect(res.stepCount).toBe(3);
    expect(res.names.get(1)).toBe("Page 1");
    expect(res.names.get(2)).toBe("Page 2");
    expect(res.names.get(3)).toBe("Page 3");

    expect(res.stages.get("p1_1")).toBe(1);
    expect(res.stages.get("p1_2")).toBe(1);
    expect(res.stages.get("p2_1")).toBe(2);
    expect(res.stages.get("p3_1")).toBe(3);

    // With keepFirstPageAlways: Page 1 is Always (0), Pages 2 & 3 are Steps 1 & 2
    const resAlways = autoSequenceByPages(doc, ids, { keepFirstPageAlways: true });
    expect(resAlways.stepCount).toBe(2);
    expect(resAlways.stages.get("p1_1")).toBe(0);
    expect(resAlways.stages.get("p1_2")).toBe(0);
    expect(resAlways.stages.get("p2_1")).toBe(1);
    expect(resAlways.stages.get("p3_1")).toBe(2);
    expect(resAlways.names.get(1)).toBe("Page 2");
    expect(resAlways.names.get(2)).toBe("Page 3");
  });

  test("detectDocumentPages detects logical pages separated by vertical whitespace gaps in .xcanvas", () => {
    const topItem = mockItem(0, { minX: 100, minY: 100, maxX: 300, maxY: 300 });
    // 200px vertical gap between topItem (maxY: 300) and bottomItem (minY: 500)
    const bottomItem = mockItem(1, { minX: 100, minY: 500, maxX: 300, maxY: 700 });

    const doc = {
      format: "xcanvas",
      fileName: "canvas.xcanvas",
      manifestSha256: "test",
      dpi: 150,
      background: { pattern: "grid", patternColor: [0, 0, 0, 0], spacing: 64, paperColor: null },
      bounds: { minX: 100, minY: 100, maxX: 300, maxY: 700 },
      pages: null,
      items: [topItem, bottomItem],
      warnings: [],
    } as unknown as CanvasDoc;

    const pages = detectDocumentPages(doc);
    expect(pages.length).toBe(2);
    expect(pages[0].label).toBe("Page 1");
    expect(pages[1].label).toBe("Page 2");
  });

  test("autoSequenceByPageAndAccents (Hybrid Option A) sequences base first then accents per page", () => {
    const black: Rgba = [20, 20, 25, 255];
    const red: Rgba = [229, 53, 59, 255];

    // Page 1: 2 black base strokes, 1 red accent stroke
    const p1_base1 = { ...mockItem(0, { minX: 100, minY: 100, maxX: 300, maxY: 150 }, black), page: 0 };
    const p1_base2 = { ...mockItem(1, { minX: 100, minY: 200, maxX: 300, maxY: 250 }, black), page: 0 };
    const p1_accent = { ...mockItem(2, { minX: 120, minY: 260, maxX: 200, maxY: 280 }, red), page: 0 };

    // Page 2: 2 black base strokes, 1 red accent stroke
    const p2_base1 = { ...mockItem(3, { minX: 100, minY: 1100, maxX: 300, maxY: 1150 }, black), page: 1 };
    const p2_base2 = { ...mockItem(4, { minX: 100, minY: 1200, maxX: 300, maxY: 1250 }, black), page: 1 };
    const p2_accent = { ...mockItem(5, { minX: 120, minY: 1260, maxX: 200, maxY: 1280 }, red), page: 1 };

    // Page 3: 2 black base strokes, no accents
    const p3_base1 = { ...mockItem(6, { minX: 100, minY: 2100, maxX: 300, maxY: 2150 }, black), page: 2 };
    const p3_base2 = { ...mockItem(7, { minX: 100, minY: 2200, maxX: 300, maxY: 2250 }, black), page: 2 };

    const doc = {
      format: "xnote",
      fileName: "lecture.xnote",
      manifestSha256: "test",
      dpi: 150,
      background: { pattern: "grid", patternColor: [0, 0, 0, 0], spacing: 64, paperColor: null },
      bounds: { minX: 100, minY: 100, maxX: 300, maxY: 2250 },
      pages: [
        { bounds: { minX: 0, minY: 0, maxX: 800, maxY: 1000 } },
        { bounds: { minX: 0, minY: 1050, maxX: 800, maxY: 2050 } },
        { bounds: { minX: 0, minY: 2100, maxX: 800, maxY: 3100 } },
      ],
      items: [p1_base1, p1_base2, p1_accent, p2_base1, p2_base2, p2_accent, p3_base1, p3_base2],
      warnings: [],
    } as unknown as CanvasDoc;

    const ids = ["p1_b1", "p1_b2", "p1_acc", "p2_b1", "p2_b2", "p2_acc", "p3_b1", "p3_b2"];

    const res = autoSequenceByPageAndAccents(doc, ids);
    // Page 1 base: Step 1 ("Page 1: Base")
    // Page 1 accent: Step 2 ("Page 1: Annotations")
    // Page 2 base: Step 3 ("Page 2: Base")
    // Page 2 accent: Step 4 ("Page 2: Annotations")
    // Page 3: Step 5 ("Page 3")
    expect(res.stepCount).toBe(5);
    expect(res.baseCount).toBe(6);
    expect(res.accentCount).toBe(2);

    expect(res.names.get(1)).toBe("Page 1: Base");
    expect(res.names.get(2)).toBe("Page 1: Annotations");
    expect(res.names.get(3)).toBe("Page 2: Base");
    expect(res.names.get(4)).toBe("Page 2: Annotations");
    expect(res.names.get(5)).toBe("Page 3");

    expect(res.stages.get("p1_b1")).toBe(1);
    expect(res.stages.get("p1_b2")).toBe(1);
    expect(res.stages.get("p1_acc")).toBe(2);

    expect(res.stages.get("p2_b1")).toBe(3);
    expect(res.stages.get("p2_b2")).toBe(3);
    expect(res.stages.get("p2_acc")).toBe(4);

    expect(res.stages.get("p3_b1")).toBe(5);
    expect(res.stages.get("p3_b2")).toBe(5);

    // Test with keepFirstPageAlways: true
    // Page 1 base is in Step 0 (Always), Page 1 accents in Step 1, etc.
    const resAlways = autoSequenceByPageAndAccents(doc, ids, { keepFirstPageAlways: true });
    expect(resAlways.stepCount).toBe(4);
    expect(resAlways.stages.get("p1_b1")).toBe(0);
    expect(resAlways.stages.get("p1_b2")).toBe(0);
    expect(resAlways.stages.get("p1_acc")).toBe(1);
    expect(resAlways.names.get(1)).toBe("Page 1: Annotations");
    expect(resAlways.stages.get("p2_b1")).toBe(2);
    expect(resAlways.stages.get("p2_acc")).toBe(3);
    expect(resAlways.stages.get("p3_b1")).toBe(4);
  });

  test("autoSequenceByPageSections (Hybrid Option B) divides pages into 2 or 3 vertical chunks", () => {
    const black: Rgba = [20, 20, 25, 255];

    // Page 1: 4 vertical strokes spread top-to-bottom
    const p1_top1 = { ...mockItem(0, { minX: 100, minY: 100, maxX: 300, maxY: 150 }, black), page: 0 };
    const p1_top2 = { ...mockItem(1, { minX: 100, minY: 200, maxX: 300, maxY: 250 }, black), page: 0 };
    const p1_bot1 = { ...mockItem(2, { minX: 100, minY: 600, maxX: 300, maxY: 650 }, black), page: 0 };
    const p1_bot2 = { ...mockItem(3, { minX: 100, minY: 700, maxX: 300, maxY: 750 }, black), page: 0 };

    // Page 2: 4 vertical strokes spread top-to-bottom
    const p2_top1 = { ...mockItem(4, { minX: 100, minY: 1100, maxX: 300, maxY: 1150 }, black), page: 1 };
    const p2_top2 = { ...mockItem(5, { minX: 100, minY: 1200, maxX: 300, maxY: 1250 }, black), page: 1 };
    const p2_bot1 = { ...mockItem(6, { minX: 100, minY: 1600, maxX: 300, maxY: 1650 }, black), page: 1 };
    const p2_bot2 = { ...mockItem(7, { minX: 100, minY: 1700, maxX: 300, maxY: 1750 }, black), page: 1 };

    const doc = {
      format: "xnote",
      fileName: "sections.xnote",
      manifestSha256: "test",
      dpi: 150,
      background: { pattern: "grid", patternColor: [0, 0, 0, 0], spacing: 64, paperColor: null },
      bounds: { minX: 100, minY: 100, maxX: 300, maxY: 1750 },
      pages: [
        { bounds: { minX: 0, minY: 0, maxX: 800, maxY: 1000 } },
        { bounds: { minX: 0, minY: 1050, maxX: 800, maxY: 2050 } },
      ],
      items: [p1_top1, p1_top2, p1_bot1, p1_bot2, p2_top1, p2_top2, p2_bot1, p2_bot2],
      warnings: [],
    } as unknown as CanvasDoc;

    const ids = ["p1_t1", "p1_t2", "p1_b1", "p1_b2", "p2_t1", "p2_t2", "p2_b1", "p2_b2"];

    // 2 sections per page:
    const res2 = autoSequenceByPageSections(doc, ids, { sectionsPerPage: 2 });
    expect(res2.pageCount).toBe(2);
    expect(res2.stepCount).toBe(4);
    expect(res2.names.get(1)).toBe("Page 1 (Top)");
    expect(res2.names.get(2)).toBe("Page 1 (Bottom)");
    expect(res2.names.get(3)).toBe("Page 2 (Top)");
    expect(res2.names.get(4)).toBe("Page 2 (Bottom)");

    expect(res2.stages.get("p1_t1")).toBe(1);
    expect(res2.stages.get("p1_t2")).toBe(1);
    expect(res2.stages.get("p1_b1")).toBe(2);
    expect(res2.stages.get("p1_b2")).toBe(2);
    expect(res2.stages.get("p2_t1")).toBe(3);
    expect(res2.stages.get("p2_t2")).toBe(3);
    expect(res2.stages.get("p2_b1")).toBe(4);
    expect(res2.stages.get("p2_b2")).toBe(4);

    // With keepFirstPageAlways: Page 1 (Top) is Always (0)
    const resAlways = autoSequenceByPageSections(doc, ids, { sectionsPerPage: 2, keepFirstPageAlways: true });
    expect(resAlways.stepCount).toBe(3);
    expect(resAlways.stages.get("p1_t1")).toBe(0);
    expect(resAlways.stages.get("p1_t2")).toBe(0);
    expect(resAlways.stages.get("p1_b1")).toBe(1);
    expect(resAlways.names.get(1)).toBe("Page 1 (Bottom)");
    expect(resAlways.stages.get("p2_t1")).toBe(2);
    expect(resAlways.names.get(2)).toBe("Page 2 (Top)");
    expect(resAlways.stages.get("p2_b1")).toBe(3);
    expect(resAlways.names.get(3)).toBe("Page 2 (Bottom)");
  });

  test("insertStepWithItems (Hybrid Option C) inserts new step and shifts subsequent steps cleanly", () => {
    // Initial 2 steps:
    // Step 1: "Page 1" with items a, b
    // Step 2: "Page 2" with item c
    const stages = new Map<string, number>([
      ["a", 1],
      ["b", 1],
      ["c", 2],
    ]);
    const names = new Map<number, string>([
      [1, "Page 1"],
      [2, "Page 2"],
    ]);

    // Split item 'b' out of Step 1 into its own new step right after Step 1
    const res = insertStepWithItems({ stages, names }, 1, ["b"]);

    // Inserted at Step 2
    expect(res.newStep).toBe(2);
    expect(res.steps.stages.get("a")).toBe(1);
    expect(res.steps.stages.get("b")).toBe(2);
    // Old Step 2 shifted to Step 3
    expect(res.steps.stages.get("c")).toBe(3);

    // Names derived intelligently:
    expect(res.steps.names.get(1)).toBe("Page 1");
    expect(res.steps.names.get(2)).toBe("Page 1 (Part 2)");
    expect(res.steps.names.get(3)).toBe("Page 2");

    // Second split right after Step 2 ("Page 1 (Part 2)")
    const res2 = insertStepWithItems(res.steps, 2, ["d"]);
    expect(res2.newStep).toBe(3);
    expect(res2.steps.names.get(3)).toBe("Page 1 (Part 3)");
    expect(res2.steps.names.get(4)).toBe("Page 2");
    expect(res2.steps.stages.get("c")).toBe(4);
    expect(res2.steps.stages.get("d")).toBe(3);
  });

  test("isDividerStroke identifies horizontal rule lines spanning width", () => {
    // Normal small stroke (e.g. minus sign or letter 'e' crossbar): 30x4px
    const smallStroke = mockItem(0, { minX: 100, minY: 100, maxX: 130, maxY: 104 });
    expect(isDividerStroke(smallStroke, 500)).toBe(false);

    // Wide divider line: 350px wide, 4px tall on a 500px canvas
    const divider = mockItem(1, { minX: 50, minY: 300, maxX: 400, maxY: 304 });
    expect(isDividerStroke(divider, 500)).toBe(true);

    // Vertical line: 4px wide, 300px tall
    const vertical = mockItem(2, { minX: 200, minY: 100, maxX: 204, maxY: 400 });
    expect(isDividerStroke(vertical, 500)).toBe(false);
  });

  test("detectStructuralLines groups items into horizontal rows and identifies dividers", () => {
    // Row 1: two words on the same line at Y=100..120
    const w1 = mockItem(0, { minX: 50, minY: 100, maxX: 150, maxY: 120 });
    const w2 = mockItem(1, { minX: 180, minY: 100, maxX: 280, maxY: 120 });

    // Divider line at Y=160
    const div = mockItem(2, { minX: 40, minY: 160, maxX: 400, maxY: 164 });

    // Row 2: two words on the next section line at Y=220..240
    const w3 = mockItem(3, { minX: 50, minY: 220, maxX: 150, maxY: 240 });
    const w4 = mockItem(4, { minX: 180, minY: 220, maxX: 280, maxY: 240 });

    const lines = detectStructuralLines([w1, w2, div, w3, w4]);
    expect(lines.length).toBe(3);
    // Line 1: w1 and w2
    expect(lines[0].items.length).toBe(2);
    expect(lines[0].hasDivider).toBe(false);

    // Line 2: the divider stroke
    expect(lines[1].items.length).toBe(1);
    expect(lines[1].hasDivider).toBe(true);

    // Line 3: w3 and w4
    expect(lines[2].items.length).toBe(2);
    expect(lines[2].hasDivider).toBe(false);
  });

  test("partitionLinesIntoSteps cuts at paragraph gaps and divider rules instead of splitting text", () => {
    // 4 lines total:
    // Heading (Line 0): Y = 100..130
    // Paragraph 1 body line (Line 1): Y = 145..175 (tight 15px gap to heading)
    // Major paragraph gap: 120px whitespace gap!
    // Paragraph 2 line 1 (Line 2): Y = 295..325
    // Paragraph 2 line 2 (Line 3): Y = 340..370 (tight 15px gap to line 2)
    const h0 = mockItem(0, { minX: 50, minY: 100, maxX: 300, maxY: 130 });
    const p1 = mockItem(1, { minX: 50, minY: 145, maxX: 400, maxY: 175 });
    const p2_1 = mockItem(2, { minX: 50, minY: 295, maxX: 400, maxY: 325 });
    const p2_2 = mockItem(3, { minX: 50, minY: 340, maxX: 400, maxY: 370 });

    const lines = detectStructuralLines([h0, p1, p2_1, p2_2]);
    expect(lines.length).toBe(4);

    // When partitioning 4 lines into 2 presentation steps:
    // Naive equal split might cut anywhere;
    // Structural layout partition MUST cut across the 120px paragraph gap!
    const steps = partitionLinesIntoSteps(lines, 2);
    expect(steps.length).toBe(2);
    // Step 1: Heading + Paragraph 1 (lines 0 & 1)
    expect(steps[0].length).toBe(2);
    // Step 2: Paragraph 2 (lines 2 & 3)
    expect(steps[1].length).toBe(2);
  });
});


