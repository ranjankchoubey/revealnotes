import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { cyrb53Hex } from "../core/hash";
import { fixture, fixtureText } from "../test/fixtures";
import { decodeDocument } from "./decode";
import { canonicalJson, documentSignature, itemKeys } from "./identity";

type Raw = Record<string, unknown>;
type Manifest = { items?: Raw[]; pages?: { items?: Raw[] }[] } & Raw;

const VOLATILE = new Set(["group", "locked", "id", "rec", "rec_ms"]);

/** RevealNotes 1.x's canonical form (lesson/ids.ts canonical), recursive, to hold the port to. */
function v1Canonical(v: unknown, top: boolean): string {
  if (Array.isArray(v)) return "[" + v.map((x) => v1Canonical(x, false)).join(",") + "]";
  if (v && typeof v === "object") {
    const o = v as Raw;
    const keys = Object.keys(o)
      .filter((k) => !(top && VOLATILE.has(k)))
      .sort();
    return "{" + keys.map((k) => JSON.stringify(k) + ":" + v1Canonical(o[k], false)).join(",") + "}";
  }
  return JSON.stringify(v);
}

function manifestOf(name: string): Manifest {
  return JSON.parse(new TextDecoder().decode(unzipSync(fixture(name))["manifest.json"])) as Manifest;
}

const rawItems = (m: Manifest): Raw[] => (m.pages ? m.pages.flatMap((p) => p.items ?? []) : (m.items ?? []));

const rezip = (m: Manifest) => zipSync({ "manifest.json": strToU8(JSON.stringify(m)) });

const at = (raw: Raw, page: number | null = null) => ({ raw, page });

describe("item keys", () => {
  it("every object id of a RevealNotes 1.x lesson for lecture.xcanvas is the key of the same item", () => {
    const lesson = JSON.parse(fixtureText("lecture.xcanvas.reveal.json")) as {
      objects: Record<string, { index: number }>;
    };
    const keys = decodeDocument("lecture.xcanvas", fixture("lecture.xcanvas")).items.map((it) => it.key);
    const ids = Object.entries(lesson.objects);
    expect(ids.length).toBe(64);
    for (const [id, o] of ids) expect(keys[o.index]).toBe(id);
  });

  it.each(["untitled_1.xcanvas", "untitled_2.xnote", "allkinds.xcanvas", "lecture.xcanvas", "pdfnote.xnote"])(
    "canonicalJson writes every item of %s exactly as RevealNotes 1.x did",
    (name) => {
      for (const raw of rawItems(manifestOf(name))) expect(canonicalJson(raw)).toBe(v1Canonical(raw, true));
    },
  );

  it("canonicalJson sorts keys at every depth and drops volatile fields only at the top", () => {
    const raw = { z: 1, kind: "shape", group: 3, id: 9, a: [{ y: 2, x: "q\"uote", group: 1 }, [null, true, -0, 1e21]] };
    expect(canonicalJson(raw)).toBe(
      '{"a":[{"group":1,"x":"q\\"uote","y":2},[null,true,0,1e+21]],"kind":"shape","z":1}',
    );
    expect(canonicalJson(raw)).toBe(v1Canonical(raw, true));
    // A deep nest is written without recursion.
    let deep: unknown = 1;
    for (let i = 0; i < 100_000; i++) deep = [deep];
    expect(canonicalJson(deep)).toHaveLength(200_001);
  });

  it("volatile fields do not change a key; anything else does", () => {
    const base = { kind: "stroke", tool: "pen", samples: [[0, 0, 1]] };
    const [k] = itemKeys([at(base)]);
    expect(k).toMatch(/^stroke_[0-9a-f]{14}$/);
    expect(itemKeys([at({ ...base, group: 4, locked: true, id: 9, rec: 2, rec_ms: 300 })])).toEqual([k]);
    expect(itemKeys([at({ samples: [[0, 0, 1]], tool: "pen", kind: "stroke" })])).toEqual([k]);
    expect(itemKeys([at({ ...base, tool: "dashed" })])[0]).not.toBe(k);
    expect(itemKeys([at({ ...base, config: { group: 1 } })])[0]).not.toBe(itemKeys([at({ ...base, config: {} })])[0]);
    expect(itemKeys([at({ samples: [] })])[0]).toMatch(/^item_[0-9a-f]{14}$/);
  });

  it("reordering keeps keys; exact duplicates get -2, -3 in z-order", () => {
    const a = { kind: "stroke", samples: [[0, 0, 1]] };
    const b = { kind: "shape", shape: "rectangle" };
    const ab = itemKeys([at(a), at(b)]);
    expect(itemKeys([at(b), at(a)])).toEqual([ab[1], ab[0]]);
    expect(itemKeys([at(a), at(b), at(a), at({ ...a, locked: true })])).toEqual([
      ab[0],
      ab[1],
      `${ab[0]}-2`,
      `${ab[0]}-3`,
    ]);
  });

  it("a key names its page, so the same ink on another page is another item", () => {
    const a = { kind: "stroke", samples: [[0, 0, 1]] };
    const [p0, p1, none] = itemKeys([at(a, 0), at(a, 1), at(a)]);
    expect(p0).toBe(`stroke_${cyrb53Hex(canonicalJson(a) + "@page0")}`);
    expect(p1).toBe(`stroke_${cyrb53Hex(canonicalJson(a) + "@page1")}`);
    expect(none).toBe(`stroke_${cyrb53Hex(canonicalJson(a))}`);
  });
});

describe("document signature", () => {
  const signature = (m: Manifest) => decodeDocument("lecture.xcanvas", rezip(m)).signature;

  it("is the hash of the format and every key in z-order", () => {
    const doc = decodeDocument("lecture.xcanvas", fixture("lecture.xcanvas"));
    expect(doc.signature).toBe(documentSignature("xcanvas", doc.items.map((it) => it.key)));
    expect(doc.signature).toBe(cyrb53Hex("xcanvas\n" + doc.items.map((it) => it.key).join("\n")));
  });

  it("ignores where the view was left and which items were locked or grouped", () => {
    const m = manifestOf("lecture.xcanvas");
    const before = signature(m);
    expect(signature({ ...m, view: { x: 120, y: -40, zoom: 2.5 } })).toBe(before);
    const items = rawItems(m).map((it, i) => (i === 3 ? { ...it, locked: true, group: 7 } : it));
    expect(signature({ ...m, items })).toBe(before);
  });

  it("changes when ink is edited, removed or reordered", () => {
    const m = manifestOf("lecture.xcanvas");
    const items = rawItems(m);
    const before = signature(m);
    const edited = items.map((it, i) => (i === 5 ? { ...it, smooth_scale: 0.5 } : it));
    expect(signature({ ...m, items: edited })).not.toBe(before);
    expect(signature({ ...m, items: items.slice(1) })).not.toBe(before);
    expect(signature({ ...m, items: [items[1], items[0], ...items.slice(2)] })).not.toBe(before);
  });
});
