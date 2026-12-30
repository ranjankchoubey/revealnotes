import { describe, expect, it } from "vitest";
import { ALWAYS, HIDDEN, UNPLACED, indexLesson, shownAt, startPositions } from "./derive";
import type { OverlayInk } from "./model";
import {
  addInk,
  addStep,
  appendSteps,
  clearSteps,
  deleteStep,
  divideStep,
  erase,
  mergeSteps,
  moveStep,
  place,
  placementLabel,
  renameLesson,
  updateSettings,
  updateStep,
} from "./ops";
import { KEYS, lessonOf, run } from "./testing";

const withSteps = () => {
  let l = lessonOf();
  l = run(l, addStep(l, { id: "step_one", title: "Intro", keys: ["stroke_a"] }).edit);
  l = run(l, addStep(l, { id: "step_two", keys: ["stroke_b"] }).edit);
  l = run(l, addStep(l, { id: "step_three", title: "End", keys: ["shape_c"] }).edit);
  return l;
};

const ink = (id: string): OverlayInk => ({ id, page: null, raw: { kind: "stroke", samples: [[0, 0, 1]] } });

describe("a new lesson", () => {
  it("shows every item from the start and has no steps", () => {
    const l = lessonOf();
    expect(l.steps).toEqual([]);
    expect([...l.placements.values()]).toEqual(["always", "always", "always", "always"]);
    expect(l.title).toBe("lecture");
  });
});

describe("place", () => {
  it("moves items to a step, always or hidden, and says so", () => {
    const l = withSteps();
    const e = place(l, ["stroke_a", "image_d"], "step_two");
    expect(e?.label).toBe("Move 2 items to “Step 2”");
    const after = run(l, e);
    expect(after.placements.get("stroke_a")).toBe("step_two");
    expect(after.placements.get("image_d")).toBe("step_two");
    expect(place(after, ["stroke_a"], "always")?.label).toBe("Show 1 item from the start");
    expect(place(after, ["stroke_a"], "hidden")?.label).toBe("Hide 1 item");
  });

  it("returns null when nothing changes, and ignores repeated keys", () => {
    const l = withSteps();
    expect(place(l, ["stroke_a"], "step_one")).toBeNull();
    expect(place(l, ["stroke_b", "stroke_b"], "step_one")?.changes[0]).toEqual({
      kind: "place",
      entries: [["stroke_b", "step_one"]],
    });
  });

  it("refuses a step that does not exist", () => {
    expect(() => place(lessonOf(), ["stroke_a"], "step_nope")).toThrow(/no step/);
  });
});

describe("steps", () => {
  it("are added where asked, taking their items along", () => {
    let l = withSteps();
    const { edit, stepId } = addStep(l, { at: 1, keys: ["image_d"] });
    l = run(l, edit);
    expect(l.steps.map((s) => s.id)).toEqual(["step_one", stepId, "step_two", "step_three"]);
    expect(l.placements.get("image_d")).toBe(stepId);
    expect(edit.label).toBe("New step from 1 item");
  });

  it("keep titles exactly as typed, including ones like “Part 1”", () => {
    let l = withSteps();
    l = run(l, updateStep(l, "step_two", { title: "Part 1" }));
    expect(l.steps[1].title).toBe("Part 1");
    expect(placementLabel(l, "step_two")).toBe("Part 1");
    expect(updateStep(l, "step_two", { title: "Part 1" })).toBeNull();
  });

  it("reorder", () => {
    const l = withSteps();
    const after = run(l, moveStep(l, "step_three", 0));
    expect(after.steps.map((s) => s.id)).toEqual(["step_three", "step_one", "step_two"]);
    expect(moveStep(l, "step_one", 0)).toBeNull();
  });

  it("deleted with “merge” hand their items to the step before (or after, for the first)", () => {
    const l = withSteps();
    const a = run(l, deleteStep(l, "step_two"));
    expect(a.placements.get("stroke_b")).toBe("step_one");
    expect(a.steps.map((s) => s.id)).toEqual(["step_one", "step_three"]);
    const b = run(l, deleteStep(l, "step_one"));
    expect(b.placements.get("stroke_a")).toBe("step_two");
  });

  it("deleted when alone hand their items to “always”; other modes as asked", () => {
    let l = lessonOf();
    l = run(l, addStep(l, { id: "step_only", keys: ["stroke_a"] }).edit);
    expect(run(l, deleteStep(l, "step_only")).placements.get("stroke_a")).toBe("always");
    expect(run(l, deleteStep(l, "step_only", "hidden")).placements.get("stroke_a")).toBe("hidden");
    expect(run(l, deleteStep(l, "step_only", "unplace")).placements.has("stroke_a")).toBe(false);
  });

  it("clear all at once: everything not hidden goes back to “not in any step”", () => {
    let l = withSteps();
    l = run(l, place(l, ["image_d"], "hidden"));
    const c = run(l, clearSteps(l));
    expect(c.steps).toEqual([]);
    expect([...c.placements]).toEqual([["image_d", "hidden"]]);
    expect(indexLesson(c, KEYS).unplaced.map((i) => KEYS[i])).toEqual(["stroke_a", "stroke_b", "shape_c"]);
    expect(clearSteps(c)).toBeNull();
  });

  it("append after the last step, taking items from wherever they are", () => {
    const l = withSteps();
    const a = run(l, appendSteps(l, [["image_d"], [], ["stroke_a", "image_d"]]));
    expect(a.steps.slice(0, 3).map((s) => s.id)).toEqual(["step_one", "step_two", "step_three"]);
    expect(a.steps).toHaveLength(5);
    expect(a.placements.get("image_d")).toBe(a.steps[3].id);
    expect(a.placements.get("stroke_a")).toBe(a.steps[4].id);
    expect(appendSteps(l, [[], []])).toBeNull();
  });

  it("split: later groups become new steps right after, the first part keeps the step", () => {
    let l = lessonOf();
    l = run(l, addStep(l, { id: "step_all", title: "All", keys: KEYS }).edit);
    l = run(l, addStep(l, { id: "step_end", keys: [] }).edit);
    const edit = divideStep(l, "step_all", [["stroke_a"], ["stroke_b", "shape_c"], ["image_d", "stroke_zzz"]]);
    expect(edit?.label).toBe("Split “All” into 3");
    const s = run(l, edit);
    expect(s.steps.map((x) => x.title)).toEqual(["All", "", "", ""]);
    expect(s.steps[0].id).toBe("step_all");
    expect(s.steps[3].id).toBe("step_end");
    const [, second, third] = s.steps.map((x) => x.id);
    expect(Object.fromEntries(s.placements)).toEqual({ stroke_a: "step_all", stroke_b: second, shape_c: second, image_d: third });
  });

  it("split: keys no later group takes stay; an empty first part keeps the next group instead", () => {
    let l = lessonOf();
    l = run(l, addStep(l, { id: "step_all", keys: KEYS }).edit);
    const s = run(l, divideStep(l, "step_all", [[], ["image_d"]]));
    expect(s.steps).toHaveLength(2);
    expect(s.placements.get("stroke_a")).toBe("step_all");
    expect(s.placements.get("image_d")).toBe(s.steps[1].id);
    const t = run(l, divideStep(l, "step_all", [[], ["stroke_a", "stroke_b"], ["shape_c", "image_d"]]));
    expect(t.steps).toHaveLength(2);
    expect(t.placements.get("stroke_a")).toBe("step_all");
    expect(t.placements.get("shape_c")).toBe(t.steps[1].id);
    expect(divideStep(l, "step_all", [KEYS])).toBeNull();
    expect(divideStep(l, "step_all", [[], KEYS])).toBeNull();
  });

  it("merge into the earliest, joining notes and keeping a title", () => {
    let l = withSteps();
    l = run(l, updateStep(l, "step_two", { notes: "two" }));
    l = run(l, updateStep(l, "step_three", { notes: "three" }));
    const m = run(l, mergeSteps(l, ["step_three", "step_two"]));
    expect(m.steps.map((s) => s.id)).toEqual(["step_one", "step_two"]);
    expect(m.steps[1]).toMatchObject({ title: "End", notes: "two\n\nthree" });
    expect(m.placements.get("shape_c")).toBe("step_two");
    expect(mergeSteps(l, ["step_one"])).toBeNull();
  });
});

describe("pen and eraser", () => {
  it("drawing adds ink placed in the chosen step", () => {
    const l = withSteps();
    const after = run(l, addInk(l, [ink("ink_1"), ink("ink_2")], "step_two"));
    expect(after.overlay.map((o) => o.id)).toEqual(["ink_1", "ink_2"]);
    expect(after.placements.get("ink_2")).toBe("step_two");
    expect(addInk(after, [ink("ink_1")], "always")).toBeNull();
  });

  it("erasing removes RevealNotes ink but only hides document items", () => {
    let l = withSteps();
    l = run(l, addInk(l, [ink("ink_1")], "always"));
    const e = erase(l, ["ink_1", "stroke_a"]);
    expect(e?.label).toBe("Erase 2 items");
    const after = run(l, e);
    expect(after.overlay).toEqual([]);
    expect(after.placements.has("ink_1")).toBe(false);
    expect(after.placements.get("stroke_a")).toBe("hidden");
    expect(erase(after, ["stroke_a"])).toBeNull();
  });
});

describe("settings and title", () => {
  it("clamp the speed and ignore non-numbers", () => {
    const l = lessonOf();
    expect(run(l, updateSettings(l, { speed: 10 })).settings.speed).toBe(4);
    expect(updateSettings(l, { speed: Number.NaN })).toBeNull();
    expect(updateSettings(l, { paper: "dark" })?.label).toBe("Change paper");
    expect(l.settings.background).toBe("dots");
    expect(updateSettings(l, { background: "dots" })).toBeNull();
    expect(updateSettings(l, { background: "plain" })?.label).toBe("Change background");
    expect(run(l, updateSettings(l, { background: "grid" })).settings.background).toBe("grid");
    const present = { ...l.settings.present, laserColor: "#2ee66b", laserSeconds: 99 };
    expect(updateSettings(l, { present: l.settings.present })).toBeNull();
    expect(updateSettings(l, { present })?.label).toBe("Change presenting options");
    expect(run(l, updateSettings(l, { present })).settings.present).toEqual({ ...present, laserSeconds: 10 });
    expect(updateSettings(l, { unplaced: "show" })).toBeNull();
    expect(updateSettings(l, { unplaced: "hide" })?.label).toBe("Hide ink not in a step");
    expect(run(l, updateSettings(l, { unplaced: "hide" })).settings.unplaced).toBe("hide");
    expect(renameLesson(l, "lecture")).toBeNull();
  });
});

describe("indexLesson", () => {
  it("gives each item its slot and lists step items in z-order", () => {
    let l = withSteps();
    l = run(l, place(l, ["image_d"], "hidden"));
    l = run(l, addInk(l, [ink("ink_1")], "step_one"));
    const unknownKeys = [...KEYS, "stroke_new"];
    const ix = indexLesson(l, unknownKeys);
    expect([...ix.slots]).toEqual([0, 1, 2, HIDDEN, UNPLACED, 0]);
    expect(ix.byStep).toEqual([[0, 5], [1], [2]]);
    expect(ix.unplaced).toEqual([4]);
    expect(ix.positionOf("ink_1")).toBe(5);
    expect(ix.positionOf("nope")).toBe(-1);
    expect(shownAt(ALWAYS, 0, "hide")).toBe(true);
    expect(shownAt(0, 0, "show")).toBe(false);
    expect(shownAt(0, 1, "show")).toBe(true);
    expect(shownAt(HIDDEN, 99, "show")).toBe(false);
    expect(shownAt(UNPLACED, 0, "show")).toBe(true);
    expect(shownAt(UNPLACED, 99, "hide")).toBe(false);
    expect(startPositions(ix, "show")).toEqual([4]);
    expect(startPositions(ix, "hide")).toEqual([]);
  });
});
