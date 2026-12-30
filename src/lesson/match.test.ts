import { describe, expect, it } from "vitest";
import type { Bounds } from "../core/geometry";
import { addInk, addStep } from "./ops";
import { matchItems, rebaseLesson, type MatchItem } from "./match";
import { lessonOf, run, SOURCE } from "./testing";

const box = (x: number, y: number, w: number, h: number): Bounds => ({ minX: x, minY: y, maxX: x + w, maxY: y + h });
const item = (key: string, b: Bounds | null): MatchItem => ({ key, bounds: b });

describe("matchItems", () => {
  it("finds unchanged items by key", () => {
    const m = matchItems([item("stroke_a", box(0, 0, 10, 10))], [item("stroke_a", box(0, 0, 10, 10))]);
    expect(m).toEqual({ same: ["stroke_a"], moved: new Map(), removed: [], added: [] });
  });

  it("finds a moved item (same size elsewhere) and a touched-up one (mostly the same box)", () => {
    const m = matchItems(
      [item("stroke_old1", box(0, 0, 100, 40)), item("stroke_old2", box(500, 500, 100, 100))],
      [item("stroke_new1", box(300, 0, 100, 40)), item("stroke_new2", box(500, 500, 105, 100))],
    );
    expect(Object.fromEntries(m.moved)).toEqual({ stroke_old1: "stroke_new1", stroke_old2: "stroke_new2" });
    expect(m.removed).toEqual([]);
    expect(m.added).toEqual([]);
  });

  it("never pairs different kinds, unrelated sizes, or items without a box", () => {
    const m = matchItems(
      [item("shape_old", box(0, 0, 100, 40)), item("stroke_far", box(0, 0, 10, 10)), item("stroke_nobox", null)],
      [item("stroke_new", box(0, 0, 100, 40)), item("stroke_big", box(0, 0, 300, 300))],
    );
    expect(m.moved.size).toBe(0);
    expect(m.removed).toEqual(["shape_old", "stroke_far", "stroke_nobox"]);
    expect(m.added).toEqual(["stroke_new", "stroke_big"]);
  });

  it("prefers a shift shared by a group over a nearer lookalike", () => {
    // Three strokes moved 400 px right together. A same-size decoy sits closer to the first new position.
    const before = [
      item("stroke_o1", box(0, 0, 50, 20)),
      item("stroke_o2", box(0, 100, 60, 20)),
      item("stroke_o3", box(0, 200, 70, 20)),
      item("stroke_decoy", box(380, 300, 50, 20)),
    ];
    const after = [
      item("stroke_n1", box(400, 0, 50, 20)),
      item("stroke_n2", box(400, 100, 60, 20)),
      item("stroke_n3", box(400, 200, 70, 20)),
    ];
    const m = matchItems(before, after);
    expect(m.moved.get("stroke_o1")).toBe("stroke_n1");
    expect(m.moved.get("stroke_o2")).toBe("stroke_n2");
    expect(m.moved.get("stroke_o3")).toBe("stroke_n3");
    expect(m.removed).toEqual(["stroke_decoy"]);
  });

  it("re-pairs a whole document whose keys all changed, quickly", () => {
    const n = 20_000;
    const before: MatchItem[] = [];
    const after: MatchItem[] = [];
    for (let i = 0; i < n; i++) {
      const b = box((i % 200) * 30, Math.floor(i / 200) * 30, 20 + (i % 7), 12 + (i % 5));
      before.push(item(`stroke_o${i}`, b));
      after.push(item(`stroke_n${i}`, b));
    }
    const t0 = performance.now();
    const m = matchItems(before, after);
    const ms = performance.now() - t0;
    expect(m.moved.size).toBe(n);
    for (let i = 0; i < n; i += 997) expect(m.moved.get(`stroke_o${i}`)).toBe(`stroke_n${i}`);
    expect(ms).toBeLessThan(3000);
  });
});

describe("rebaseLesson", () => {
  it("carries placements to moved items, drops erased ones, leaves new ink unplaced, keeps pen ink", () => {
    let l = lessonOf(["stroke_a", "stroke_b", "stroke_gone"]);
    l = run(l, addStep(l, { id: "step_1", keys: ["stroke_a", "stroke_b"] }).edit);
    l = run(l, addInk(l, [{ id: "ink_1", page: null, raw: { kind: "stroke" } }], "step_1"));
    const match = {
      same: ["stroke_a"],
      moved: new Map([["stroke_b", "stroke_b2"]]),
      removed: ["stroke_gone"],
      added: ["stroke_new"],
    };
    const next = { ...SOURCE, signature: "sig-2", itemCount: 3 };
    const { lesson, report } = rebaseLesson(l, match, next);
    expect(Object.fromEntries(lesson.placements)).toEqual({ stroke_a: "step_1", stroke_b2: "step_1", ink_1: "step_1" });
    expect(lesson.source.signature).toBe("sig-2");
    expect(report).toEqual({ kept: 1, moved: 1, removed: 1, added: ["stroke_new"], doubtful: false });
  });

  it("doubts a document where fewer than half of the lesson's items are found", () => {
    const l = lessonOf(["stroke_a", "stroke_b", "stroke_c"]);
    const { report } = rebaseLesson(
      l,
      { same: ["stroke_a"], moved: new Map(), removed: ["stroke_b", "stroke_c"], added: ["x_1", "x_2", "x_3"] },
      { ...SOURCE, itemCount: 4 },
    );
    expect(report.doubtful).toBe(true);
  });
});
