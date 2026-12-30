import { describe, expect, it } from "vitest";
import { emptyBounds, intersects, isEmptyBounds, type Bounds } from "../core/geometry";
import { buildGrid, GridIndex } from "./grid";

/** A seeded generator (mulberry32), so every run checks the same boxes. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const box = (x: number, y: number, w: number, h: number): Bounds => ({ minX: x, minY: y, maxX: x + w, maxY: y + h });

const around = (x: number, y: number, r: number): Bounds => ({ minX: x - r, minY: y - r, maxX: x + r, maxY: y + r });

/** Boxes of every sort a document holds: mostly small ink, some large, some points, a few vast, far off or empty. */
function boxes(rand: () => number): () => Bounds {
  const span = (lo: number, hi: number) => lo + (hi - lo) * rand();
  return () => {
    const r = rand();
    if (r < 0.6) return box(span(-4000, 4000), span(-4000, 4000), span(0, 300), span(0, 300));
    if (r < 0.75) return box(span(-4000, 4000), span(-4000, 4000), span(0, 4000), span(0, 4000));
    if (r < 0.8) return box(span(-4000, 4000), span(-4000, 4000), 0, 0);
    if (r < 0.84) return box(span(-1e6, 1e6), span(-1e6, 1e6), span(0, 2e6), span(0, 2e6));
    if (r < 0.88) return box(span(-1e9, 1e9), span(-1e9, 1e9), span(0, 500), span(0, 500));
    if (r < 0.92) return box(span(-1e13, 1e13), span(-1e13, 1e13), span(0, 1e12), span(0, 1e12));
    if (r < 0.94) return { minX: -Infinity, minY: span(-4000, 4000), maxX: span(-4000, 4000), maxY: 5000 };
    if (r < 0.97) return emptyBounds();
    return { minX: NaN, minY: 0, maxX: 10, maxY: 10 };
  };
}

/** Query boxes: the same mix, plus views wider than the drawing and the whole plane. */
function queries(rand: () => number): () => Bounds {
  const next = boxes(rand);
  return () => {
    const r = rand();
    if (r < 0.1) return { minX: -Infinity, minY: -Infinity, maxX: Infinity, maxY: Infinity };
    if (r < 0.3) return box(-8000 + 16000 * rand(), -8000 + 16000 * rand(), 20000 * rand(), 20000 * rand());
    return next();
  };
}

/** The ids in [model] whose boxes meet [q], by looking at every one. */
function brute(model: ReadonlyMap<number, Bounds>, q: Bounds): number[] {
  if (isEmptyBounds(q)) return [];
  const out: number[] = [];
  for (const [id, b] of model) if (!isEmptyBounds(b) && intersects(b, q)) out.push(id);
  return out.sort((p, q) => p - q);
}

describe("GridIndex", () => {
  it("finds exactly what a brute-force scan finds, over seeded random boxes", () => {
    const rand = random(7);
    const next = boxes(rand);
    const query = queries(rand);
    const items = Array.from({ length: 4000 }, () => ({ bounds: next() }));
    const model = new Map(items.map((it, i) => [i, it.bounds]));
    for (const cell of [16, 256, 4096]) {
      const grid = buildGrid(items, cell);
      expect(grid.size).toBe(items.filter((it) => !isEmptyBounds(it.bounds)).length);
      for (let k = 0; k < 400; k++) {
        const q = query();
        expect(grid.query(q)).toEqual(brute(model, q));
      }
    }
  });

  it("packs near and far cells into keys that never collide", () => {
    // Cells of 1 px: (1, 0) and (0, 32768) would share a key under a plain cx * 32768 + cy.
    const grid = new GridIndex(1);
    grid.insert(0, box(1.5, 0.5, 0, 0));
    grid.insert(1, box(0.5, 32768.5, 0, 0));
    // Across the edge between near and far keys, both ways round.
    grid.insert(2, box(16383.5, 0.5, 1, 0));
    grid.insert(3, box(-16384.5, -16384.5, 1, 1));
    // The last cell in range, and the first past it.
    grid.insert(4, box(2 ** 25 - 0.5, 0.5, 0, 0));
    grid.insert(5, box(2 ** 25 + 0.5, 0.5, 0, 0));
    expect(grid.queryPoint(1.5, 0.5, 0)).toEqual([0]);
    expect(grid.queryPoint(0.5, 32768.5, 0)).toEqual([1]);
    expect(grid.queryPoint(16384.2, 0.5, 0)).toEqual([2]);
    expect(grid.queryPoint(16383.7, 0.5, 0)).toEqual([2]);
    expect(grid.queryPoint(-16384.2, -16384.2, 0)).toEqual([3]);
    expect(grid.queryPoint(-16383.7, -16383.7, 0)).toEqual([3]);
    expect(grid.queryPoint(2 ** 25 - 0.5, 0.5, 0)).toEqual([4]);
    expect(grid.queryPoint(2 ** 25 + 0.5, 0.5, 0)).toEqual([5]);
    expect(grid.query(box(-1e9, -1e9, 2e9, 2e9))).toEqual([0, 1, 2, 3, 4, 5]);
    expect(grid.query(box(0, 0, 16384, 40000))).toEqual([0, 1, 2]);
    // A tall view walks the filled cells by key; a shared key would place item 1 in item 0's cell, out of view.
    expect(grid.query(box(0, 30000, 0.9, 40000))).toEqual([1]);
    // Seeded boxes on both sides of the edge, against a brute-force scan, by view and by walking the filled cells.
    const rand = random(5);
    const model = new Map<number, Bounds>();
    const fine = new GridIndex(1);
    for (let id = 0; id < 2000; id++) {
      const b = box(rand() * 80_000 - 40_000, rand() * 80_000 - 40_000, rand() * 20, rand() * 20);
      fine.insert(id, b);
      model.set(id, b);
    }
    for (let k = 0; k < 300; k++) {
      const q =
        k % 3 === 0
          ? box(rand() * 160_000 - 80_000, rand() * 160_000 - 80_000, rand() * 80_000, rand() * 80_000)
          : box(rand() * 80_000 - 40_000, rand() * 80_000 - 40_000, rand() * 30, rand() * 30);
      expect(fine.query(q)).toEqual(brute(model, q));
    }
  });

  it("keeps up with items removed, moved and added", () => {
    const rand = random(11);
    const next = boxes(rand);
    const query = queries(rand);
    const grid = new GridIndex(128);
    const model = new Map<number, Bounds>();
    const put = (id: number, b: Bounds) => (isEmptyBounds(b) ? model.delete(id) : model.set(id, b));
    let fresh = 0;
    for (; fresh < 1500; fresh++) {
      const b = next();
      grid.insert(fresh, b);
      put(fresh, b);
    }
    for (let step = 0; step < 3000; step++) {
      const r = rand();
      const id = Math.floor(rand() * fresh);
      if (r < 0.3) {
        grid.remove(id);
        model.delete(id);
      } else if (r < 0.7) {
        const b = next();
        grid.update(id, b);
        put(id, b);
      } else {
        const b = next();
        grid.insert(fresh, b);
        put(fresh++, b);
      }
      if (step % 100 === 0) {
        expect(grid.size).toBe(model.size);
        for (let k = 0; k < 20; k++) {
          const q = query();
          expect(grid.query(q)).toEqual(brute(model, q));
        }
      }
    }
    // Removing what is not there changes nothing.
    grid.remove(-1);
    grid.remove(fresh + 10);
    expect(grid.size).toBe(model.size);
  });

  it("files a vast or far-off item once, finds it wherever it reaches, and moves it like any other", () => {
    const grid = new GridIndex(256);
    // About 1.5e9 cells of 256 px: filed cell by cell this would never finish.
    grid.insert(0, box(-5e6, -5e6, 1e7, 1e7));
    // Past the range of the grid's cell keys.
    grid.insert(1, box(3e12, 3e12, 10, 10));
    // Endless across.
    grid.insert(2, { minX: -Infinity, minY: 0, maxX: Infinity, maxY: 10 });
    grid.insert(3, box(0, 0, 10, 10));
    expect(grid.size).toBe(4);
    expect(grid.query(box(1e6, 1e6, 1, 1))).toEqual([0]);
    expect(grid.query(box(3e12 + 5, 3e12 + 5, 1, 1))).toEqual([1]);
    expect(grid.query(box(-1e300, 5, 1, 1))).toEqual([2]);
    expect(grid.queryPoint(5, 5, 0)).toEqual([0, 2, 3]);
    expect(grid.query({ minX: -Infinity, minY: -Infinity, maxX: Infinity, maxY: Infinity })).toEqual([0, 1, 2, 3]);
    expect(grid.query(box(-1e13, -1e13, 1, 1))).toEqual([]);
    // Shrunk, it is filed by cell and no longer found far away; grown again, it is.
    grid.update(0, box(100, 100, 10, 10));
    expect(grid.query(box(1e6, 1e6, 1, 1))).toEqual([]);
    expect(grid.queryPoint(105, 105, 0)).toEqual([0]);
    grid.update(3, box(-5e6, -5e6, 1e7, 1e7));
    expect(grid.query(box(1e6, 1e6, 1, 1))).toEqual([3]);
    grid.remove(1);
    grid.remove(2);
    expect(grid.query(box(3e12 + 5, 3e12 + 5, 1, 1))).toEqual([]);
    expect(grid.queryPoint(5, 5, 0)).toEqual([3]);
    expect(grid.size).toBe(2);
  });

  it("answers point queries with a tolerance, as a box query round the point", () => {
    const rand = random(23);
    const next = boxes(rand);
    const items = Array.from({ length: 3000 }, () => ({ bounds: next() }));
    const model = new Map(items.map((it, i) => [i, it.bounds]));
    const grid = buildGrid(items, 64);
    for (let k = 0; k < 500; k++) {
      const x = (rand() - 0.5) * 9000;
      const y = (rand() - 0.5) * 9000;
      const tol = k % 5 === 0 ? 0 : rand() * 40;
      expect(grid.queryPoint(x, y, tol)).toEqual(brute(model, around(x, y, tol)));
    }
    // A point on an edge counts; a negative or unknown tolerance is none.
    const one = buildGrid([{ bounds: box(0, 0, 10, 10) }]);
    expect(one.queryPoint(10, 10, 0)).toEqual([0]);
    expect(one.queryPoint(11, 5, 0)).toEqual([]);
    expect(one.queryPoint(11, 5, 1)).toEqual([0]);
    expect(one.queryPoint(11, 5, -5)).toEqual([]);
    expect(one.queryPoint(5, 5, NaN)).toEqual([0]);
  });

  it("leaves out empty boxes and reports each id once, in ascending order", () => {
    const grid = buildGrid([
      { bounds: emptyBounds() },
      { bounds: { minX: NaN, minY: 0, maxX: 1, maxY: 1 } },
      { bounds: box(-1000, -1000, 5000, 5000) },
      { bounds: box(5, 5, 0, 0) },
    ]);
    expect(grid.size).toBe(2);
    expect(grid.query(box(-1e9, -1e9, 2e9, 2e9))).toEqual([2, 3]);
    expect(grid.query(box(-900, -900, 3000, 3000))).toEqual([2, 3]);
    expect(grid.query(emptyBounds())).toEqual([]);
    const backwards = new GridIndex(32);
    for (let id = 99; id >= 0; id--) backwards.insert(id, box(id * 10, 0, 400, 400));
    expect(backwards.query(box(0, 0, 2000, 400))).toEqual(Array.from({ length: 100 }, (_, i) => i));
    // An empty box takes an item out.
    backwards.insert(5, emptyBounds());
    expect(backwards.size).toBe(99);
    expect(backwards.query(box(0, 0, 2000, 400))).not.toContain(5);
  });

  it("clear forgets everything, and the grid fills again", () => {
    const grid = buildGrid([{ bounds: box(0, 0, 10, 10) }, { bounds: box(-1e7, -1e7, 2e7, 2e7) }]);
    grid.clear();
    expect(grid.size).toBe(0);
    expect(grid.query(box(-1e9, -1e9, 2e9, 2e9))).toEqual([]);
    grid.insert(4, box(0, 0, 1, 1));
    expect(grid.queryPoint(0, 0, 0)).toEqual([4]);
    expect(grid.size).toBe(1);
  });

  it("builds over 100k items quickly and answers a view from the cells it touches", () => {
    const rand = random(99);
    const items = Array.from({ length: 100_000 }, () => ({
      bounds: box(rand() * 60_000, rand() * 60_000, 5 + rand() * 400, 5 + rand() * 120),
    }));
    // The target is well under 100 ms; this bound only catches a blow-up on a busy machine.
    let best = Infinity;
    let grid = new GridIndex();
    for (let run = 0; run < 5; run++) {
      const t0 = performance.now();
      grid = buildGrid(items);
      best = Math.min(best, performance.now() - t0);
    }
    expect(grid.size).toBe(100_000);
    expect(best).toBeLessThan(200);
    const model = new Map(items.map((it, i) => [i, it.bounds]));
    const views = Array.from({ length: 50 }, () => box(rand() * 58_000, rand() * 58_000, 1920, 1080));
    let t0 = performance.now();
    const found = views.map((v) => grid.query(v));
    const byGrid = performance.now() - t0;
    t0 = performance.now();
    const scanned = views.map((v) => brute(model, v));
    const byScan = performance.now() - t0;
    expect(found).toEqual(scanned);
    // A view touches a few dozen of some 55,000 cells, so it costs a small part of a scan of every item.
    expect(byGrid).toBeLessThan(byScan / 4);
  });
});
