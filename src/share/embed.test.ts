import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { decodeDocument } from "../format/decode";
import { createLesson, sourceOf } from "../lesson/create";
import { newStep, type Lesson } from "../lesson/model";
import { LessonFileError } from "../lesson/schema";
import { fixture } from "../test/fixtures";
import { CODE_ID, EMBED_ID, META_ID, lessonHtml, packCode, readEmbed, unpackCode, withoutPdf, writeEmbed, type Embedded } from "./embed";

const bytes = fixture("pdfnote.xnote");
const doc = decodeDocument("pdfnote.xnote", bytes);
const keys = doc.items.map((i) => i.key);
const step = { ...newStep("step_intro", "Intro"), notes: "Ask who has seen this before." };
const lesson: Lesson = {
  ...createLesson(sourceOf(doc), keys, {
    id: "lesson_x",
    now: new Date("2026-01-01T00:00:00.000Z"),
    settings: { watermark: "Ms Rivera, Algebra 1" },
  }),
  steps: [step],
  placements: new Map(keys.map((k, i) => [k, i % 2 ? "always" : step.id])),
};
const embedded: Embedded = {
  lesson,
  source: { name: "pdfnote.xnote", format: "xnote", bytes },
  pages: new Map([["0:0", fixture("rgb-4x2.jpg")]]),
  notes: false,
};

/** What a browser would hand the player: the text of the script element with [id]. */
function scriptText(html: string, id: string): string {
  const m = new RegExp(`<script id="${id}" type="[^"]+">([\\s\\S]*?)</script>`).exec(html);
  if (!m) throw new Error(`no #${id}`);
  return m[1];
}

describe("exported lesson pages", () => {
  it("leave the PDF out of the notes file but keep every item", () => {
    expect(unzipSync(bytes)["assets/source.pdf"]).toBeDefined();
    const slim = withoutPdf(bytes);
    expect(unzipSync(slim)["assets/source.pdf"]).toBeUndefined();
    const again = decodeDocument("pdfnote.xnote", slim);
    expect(again.items.map((i) => i.key)).toEqual(keys);
    expect(again.signature).toBe(doc.signature);
    expect(again.pdfBytes).toBeNull();
  });

  it("round-trip the lesson, notes file, page pictures and corner text", () => {
    const back = readEmbed(JSON.parse(writeEmbed({ ...embedded, notes: true }, "RevealNotes test")));
    expect(back.lesson.steps).toEqual(lesson.steps);
    expect(back.lesson.placements).toEqual(lesson.placements);
    expect(back.lesson.title).toBe(lesson.title);
    expect(back.source.name).toBe("pdfnote.xnote");
    expect(back.source.format).toBe("xnote");
    expect(decodeDocument(back.source.name, back.source.bytes).signature).toBe(doc.signature);
    expect([...back.pages.keys()]).toEqual(["0:0"]);
    expect(back.pages.get("0:0")).toEqual(fixture("rgb-4x2.jpg"));
    expect(back.lesson.settings.watermark).toBe("Ms Rivera, Algebra 1");
    expect(back.notes).toBe(true);
  });

  it("drop speaker notes unless asked to keep them", () => {
    const back = readEmbed(JSON.parse(writeEmbed(embedded, "RevealNotes test")));
    expect(back.lesson.steps[0].notes).toBe("");
    expect(back.lesson.steps[0].title).toBe("Intro");
    expect(back.notes).toBe(false);
  });

  it("are a page whose data survives HTML parsing and whose code cannot break out", () => {
    const json = writeEmbed({ ...embedded, lesson: { ...lesson, title: `</script><b>"Fractions" & more</b>` } }, "x");
    const js = `console.log("</script><!-- hi")`;
    const html = lessonHtml({
      json,
      code: packCode(js),
      css: "a{color:red}</style>",
      meta: { title: `</script><b>"Fractions" & more</b>`, steps: 1, stepTitles: ["Intro"], exported: "2026-01-01" },
    });
    expect(html.match(/<\/script>/g)).toHaveLength(4);
    expect(html).toContain("<title>&lt;/script&gt;&lt;b&gt;&quot;Fractions&quot; &amp; more&lt;/b&gt;</title>");
    expect(unpackCode(scriptText(html, CODE_ID))).toBe(js);
    expect(html).toContain("a{color:red}<\\/style>");
    expect(html).toContain("default-src 'none'");
    const back = readEmbed(JSON.parse(scriptText(html, EMBED_ID)));
    expect(back.lesson.title).toBe(`</script><b>"Fractions" & more</b>`);
    expect(JSON.parse(scriptText(html, META_ID))).toMatchObject({ steps: 1, stepTitles: ["Intro"] });
  });

  it("carry the player's code packed to a fraction of its size", () => {
    const js = `export const steps = [${Array.from({ length: 400 }, (_, i) => `"Step ${i}"`).join(",")}];`;
    const packed = packCode(js);
    expect(packed).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(packed.length).toBeLessThan(js.length / 3);
    expect(unpackCode(packed)).toBe(js);
  });

  it("refuse what is not a lesson page, and say so when a newer version made it", () => {
    expect(() => readEmbed({ hello: 1 })).toThrow(LessonFileError);
    expect(() => readEmbed(null)).toThrow(LessonFileError);
    expect(() => readEmbed({ format: "revealnotes-player", version: 9 })).toThrow(/newer RevealNotes/);
  });
});
