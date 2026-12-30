/** Small builders shared by the lesson tests. Not used by the app. */
import { applyChanges, type Edit } from "./changes";
import { createLesson } from "./create";
import { lessonToJson } from "./schema";
import type { ItemKey, Lesson, LessonSource } from "./model";

export const SOURCE: LessonSource = { name: "lecture.xcanvas", format: "xcanvas", signature: "sig-1", itemCount: 4 };

export const KEYS: readonly ItemKey[] = ["stroke_a", "stroke_b", "shape_c", "image_d"];

export const lessonOf = (keys: readonly ItemKey[] = KEYS): Lesson =>
  createLesson({ ...SOURCE, itemCount: keys.length }, keys, {
    id: "lesson_test",
    now: new Date("2026-01-01T00:00:00.000Z"),
  });

/** Apply an edit that must exist. */
export function run(lesson: Lesson, edit: Edit | null): Lesson {
  if (!edit) throw new Error("expected an edit");
  return applyChanges(lesson, edit.changes).lesson;
}

/** Comparable form of a lesson (Maps become plain objects). */
export const plain = (lesson: Lesson): unknown => JSON.parse(JSON.stringify(lessonToJson(lesson)));

/** Deterministic PRNG (mulberry32) for property tests. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
