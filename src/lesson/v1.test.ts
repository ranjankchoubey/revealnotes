import { describe, expect, it } from "vitest";
import { DEFAULT_PRESENT } from "./model";
import { LessonFileError } from "./schema";
import { isV1Reveal, lessonFromV1 } from "./v1";
import { SOURCE } from "./testing";

const box = (x: number, y: number, w: number, h: number) => ({ minX: x, minY: y, maxX: x + w, maxY: y + h });

const v1 = {
  version: 1,
  app: "RevealNotes",
  document: "lecture.xcanvas",
  manifest_sha256: "abc",
  paper: "dark",
  animation: { style: "write", speed: "slow" },
  steps: { "2": { name: "Part 1" }, "5": { name: "  Proof  " } },
  objects: {
    stroke_a: { stage: 0 },
    stroke_b: { stage: 2, index: 1, box: [0, 0, 100, 40] },
    stroke_c: { stage: 5 },
    stroke_gone: { stage: 5 },
  },
};

describe("RevealNotes 1.x steps files", () => {
  it("are recognised", () => {
    expect(isV1Reveal(v1)).toBe(true);
    expect(isV1Reveal({ format: "revealnotes-lesson" })).toBe(false);
  });

  it("become a lesson: steps in order with their names kept, stage 0 always, moved items found by box", () => {
    const items = [
      { key: "stroke_a", bounds: box(0, 0, 5, 5) },
      { key: "stroke_b_moved", bounds: box(300, 0, 100, 40) },
      { key: "stroke_c", bounds: box(0, 100, 5, 5) },
      { key: "stroke_new", bounds: box(0, 200, 5, 5) },
    ];
    const { lesson, report } = lessonFromV1(v1, { ...SOURCE, itemCount: 4 }, items, {
      now: new Date("2026-02-02T00:00:00.000Z"),
    });
    expect(lesson.steps.map((s) => s.title)).toEqual(["Part 1", "Proof"]);
    const [s2, s5] = lesson.steps.map((s) => s.id);
    expect(Object.fromEntries(lesson.placements)).toEqual({ stroke_a: "always", stroke_c: s5, stroke_b_moved: s2 });
    expect(lesson.settings).toEqual({ paper: "dark", background: "dots", style: "write", speed: 0.5, watermark: "", unplaced: "show", present: DEFAULT_PRESENT });
    expect(lesson.title).toBe("lecture");
    expect(report).toEqual({ kept: 2, moved: 1, removed: 1, added: ["stroke_new"], doubtful: false });
  });

  it("refuse damaged files with a clear error", () => {
    expect(() => lessonFromV1({ version: 1, objects: { a: { stage: -1 } } }, SOURCE, [])).toThrow(LessonFileError);
  });
});
