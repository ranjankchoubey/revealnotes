import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { addStep } from "../lesson/ops";
import { lessonOf, plain, run } from "../lesson/testing";
import { Library, type StoredSource } from "./library";

const source: StoredSource = { name: "lecture.xcanvas", format: "xcanvas", bytes: new Uint8Array([80, 75, 3, 4, 9]) };
const open = () => Library.open({ factory: new IDBFactory() });

describe("Library", () => {
  it("adds, lists, loads and removes lessons", async () => {
    const lib = await open();
    const lesson = lessonOf();
    await lib.add(lesson, source);
    expect(await lib.has(lesson.id)).toBe(true);
    const [summary] = await lib.list();
    expect(summary).toMatchObject({ id: lesson.id, title: "lecture", sourceName: "lecture.xcanvas", steps: 0, items: 4 });
    const loaded = await lib.load(lesson.id);
    expect(plain(loaded!.lesson)).toEqual(plain(lesson));
    expect([...loaded!.source.bytes]).toEqual([...source.bytes]);
    expect(loaded!.warnings).toEqual([]);
    await lib.remove(lesson.id);
    expect(await lib.list()).toEqual([]);
    expect(await lib.load(lesson.id)).toBeNull();
    lib.close();
  });

  it("refuses to add a lesson twice", async () => {
    const lib = await open();
    await lib.add(lessonOf(), source);
    await expect(lib.add(lessonOf(), source)).rejects.toThrow();
    lib.close();
  });

  it("saves edits with a fresh updatedAt, keeps the thumbnail unless replaced, and can replace the source", async () => {
    const lib = await open();
    const thumb = new Blob(["png"], { type: "image/png" });
    let lesson = lessonOf();
    await lib.add(lesson, source, thumb);
    lesson = run(lesson, addStep(lesson, { id: "step_1", keys: ["stroke_a"] }).edit);
    const saved = await lib.save(lesson, { now: new Date("2026-03-03T03:03:03.000Z") });
    expect(saved.updatedAt).toBe("2026-03-03T03:03:03.000Z");
    const [summary] = await lib.list();
    expect(summary.steps).toBe(1);
    expect(summary.thumbnail).toBeInstanceOf(Blob);
    const next: StoredSource = { ...source, bytes: new Uint8Array([1, 2, 3]) };
    await lib.save(saved, { source: next, thumbnail: null });
    const loaded = await lib.load(lesson.id);
    expect([...loaded!.source.bytes]).toEqual([1, 2, 3]);
    expect(loaded!.lesson.steps.map((s) => s.id)).toEqual(["step_1"]);
    expect((await lib.list())[0].thumbnail).toBeNull();
    lib.close();
  });

  it("will not resurrect a lesson deleted elsewhere", async () => {
    const lib = await open();
    const lesson = lessonOf();
    await lib.add(lesson, source);
    await lib.remove(lesson.id);
    await expect(lib.save(lesson)).rejects.toThrow(/no longer in the library/);
    expect(await lib.list()).toEqual([]);
    lib.close();
  });

  it("lists the most recently changed first", async () => {
    const lib = await open();
    const a = { ...lessonOf(), id: "lesson_a", title: "A" };
    const b = { ...lessonOf(), id: "lesson_b", title: "B" };
    await lib.add(a, source);
    await lib.add(b, source);
    await lib.save(a, { now: new Date("2030-01-01T00:00:00.000Z") });
    expect((await lib.list()).map((s) => s.id)).toEqual(["lesson_a", "lesson_b"]);
    lib.close();
  });

  it("keeps preferences", async () => {
    const lib = await open();
    expect(await lib.getPref("watermark")).toBeUndefined();
    await lib.setPref("watermark", "Ms. Rao");
    expect(await lib.getPref<string>("watermark")).toBe("Ms. Rao");
    lib.close();
  });
});
