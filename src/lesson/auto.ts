/**
 * Automatic steps: a first draft of a lesson's reveal order from the notes themselves, for the teacher to refine.
 *
 * Every strategy reduces the notes to a sequence of units (items, lines or pages) with a "break strength" between
 * neighbours, then cuts the sequence at the strongest breaks. [detail] (0–1) picks how many cuts: 0 gives the
 * fewest steps that still separate clearly distinct parts, 1 every unit its own step.
 */
import { boundsHeight, boundsWidth, emptyBounds, isEmptyBounds, unionInto, type Bounds } from "../core/geometry";
import type { XItem } from "../format/types";
import type { ItemKey } from "./model";

export interface AutoItem {
  readonly key: ItemKey;
  readonly bounds: Bounds;
  /** .xnote page, or null on a canvas. */
  readonly page: number | null;
  /** Ink colour as a comparable string (e.g. "#e53935"), null for pictures. */
  readonly color: string | null;
}

export const AUTO_STRATEGIES = ["order", "lines", "pages", "colors"] as const;
export type AutoStrategy = (typeof AUTO_STRATEGIES)[number];

export interface AutoResult {
  /** Keys per step, in reveal order; within a step in the input order. */
  readonly groups: ItemKey[][];
  /** Step counts at detail 0 and 1, for the slider's labels. */
  readonly fewest: number;
  readonly most: number;
}

/** A break this strong always cuts (a page turn); one this weak never does. */
const HARD = 1e6;
const WEAK = 1;
/**
 * Break strength of starting a new line of writing (or jumping as far away): where the suggested first draft cuts,
 * so each step is about one line, in the order it was written.
 */
const LINE = 1.2;

const hex = (c: readonly number[]) => `#${c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

/** The auto-steps view of document items. */
export function autoItemsOf(items: readonly XItem[]): AutoItem[] {
  return items.map((it) => ({
    key: it.key,
    bounds: it.bounds,
    page: it.page,
    color: it.kind === "stroke" || it.kind === "text" ? hex(it.color) : it.kind === "shape" ? hex(it.stroke) : null,
  }));
}

interface Unit {
  keys: ItemKey[];
  bounds: Bounds;
  page: number | null;
}

/** Typical size of handwriting in the notes (median item extent), so thresholds scale with the writer. */
export function typicalSize(items: readonly AutoItem[]): number {
  const sizes = items
    .map((it) => Math.max(boundsWidth(it.bounds), boundsHeight(it.bounds)))
    .filter((s) => s > 0)
    .sort((a, b) => a - b);
  if (!sizes.length) return 10;
  return Math.max(2, sizes[Math.floor(sizes.length / 2)]);
}

/** Distance between two boxes (0 when they touch or overlap). */
export function boxGap(a: Bounds, b: Bounds): number {
  const dx = Math.max(0, a.minX - b.maxX, b.minX - a.maxX);
  const dy = Math.max(0, a.minY - b.maxY, b.minY - a.maxY);
  return Math.hypot(dx, dy);
}

const usable = (items: readonly AutoItem[]) => items.filter((it) => !isEmptyBounds(it.bounds));

/** Units of the "order" strategy: items in writing (z-)order, with breaks where the pen jumped away. */
function byOrder(items: readonly AutoItem[]): { units: Unit[]; breaks: number[] } {
  const u = typicalSize(items);
  const units: Unit[] = [];
  const breaks: number[] = [];
  // Compare against the last few items, not just one: a dot or crossbar written late should not look like a jump.
  const recent: Bounds[] = [];
  for (const it of items) {
    if (units.length) {
      const prev = units[units.length - 1];
      let gap = Infinity;
      for (const r of recent) gap = Math.min(gap, boxGap(r, it.bounds));
      let s = gap / (1.6 * u);
      const last = recent[recent.length - 1];
      // Back to the left margin and down: a new line.
      if (it.bounds.minX < last.minX - 2 * u && it.bounds.minY > last.minY + 0.6 * u) s += 1.2;
      if (it.page !== prev.page) s = HARD;
      breaks.push(s);
    }
    units.push({ keys: [it.key], bounds: it.bounds, page: it.page });
    recent.push(it.bounds);
    if (recent.length > 3) recent.shift();
  }
  return { units, breaks };
}

/** Units of the "lines" strategy: lines of writing top to bottom (per page), wherever they were written. */
function byLines(items: readonly AutoItem[]): { units: Unit[]; breaks: number[] } {
  const u = typicalSize(items);
  const sorted = [...items].sort((a, b) => (a.page ?? 0) - (b.page ?? 0) || a.bounds.minY - b.bounds.minY);
  const lines: Unit[] = [];
  const open: Unit[] = [];
  for (const it of sorted) {
    const h = Math.max(1, boundsHeight(it.bounds));
    let home: Unit | null = null;
    // A tall drawing would swallow several lines of text: it stands alone.
    if (h <= 3 * u) {
      for (const line of open) {
        if (line.page !== it.page || boundsHeight(line.bounds) > 3 * u) continue;
        const overlap = Math.min(line.bounds.maxY, it.bounds.maxY) - Math.max(line.bounds.minY, it.bounds.minY);
        if (overlap >= 0.5 * Math.min(h, Math.max(1, boundsHeight(line.bounds)))) {
          home = line;
          break;
        }
      }
    }
    if (!home) {
      home = { keys: [], bounds: emptyBounds(), page: it.page };
      lines.push(home);
      open.push(home);
      if (open.length > 8) open.shift();
    }
    home.keys.push(it.key);
    unionInto(home.bounds, it.bounds);
  }
  lines.sort((a, b) => (a.page ?? 0) - (b.page ?? 0) || a.bounds.minY - b.bounds.minY || a.bounds.minX - b.bounds.minX);
  const breaks: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1];
    const b = lines[i];
    breaks.push(a.page !== b.page ? HARD : WEAK + Math.max(0, b.bounds.minY - a.bounds.maxY) / u);
  }
  return { units: lines, breaks };
}

function byPages(items: readonly AutoItem[]): { units: Unit[]; breaks: number[] } {
  const pages = new Map<number, Unit>();
  for (const it of items) {
    const p = it.page ?? 0;
    let unit = pages.get(p);
    if (!unit) pages.set(p, (unit = { keys: [], bounds: emptyBounds(), page: p }));
    unit.keys.push(it.key);
    unionInto(unit.bounds, it.bounds);
  }
  const units = [...pages.entries()].sort((a, b) => a[0] - b[0]).map(([, u]) => u);
  return { units, breaks: units.slice(1).map(() => HARD) };
}

/** Runs of one ink colour in writing order; pictures join the run they were added in. */
function byColors(items: readonly AutoItem[]): { units: Unit[]; breaks: number[] } {
  const units: Unit[] = [];
  let colour: string | null = null;
  for (const it of items) {
    const last = units[units.length - 1];
    if (last && (it.color === null || it.color === colour) && it.page === last.page) {
      last.keys.push(it.key);
      unionInto(last.bounds, it.bounds);
      continue;
    }
    colour = it.color ?? colour;
    const b = emptyBounds();
    unionInto(b, it.bounds);
    units.push({ keys: [it.key], bounds: b, page: it.page });
  }
  return { units, breaks: units.slice(1).map(() => HARD) };
}

/** Cut [units] at the [cuts] strongest breaks (ties: earlier first). */
function cutAt(units: Unit[], breaks: number[], cuts: number): ItemKey[][] {
  const order = breaks.map((s, i) => [s, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const at = new Set(order.slice(0, cuts).map(([, i]) => i));
  const groups: ItemKey[][] = [];
  let cur: ItemKey[] = [];
  units.forEach((u, i) => {
    if (i > 0 && at.has(i - 1)) {
      groups.push(cur);
      cur = [];
    }
    cur.push(...u.keys);
  });
  if (cur.length) groups.push(cur);
  return groups;
}

function analyse(list: readonly AutoItem[], strategy: AutoStrategy): { units: Unit[]; breaks: number[]; fewest: number; most: number } {
  const hasPages = list.some((it) => it.page !== null);
  const { units, breaks } =
    strategy === "lines"
      ? byLines(list)
      : strategy === "pages"
        ? hasPages
          ? byPages(list)
          : byLines(list)
        : strategy === "colors"
          ? byColors(list)
          : byOrder(list);
  const hard = breaks.filter((s) => s >= HARD).length;
  const meaningful = breaks.filter((s) => s >= WEAK).length;
  const fewest = hard + 1;
  return { units, breaks, fewest, most: Math.max(fewest, meaningful + 1) };
}

/** Draft steps for [items] (document items in z-order). */
export function autoSteps(items: readonly AutoItem[], strategy: AutoStrategy, detail: number): AutoResult {
  const list = usable(items);
  if (!list.length) return { groups: [], fewest: 0, most: 0 };
  const { units, breaks, fewest, most } = analyse(list, strategy);
  const t = Math.min(1, Math.max(0, Number.isFinite(detail) ? detail : 0.5));
  const cuts = Math.round(fewest - 1 + t * (most - fewest));
  return { groups: cutAt(units, breaks, cuts), fewest, most };
}

/** [items] cut at exactly the [cuts] strongest breaks (fewer when there are not that many): "split in two" is 1. */
export function autoCut(items: readonly AutoItem[], strategy: AutoStrategy, cuts: number): ItemKey[][] {
  const list = usable(items);
  if (!list.length) return [];
  const { units, breaks } = analyse(list, strategy);
  return cutAt(units, breaks, Math.max(0, Math.min(breaks.length, Math.trunc(cuts))));
}

/**
 * The detail that gives the suggested first draft: about one step per line of writing (or per jump to a new
 * spot), in the order written. Strategies without a sense of lines get the middle of their range.
 */
export function suggestedDetail(items: readonly AutoItem[], strategy: AutoStrategy = "order"): number {
  const list = usable(items);
  if (!list.length) return 0.5;
  const { breaks, fewest, most } = analyse(list, strategy);
  if (most <= fewest) return 0.5;
  if (strategy !== "order" && strategy !== "lines") return 0.5;
  const cuts = breaks.filter((s) => s >= (strategy === "lines" ? WEAK : LINE)).length;
  return Math.min(1, Math.max(0, (cuts - (fewest - 1)) / (most - fewest)));
}
