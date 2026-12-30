import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { addStep } from "../lesson/ops";
import { LessonFileError, lessonToJson } from "../lesson/schema";
import { lessonOf, plain, run } from "../lesson/testing";
import { bundleFileName, readBundle, writeBundle } from "./bundle";
import type { StoredSource } from "./library";

const source: StoredSource = { name: "lecture.xnote", format: "xnote", bytes: new Uint8Array([80, 75, 5, 6, 0, 0]) };

describe(".revealnotes bundles", () => {
  it("round-trip the lesson and the original notes file byte for byte", () => {
    let lesson = lessonOf();
    lesson = run(lesson, addStep(lesson, { id: "step_1", title: "Proof", keys: ["stroke_a"] }).edit);
    const bytes = writeBundle(lesson, source, "RevealNotes test");
    expect(Object.keys(unzipSync(bytes))).toEqual(["lesson.json", "source/lecture.xnote"]);
    const back = readBundle(bytes);
    expect(plain(back.lesson)).toEqual(plain(lesson));
    expect(back.source).toEqual(source);
    expect(back.warnings).toEqual([]);
  });

  it("are named after the lesson title, safely", () => {
    expect(bundleFileName({ ...lessonOf(), title: 'Week 3: "Limits" / part 1' })).toBe("Week 3 Limits part 1.revealnotes");
    expect(bundleFileName({ ...lessonOf(), title: "  " })).toBe("lesson.revealnotes");
  });

  it("refuse other files with clear messages", () => {
    expect(() => readBundle(strToU8("hello"))).toThrow(LessonFileError);
    expect(() => readBundle(zipSync({ "x.txt": strToU8("x") }))).toThrow(/no lesson.json/);
    const json = strToU8(JSON.stringify(lessonToJson(lessonOf())));
    expect(() => readBundle(zipSync({ "lesson.json": json }))).toThrow(/notes file is missing/);
    expect(() => readBundle(zipSync({ "lesson.json": strToU8("{") }))).toThrow(/not valid JSON/);
  });
});
