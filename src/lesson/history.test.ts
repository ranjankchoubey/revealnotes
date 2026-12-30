import { describe, expect, it } from "vitest";
import type { Edit } from "./changes";
import { EMPTY_HISTORY, GROUP_WINDOW_MS, HISTORY_LIMIT, commit, redo, undo, type History } from "./history";
import type { Lesson } from "./model";
import { addInk, addStep, deleteStep, erase, mergeSteps, moveStep, place, updateSettings, updateStep } from "./ops";
import { lessonOf, plain, rng } from "./testing";

describe("undo and redo", () => {
  it("round-trip an edit", () => {
    const l0 = lessonOf();
    const { edit } = addStep(l0, { id: "step_a", keys: ["stroke_a"] });
    const c = commit(EMPTY_HISTORY, l0, edit, { now: 0 });
    const u = undo(c.history, c.lesson)!;
    expect(plain(u.lesson)).toEqual(plain(l0));
    expect(u.label).toBe("New step from 1 item");
    const r = redo(u.history, u.lesson)!;
    expect(plain(r.lesson)).toEqual(plain(c.lesson));
    expect(undo(EMPTY_HISTORY, l0)).toBeNull();
    expect(redo(EMPTY_HISTORY, l0)).toBeNull();
  });

  it("record nothing for null or empty edits", () => {
    const l0 = lessonOf();
    expect(commit(EMPTY_HISTORY, l0, null).history).toBe(EMPTY_HISTORY);
    const noop: Edit = { label: "x", changes: [{ kind: "place", entries: [["stroke_a", "always"]] }] };
    const c = commit(EMPTY_HISTORY, l0, noop);
    expect(c.history).toBe(EMPTY_HISTORY);
    expect(c.lesson).toBe(l0);
  });

  it("merge quick edits of one group (typing a title) into one entry", () => {
    let l = lessonOf();
    let h: History = EMPTY_HISTORY;
    ({ lesson: l, history: h } = commit(h, l, addStep(l, { id: "step_a" }).edit, { now: 0 }));
    for (const [i, title] of ["I", "In", "Int", "Intro"].entries()) {
      ({ lesson: l, history: h } = commit(h, l, updateStep(l, "step_a", { title }), { group: "title:step_a", now: 100 + i }));
    }
    expect(h.past.length).toBe(2);
    const u = undo(h, l)!;
    expect(u.lesson.steps[0].title).toBe("");
    // Outside the window, a new entry starts.
    const later = commit(h, l, updateStep(l, "step_a", { title: "Intro!" }), {
      group: "title:step_a",
      now: 104 + GROUP_WINDOW_MS + 1,
    });
    expect(later.history.past.length).toBe(3);
  });

  it("drop the redo stack on a new edit and keep at most HISTORY_LIMIT entries", () => {
    let l = lessonOf();
    let h: History = EMPTY_HISTORY;
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) {
      ({ lesson: l, history: h } = commit(h, l, updateSettings(l, { speed: i % 2 ? 2 : 1 }), { now: i }));
    }
    expect(h.past.length).toBe(HISTORY_LIMIT);
    const u = undo(h, l)!;
    expect(u.history.future.length).toBe(1);
    const c = commit(u.history, u.lesson, updateSettings(u.lesson, { paper: "dark" }));
    expect(c.history.future.length).toBe(0);
  });

  it("restore every state exactly after many random edits (property test)", () => {
    const keys = Array.from({ length: 40 }, (_, i) => `stroke_${i}`);
    for (let seed = 1; seed <= 20; seed++) {
      const r = rng(seed);
      const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
      let l: Lesson = lessonOf(keys);
      let h: History = EMPTY_HISTORY;
      const states = [plain(l)];
      let ink = 0;
      for (let n = 0; n < 60; n++) {
        const steps = l.steps.map((s) => s.id);
        const some = keys.filter(() => r() < 0.2);
        const choice = Math.floor(r() * 9);
        let edit: Edit | null = null;
        if (choice === 0 || !steps.length) edit = addStep(l, { at: Math.floor(r() * 5), keys: some }).edit;
        else if (choice === 1) edit = place(l, some, pick([...steps, "always", "hidden"]));
        else if (choice === 2) edit = deleteStep(l, pick(steps), pick(["merge", "always", "hidden"] as const));
        else if (choice === 3) edit = moveStep(l, pick(steps), Math.floor(r() * steps.length));
        else if (choice === 4) edit = mergeSteps(l, [pick(steps), pick(steps)]);
        else if (choice === 5) edit = updateStep(l, pick(steps), { title: `t${n}`, notes: r() < 0.5 ? "" : `n${n}` });
        else if (choice === 6) edit = addInk(l, [{ id: `ink_${ink++}`, page: null, raw: { kind: "stroke" } }], pick(steps));
        else if (choice === 7) edit = erase(l, [...some.slice(0, 2), ...l.overlay.slice(0, 1).map((o) => o.id)]);
        else edit = updateSettings(l, { speed: 0.5 + r() });
        const c = commit(h, l, edit, { now: n * 10_000 });
        if (c.lesson !== l) states.push(plain(c.lesson));
        ({ lesson: l, history: h } = c);
      }
      // Undo back to the start, checking every state on the way, then redo to the end.
      for (let i = states.length - 1; i > 0; i--) {
        expect(plain(l)).toEqual(states[i]);
        ({ lesson: l, history: h } = undo(h, l)!);
      }
      expect(plain(l)).toEqual(states[0]);
      while (h.future.length) ({ lesson: l, history: h } = redo(h, l)!);
      expect(plain(l)).toEqual(states.at(-1));
    }
  });
});
