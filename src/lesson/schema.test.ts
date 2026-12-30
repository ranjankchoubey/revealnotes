import { describe, expect, it } from "vitest";
import { DEFAULT_PRESENT } from "./model";
import { addInk, addStep, updateSettings, updateStep } from "./ops";
import { LESSON_FORMAT, LessonFileError, lessonFromJson, lessonToJson } from "./schema";
import { lessonOf, plain, run } from "./testing";

const sample = () => {
  let l = lessonOf();
  l = run(l, addStep(l, { id: "step_1", title: "Part 1", keys: ["stroke_a"] }).edit);
  l = run(l, updateStep(l, "step_1", { notes: "Say hello", style: "write", view: { minX: 0, minY: 0, maxX: 9, maxY: 9 } }));
  l = run(l, addInk(l, [{ id: "ink_1", page: 2, raw: { kind: "stroke", samples: [[1, 2, 0.5]] } }], "step_1"));
  l = run(l, updateSettings(l, { watermark: "Ms Rivera · Algebra 1" }));
  return l;
};

const json = () => JSON.parse(JSON.stringify(lessonToJson(sample()))) as Record<string, unknown>;

describe("lesson.json", () => {
  it("round-trips a lesson exactly", () => {
    const l = sample();
    const { lesson, warnings } = lessonFromJson(JSON.parse(JSON.stringify(lessonToJson(l))));
    expect(warnings).toEqual([]);
    expect(plain(lesson)).toEqual(plain(l));
    expect(lesson.placements).toBeInstanceOf(Map);
  });

  it("reads lessons saved before the corner text existed, and trims an overlong one", () => {
    const j = json();
    delete (j.settings as Record<string, unknown>).watermark;
    expect(lessonFromJson(j).lesson.settings.watermark).toBe("");
    (j.settings as Record<string, unknown>).watermark = `  ${"x".repeat(500)}  `;
    expect(lessonFromJson(j).lesson.settings.watermark).toBe("x".repeat(120));
  });

  it("shows ink not in a step unless the lesson keeps it back", () => {
    const j = json();
    delete (j.settings as Record<string, unknown>).unplaced;
    expect(lessonFromJson(j).lesson.settings.unplaced).toBe("show");
    (j.settings as Record<string, unknown>).unplaced = "hide";
    expect(lessonFromJson(j).lesson.settings.unplaced).toBe("hide");
    (j.settings as Record<string, unknown>).unplaced = "maybe";
    expect(lessonFromJson(j).lesson.settings.unplaced).toBe("show");
  });

  it("keeps presenting options, mending odd ones", () => {
    const j = json();
    (j.settings as Record<string, unknown>).present = { fit: "page", follow: false, laserColor: "#2EE66B", laserSeconds: 0, penColor: "red", extra: 1 };
    expect(lessonFromJson(j).lesson.settings.present).toEqual({ ...DEFAULT_PRESENT, fit: "page", follow: false, laserColor: "#2ee66b", laserSeconds: 0.5 });
    delete (j.settings as Record<string, unknown>).present;
    expect(lessonFromJson(j).lesson.settings.present).toEqual(DEFAULT_PRESENT);
  });

  it("rejects what is not a lesson, and lessons from a newer app", () => {
    expect(() => lessonFromJson(null)).toThrow(LessonFileError);
    expect(() => lessonFromJson({ version: 1, objects: {} })).toThrow(/not a RevealNotes lesson/);
    expect(() => lessonFromJson({ ...json(), schema: 3 })).toThrow(/newer RevealNotes/);
    expect(() => lessonFromJson({ ...json(), source: 5 })).toThrow(/damaged/);
    expect(LESSON_FORMAT).toBe("revealnotes-lesson");
  });

  it("falls back to defaults for odd details and reports what it dropped", () => {
    const j = json();
    j.settings = { paper: "purple", style: "fade", speed: 99 };
    j.title = 42;
    j.steps = [...(j.steps as unknown[]), { id: "bad id" }, (j.steps as unknown[])[0]];
    j.placements = { ...(j.placements as object), stroke_x: "step_missing", stroke_y: 7 };
    j.overlay = [...(j.overlay as unknown[]), { id: "ink_2", raw: { kind: "shape" } }];
    const { lesson, warnings } = lessonFromJson(j);
    expect(lesson.settings).toEqual({ paper: "auto", background: "dots", style: "fade", speed: 4, watermark: "", unplaced: "show", present: DEFAULT_PRESENT });
    expect(lesson.title).toBe("Untitled lesson");
    expect(lesson.steps.map((s) => s.id)).toEqual(["step_1"]);
    expect(lesson.placements.has("stroke_x")).toBe(false);
    expect(lesson.overlay.map((o) => o.id)).toEqual(["ink_1"]);
    expect(warnings).toEqual([
      "2 damaged steps were skipped.",
      "1 damaged pen stroke was skipped.",
      "2 items referred to missing steps; they are now new ink to place.",
    ]);
  });
});
