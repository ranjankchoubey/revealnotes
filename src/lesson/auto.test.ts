import { describe, expect, it } from "vitest";
import { applyChanges } from "./changes";
import { autoCut, autoSteps, boxGap, suggestedDetail, typicalSize, type AutoItem } from "./auto";
import { addStep, replaceSteps } from "./ops";
import { lessonOf, run } from "./testing";

/** A line of handwriting: [words] words of 3 letters (10×12 boxes, 2 px apart; 12 px between words). */
function line(prefix: string, x0: number, y: number, words: number, opts: { page?: number | null; color?: string } = {}): AutoItem[] {
  const out: AutoItem[] = [];
  let x = x0;
  for (let w = 0; w < words; w++) {
    for (let l = 0; l < 3; l++) {
      out.push({
        key: `${prefix}${w}${l}`,
        bounds: { minX: x, minY: y, maxX: x + 10, maxY: y + 12 },
        page: opts.page ?? null,
        color: opts.color ?? "#000",
      });
      x += 12;
    }
    x += 12;
  }
  return out;
}

const keysOf = (items: AutoItem[]) => items.map((i) => i.key);

describe("autoSteps", () => {
  it("measures typical writing size and gaps", () => {
    expect(typicalSize(line("a", 0, 0, 2))).toBe(12);
    expect(boxGap({ minX: 0, minY: 0, maxX: 10, maxY: 10 }, { minX: 13, minY: 14, maxX: 20, maxY: 20 })).toBe(5);
    expect(boxGap({ minX: 0, minY: 0, maxX: 10, maxY: 10 }, { minX: 5, minY: 5, maxX: 20, maxY: 20 })).toBe(0);
  });

  it("cuts writing order at new lines and big jumps, more cuts with more detail", () => {
    const l1 = line("a", 0, 0, 3);
    const l2 = line("b", 0, 40, 3);
    const far = line("c", 600, 400, 2);
    const items = [...l1, ...l2, ...far];
    const few = autoSteps(items, "order", 0);
    expect(few.groups).toEqual([keysOf(items)]);
    const some = autoSteps(items, "order", 0.5);
    expect(some.groups.length).toBeGreaterThan(1);
    // The jump to the far block is the strongest break: it is cut first.
    expect(some.groups.at(-1)).toEqual(keysOf(far));
    const all = autoSteps(items, "order", 1);
    expect(all.most).toBeGreaterThanOrEqual(3);
    expect(all.groups.flat()).toEqual(keysOf(items));
    // Letters of one word are never split.
    const groupOf = new Map(all.groups.flatMap((g, i) => g.map((k) => [k, i] as const)));
    for (const k of keysOf(items)) expect(groupOf.get(k)).toBe(groupOf.get(`${k.slice(0, 2)}0`));
  });

  it("orders lines top to bottom whatever the writing order", () => {
    const top = line("t", 0, 0, 2);
    const bottom = line("b", 0, 60, 2);
    const res = autoSteps([...bottom, ...top], "lines", 1);
    expect(res.groups).toEqual([keysOf(top), keysOf(bottom)]);
  });

  it("keeps a tall drawing apart from the lines beside it", () => {
    const text = [...line("a", 0, 0, 1), ...line("b", 0, 30, 1)];
    const figure: AutoItem = { key: "fig", bounds: { minX: 100, minY: 0, maxX: 200, maxY: 120 }, page: null, color: "#000" };
    const res = autoSteps([...text, figure], "lines", 1);
    expect(res.groups.find((g) => g.includes("fig"))).toEqual(["fig"]);
  });

  it("makes one step per page, and never joins pages in writing order", () => {
    const p0 = line("a", 0, 0, 2, { page: 0 });
    const p1 = line("b", 0, 2000, 2, { page: 1 });
    expect(autoSteps([...p0, ...p1], "pages", 0.5).groups).toEqual([keysOf(p0), keysOf(p1)]);
    const order = autoSteps([...p0, ...p1], "order", 0);
    expect(order.fewest).toBe(2);
    expect(order.groups).toEqual([keysOf(p0), keysOf(p1)]);
  });

  it("splits at colour changes", () => {
    const black = line("k", 0, 0, 1, { color: "#000" });
    const red = line("r", 50, 0, 1, { color: "#f00" });
    const pic: AutoItem = { key: "pic", bounds: { minX: 0, minY: 50, maxX: 40, maxY: 90 }, page: null, color: null };
    const res = autoSteps([...black, ...red, pic, ...line("k2", 0, 100, 1)], "colors", 0.5);
    expect(res.groups).toEqual([keysOf(black), [...keysOf(red), "pic"], ["k200", "k201", "k202"]]);
  });

  it("returns nothing for empty notes and ignores boxless items", () => {
    expect(autoSteps([], "order", 0.5).groups).toEqual([]);
    const empty: AutoItem = { key: "e", bounds: { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }, page: null, color: null };
    expect(autoSteps([empty], "lines", 0.5).groups).toEqual([]);
  });
});

describe("replaceSteps", () => {
  it("puts each group in a new step, re-homes leftovers and undoes cleanly", () => {
    let lesson = lessonOf(["a", "b", "c", "d"]);
    const first = addStep(lesson, { keys: ["c", "d"] });
    lesson = run(lesson, first.edit);
    const edit = replaceSteps(lesson, [["a"], ["b", "c"]], { home: (k) => (k === "d" ? 0 : null) });
    const { lesson: next, inverse } = applyChanges(lesson, edit.changes);
    expect(next.steps).toHaveLength(2);
    const [s1, s2] = next.steps;
    expect(next.placements.get("a")).toBe(s1.id);
    expect(next.placements.get("b")).toBe(s2.id);
    expect(next.placements.get("c")).toBe(s2.id);
    expect(next.placements.get("d")).toBe(s1.id);
    const back = applyChanges(next, inverse).lesson;
    expect(back.steps).toEqual(lesson.steps);
    expect(Object.fromEntries(back.placements)).toEqual(Object.fromEntries(lesson.placements));
    expect(edit.label).toBe("Make 2 steps");
  });

  it("suggests about one step per line of writing, in the order written", () => {
    const l1 = line("a", 0, 0, 4);
    const l2 = line("b", 0, 40, 3);
    const l3 = line("c", 0, 80, 5);
    // An underline added under the first line after writing the third: revealed last, as written.
    const underline: AutoItem = { key: "u", bounds: { minX: 0, minY: 14, maxX: 150, maxY: 16 }, page: null, color: "#000" };
    const items = [...l1, ...l2, ...l3, underline];
    const r = autoSteps(items, "order", suggestedDetail(items, "order"));
    expect(r.groups).toEqual([keysOf(l1), keysOf(l2), keysOf(l3), ["u"]]);
  });

  it("suggests every line for the lines strategy, and the middle for the others", () => {
    const items = [...line("a", 0, 0, 2), ...line("b", 0, 40, 2), ...line("c", 0, 80, 2)];
    expect(suggestedDetail(items, "lines")).toBe(1);
    expect(suggestedDetail(items, "colors")).toBe(0.5);
    expect(suggestedDetail([], "order")).toBe(0.5);
  });

  it("cuts at exactly the strongest breaks when asked for a number of parts", () => {
    const l1 = line("a", 0, 0, 3);
    const l2 = line("b", 0, 40, 3);
    const far = line("c", 600, 400, 2);
    expect(autoCut([...l1, ...l2, ...far], "order", 1)).toEqual([[...keysOf(l1), ...keysOf(l2)], keysOf(far)]);
    expect(autoCut([...l1, ...l2, ...far], "order", 0)).toEqual([[...keysOf(l1), ...keysOf(l2), ...keysOf(far)]]);
    expect(autoCut(l1, "order", 99).flat()).toEqual(keysOf(l1));
  });
});
