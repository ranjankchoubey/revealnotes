/** A lesson made with RevealNotes 1 opens in v2 unchanged: same items, same steps, same order. */
import { describe, expect, it } from "vitest";
import { decodeDocument } from "../format/decode";
import { fixture, fixtureText } from "../test/fixtures";
import { draftLesson, sourceOf } from "./create";
import { indexLesson } from "./derive";
import { lessonFromV1 } from "./v1";

interface V1File {
  steps: Record<string, { name: string }>;
  objects: Record<string, { stage: number; index?: number }>;
}

describe("lecture.xcanvas with its RevealNotes 1 steps file", () => {
  const doc = decodeDocument("lecture.xcanvas", fixture("lecture.xcanvas"));
  const v1 = JSON.parse(fixtureText("lecture.xcanvas.reveal.json")) as V1File;
  const items = doc.items.map((i) => ({ key: i.key, bounds: i.bounds }));
  const { lesson, report } = lessonFromV1(v1, sourceOf(doc), items, { now: new Date("2026-01-01T00:00:00.000Z") });

  it("finds every item by the same key RevealNotes 1 gave it", () => {
    expect(doc.items).toHaveLength(Object.keys(v1.objects).length);
    expect(report).toEqual({ kept: doc.items.length, moved: 0, removed: 0, added: [], doubtful: false });
  });

  it("keeps the steps with their names, in order", () => {
    expect(lesson.steps.map((s) => s.title)).toEqual(Object.keys(v1.steps).sort((a, b) => +a - +b).map((k) => v1.steps[k].name));
    expect(lesson.title).toBe("lecture");
    expect(lesson.settings.paper).toBe("dark");
  });

  it("puts each item in the step it had", () => {
    const ids = lesson.steps.map((s) => s.id);
    for (const [key, o] of Object.entries(v1.objects)) {
      expect(lesson.placements.get(key), key).toBe(o.stage === 0 ? "always" : ids[o.stage - 1]);
    }
  });

  it("reveals in document order within each step", () => {
    const index = indexLesson(lesson, doc.items.map((i) => i.key));
    expect(index.unplaced).toEqual([]);
    for (const positions of index.byStep) {
      expect(positions.length).toBeGreaterThan(0);
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    }
    const byOldIndex = Object.entries(v1.objects)
      .filter(([, o]) => o.index !== undefined)
      .sort(([, a], [, b]) => a.index! - b.index!)
      .map(([key]) => index.positionOf(key));
    expect([...byOldIndex].sort((a, b) => a - b)).toEqual(byOldIndex);
  });
});

describe("a new lesson from lecture.xcanvas", () => {
  const doc = decodeDocument("lecture.xcanvas", fixture("lecture.xcanvas"));
  const lesson = draftLesson(doc, { now: new Date("2026-01-01T00:00:00.000Z") });

  it("starts with suggested steps that hold every item, in writing order", () => {
    const index = indexLesson(lesson, doc.items.map((i) => i.key));
    expect(lesson.steps.length).toBeGreaterThan(1);
    expect(index.unplaced).toEqual([]);
    expect(index.always).toEqual([]);
    const flat = index.byStep.flat();
    expect(flat).toEqual([...flat].sort((a, b) => a - b));
    expect(flat).toHaveLength(doc.items.length);
  });
});
