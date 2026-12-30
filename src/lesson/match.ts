/**
 * Carrying a lesson over to a new version of its document (the notes were edited in XNotes).
 *
 * Items are found first by key (unchanged content). An edited item gets a new key, so the rest are paired by
 * geometry: same kind, and either nearly the same box (touched up in place) or the same size elsewhere (moved,
 * e.g. by XNotes' lasso). Pairs are chosen globally, best first, and a move shared by several items (a group
 * moved together) beats a merely nearer lookalike.
 */
import type { Bounds } from "../core/geometry";
import type { ItemKey, Lesson, LessonSource, Placement } from "./model";

export interface MatchItem {
  readonly key: ItemKey;
  /** Drawn box; null when unknown (old lesson files without boxes), so the item can only be found by key. */
  readonly bounds: Bounds | null;
}

export interface Match {
  /** Keys present before and after. */
  readonly same: readonly ItemKey[];
  /** Old key → new key, for items found by geometry. */
  readonly moved: ReadonlyMap<ItemKey, ItemKey>;
  /** Old keys with no counterpart (erased). */
  readonly removed: readonly ItemKey[];
  /** New keys with no counterpart (new ink), in document order. */
  readonly added: readonly ItemKey[];
}

/** "stroke" of "stroke_0123abcd…": only items of one kind are paired. */
const kindOf = (key: ItemKey): string => key.slice(0, Math.max(0, key.indexOf("_")));

/** Boxes overlapping at least this much (intersection over union) are the same item touched up in place. */
const NEAR_IOU = 0.8;
// Same size: within 2 px or 3 % per side (RevealNotes 1.x rule).
const alike = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(2, 0.03 * b);
// Size buckets on f(w) = ln(w + 66): the same-size tolerance is under one bucket wide, so ±1 bucket covers it.
const sizeBucket = (w: number): number => Math.floor(Math.log(Math.max(0, w) + 66) / 0.035);
/** Moved candidates kept per item, nearest first: bounds the work on pages of identical dots. */
const MOVED_CANDIDATES = 12;
const CELL = 128;
const pack = (x: number, y: number): number => (x + 2 ** 20) * 2 ** 21 + (y + 2 ** 20);

interface Pair {
  from: number;
  to: number;
  /** Intersection over union of the boxes, 0–1. */
  overlap: number;
  /** Centre distance, px. */
  dist: number;
  /** Packed shift (4 px grid) of a moved pair, for group votes; 0 for in-place pairs. */
  shift: number;
}

// RevealNotes 1.x scoring: 1 % less overlap weighs like 100 px more distance. Lower is better.
const score = (p: Pair): number => (1 - p.overlap) * 1e4 + p.dist;
const byScore = (a: Pair, b: Pair): number => score(a) - score(b) || a.to - b.to || a.from - b.from;

/** Flat geometry of items that have a box. */
class Boxes {
  readonly kind: Int32Array;
  readonly box: Float64Array; // minX, minY, maxX, maxY per item
  readonly has: Uint8Array;
  constructor(items: readonly MatchItem[], kinds: Map<string, number>) {
    this.kind = new Int32Array(items.length);
    this.box = new Float64Array(items.length * 4);
    this.has = new Uint8Array(items.length);
    items.forEach((it, i) => {
      const k = kindOf(it.key);
      if (!kinds.has(k)) kinds.set(k, kinds.size);
      this.kind[i] = kinds.get(k)!;
      const b = it.bounds;
      if (!b || !(b.minX <= b.maxX && b.minY <= b.maxY)) return;
      this.has[i] = 1;
      this.box.set([b.minX, b.minY, b.maxX, b.maxY], i * 4);
    });
  }
  w = (i: number): number => this.box[i * 4 + 2] - this.box[i * 4];
  h = (i: number): number => this.box[i * 4 + 3] - this.box[i * 4 + 1];
  cx = (i: number): number => (this.box[i * 4] + this.box[i * 4 + 2]) / 2;
  cy = (i: number): number => (this.box[i * 4 + 1] + this.box[i * 4 + 3]) / 2;
}

function overlapOf(a: Boxes, i: number, b: Boxes, j: number): number {
  const p = i * 4;
  const q = j * 4;
  const ix = Math.min(a.box[p + 2], b.box[q + 2]) - Math.max(a.box[p], b.box[q]);
  const iy = Math.min(a.box[p + 3], b.box[q + 3]) - Math.max(a.box[p + 1], b.box[q + 1]);
  if (ix <= 0 || iy <= 0) return 0;
  const inter = ix * iy;
  const union = a.w(i) * a.h(i) + b.w(j) * b.h(j) - inter;
  return union > 0 ? inter / union : 0;
}

export function matchItems(before: readonly MatchItem[], after: readonly MatchItem[]): Match {
  const beforeKeys = new Set(before.map((b) => b.key));
  const afterKeys = new Set(after.map((a) => a.key));
  const same = after.filter((a) => beforeKeys.has(a.key)).map((a) => a.key);
  const orphans = dedupe(before.filter((b) => !afterKeys.has(b.key)));
  const fresh = dedupe(after.filter((a) => !beforeKeys.has(a.key)));
  const kinds = new Map<string, number>();
  const o = new Boxes(orphans, kinds);
  const f = new Boxes(fresh, kinds);
  const usedFrom = new Uint8Array(orphans.length);
  const usedTo = new Uint8Array(fresh.length);
  const moved = new Map<ItemKey, ItemKey>();
  const take = (pairs: Pair[]) => {
    pairs.sort(byScore);
    for (const p of pairs) {
      if (usedFrom[p.from] || usedTo[p.to]) continue;
      usedFrom[p.from] = 1;
      usedTo[p.to] = 1;
      moved.set(orphans[p.from].key, fresh[p.to].key);
    }
  };
  // Touched-up items first (they beat any move), then moves among what is left.
  take(inPlacePairs(o, f));
  take(movedPairs(o, f, usedFrom, usedTo));
  return {
    same,
    moved,
    removed: orphans.filter((_, i) => !usedFrom[i]).map((it) => it.key),
    added: fresh.filter((_, i) => !usedTo[i]).map((it) => it.key),
  };
}

function dedupe(items: readonly MatchItem[]): MatchItem[] {
  const seen = new Set<ItemKey>();
  return items.filter((it) => !seen.has(it.key) && (seen.add(it.key), true));
}

/** Pairs whose boxes overlap ≥ NEAR_IOU. Such boxes have centres within 0.25 × the larger side, so a grid finds them. */
function inPlacePairs(o: Boxes, f: Boxes): Pair[] {
  const cells = new Map<number, number[]>();
  for (let i = 0; i < o.has.length; i++) {
    if (o.has[i]) push(cells, pack(Math.floor(o.cx(i) / CELL), Math.floor(o.cy(i) / CELL)), i);
  }
  const pairs: Pair[] = [];
  if (!cells.size) return pairs;
  for (let j = 0; j < f.has.length; j++) {
    if (!f.has[j]) continue;
    const reach = 0.3 * Math.max(f.w(j), f.h(j)) + 8;
    const cx = f.cx(j);
    const cy = f.cy(j);
    for (let gx = Math.floor((cx - reach) / CELL); gx <= Math.floor((cx + reach) / CELL); gx++) {
      for (let gy = Math.floor((cy - reach) / CELL); gy <= Math.floor((cy + reach) / CELL); gy++) {
        for (const i of cells.get(pack(gx, gy)) ?? []) {
          if (o.kind[i] !== f.kind[j]) continue;
          const overlap = overlapOf(o, i, f, j);
          if (overlap >= NEAR_IOU) pairs.push({ from: i, to: j, overlap, dist: Math.hypot(cx - o.cx(i), cy - o.cy(i)), shift: 0 });
        }
      }
    }
  }
  return pairs;
}

/** Same-size pairs anywhere among the unpaired, nearest first; a shift shared by 3+ pairs (a group move) wins. */
function movedPairs(o: Boxes, f: Boxes, usedFrom: Uint8Array, usedTo: Uint8Array): Pair[] {
  const buckets = new Map<number, number[]>();
  const bucketOf = (kind: number, bw: number, bh: number) => (kind * 4096 + bw) * 4096 + bh;
  for (let i = 0; i < o.has.length; i++) {
    if (o.has[i] && !usedFrom[i]) push(buckets, bucketOf(o.kind[i], sizeBucket(o.w(i)), sizeBucket(o.h(i))), i);
  }
  const pairs: Pair[] = [];
  if (!buckets.size) return pairs;
  for (let j = 0; j < f.has.length; j++) {
    if (!f.has[j] || usedTo[j]) continue;
    const fw = f.w(j);
    const fh = f.h(j);
    const bw = sizeBucket(fw);
    const bh = sizeBucket(fh);
    const best: Pair[] = [];
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        for (const i of buckets.get(bucketOf(f.kind[j], bw + a, bh + b)) ?? []) {
          if (!alike(fw, o.w(i)) || !alike(fh, o.h(i))) continue;
          const dx = f.cx(j) - o.cx(i);
          const dy = f.cy(j) - o.cy(i);
          const p: Pair = { from: i, to: j, overlap: overlapOf(o, i, f, j), dist: Math.hypot(dx, dy), shift: 0 };
          if (best.length === MOVED_CANDIDATES && score(p) >= score(best[best.length - 1])) continue;
          p.shift = pack(Math.round(dx / 4), Math.round(dy / 4));
          let k = best.length;
          if (k === MOVED_CANDIDATES) best.pop();
          k = best.length;
          while (k > 0 && score(best[k - 1]) > score(p)) k--;
          best.splice(k, 0, p);
        }
      }
    }
    pairs.push(...best);
  }
  const votes = new Map<number, number>();
  for (const p of pairs) votes.set(p.shift, (votes.get(p.shift) ?? 0) + 1);
  for (const p of pairs) if ((votes.get(p.shift) ?? 0) >= 3) p.dist *= 0.01;
  return pairs;
}

function push<K>(map: Map<K, number[]>, key: K, value: number): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

export interface RebaseReport {
  /** Items found unchanged. */
  readonly kept: number;
  /** Items found again after being moved or touched up. */
  readonly moved: number;
  /** Items the lesson knew that are gone from the document. */
  readonly removed: number;
  /** New document ink; it stays hidden when presenting until placed. */
  readonly added: readonly ItemKey[];
  /** Fewer than half of the lesson's items were found: the file is probably different notes. */
  readonly doubtful: boolean;
}

/**
 * The lesson moved onto a new document version: placements follow their items, placements of erased items are
 * dropped, and new ink is left unplaced. RevealNotes ink is untouched.
 */
export function rebaseLesson(lesson: Lesson, match: Match, source: LessonSource): { lesson: Lesson; report: RebaseReport } {
  const placements = new Map<ItemKey, Placement>();
  for (const key of match.same) {
    const p = lesson.placements.get(key);
    if (p !== undefined) placements.set(key, p);
  }
  for (const [from, to] of match.moved) {
    const p = lesson.placements.get(from);
    if (p !== undefined) placements.set(to, p);
  }
  for (const ink of lesson.overlay) {
    const p = lesson.placements.get(ink.id);
    if (p !== undefined) placements.set(ink.id, p);
  }
  const kept = match.same.length;
  const found = kept + match.moved.size;
  const known = found + match.removed.length;
  const total = Math.min(known, source.itemCount);
  return {
    lesson: { ...lesson, source, placements },
    report: {
      kept,
      moved: match.moved.size,
      removed: match.removed.length,
      added: match.added,
      doubtful: total > 0 && found < total * 0.5,
    },
  };
}
