/**
 * A uniform-grid spatial index over item boxes: what to draw in a viewport and what lies under a pointer, without
 * walking every item. An item is filed in each cell its box touches; one spanning very many cells, or lying out past
 * the grid's range, is kept on a short list every query checks instead.
 */
import { isEmptyBounds, type Bounds } from "../core/geometry";

/** Cells an item may span before it goes on the oversized list. */
const MAX_CELLS = 1024;
/** Cells with both coordinates in [-NEAR, NEAR) get small-integer keys, the kind a Map hashes fastest. */
const NEAR = 2 ** 14;
/** The rest of the grid, out to [-RANGE, RANGE) cells (±8.6e9 px at 256 px a cell); past it items go oversized. */
const RANGE = 2 ** 25;
/** Far keys start here, above every near key, so the two packings never meet. */
const FAR = 2 ** 31;

/**
 * The one Map key of cell (cx, cy), collision-free: cx * 2 NEAR + cy within ±NEAR (|key| < 2^30), else
 * FAR + (cx + RANGE) * 2 RANGE + (cy + RANGE) (below 2^53, so exact).
 */
function keyOf(cx: number, cy: number): number {
  if (cx >= -NEAR && cx < NEAR && cy >= -NEAR && cy < NEAR) return cx * 2 * NEAR + cy;
  return FAR + (cx + RANGE) * 2 * RANGE + (cy + RANGE);
}

interface Entry {
  id: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** The cells it is filed under, x0..x1 by y0..y1 inclusive, when [filed]; otherwise it is on the oversized list. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  filed: boolean;
  /** The query that last reported it, so a query reports each entry once. */
  seen: number;
}

/** A uniform grid of square cells mapping ids to boxes; queries return ids in ascending order without duplicates. */
export class GridIndex {
  private readonly cell: number;
  private readonly entries = new Map<number, Entry>();
  private readonly cells = new Map<number, Entry[]>();
  private oversized: Entry[] = [];
  private stamp = 0;

  /** A grid of [cellSize] document px square cells (256 by default). */
  constructor(cellSize = 256) {
    this.cell = cellSize > 0 && Number.isFinite(cellSize) ? cellSize : 256;
  }

  /** Items indexed. */
  get size(): number {
    return this.entries.size;
  }

  /** File [id] under [b], replacing any box it had; an empty box only removes it. */
  insert(id: number, b: Bounds): void {
    if (this.entries.has(id)) this.remove(id);
    if (isEmptyBounds(b)) return;
    const x0 = Math.floor(b.minX / this.cell);
    const y0 = Math.floor(b.minY / this.cell);
    const x1 = Math.floor(b.maxX / this.cell);
    const y1 = Math.floor(b.maxY / this.cell);
    const filed =
      x0 >= -RANGE && y0 >= -RANGE && x1 < RANGE && y1 < RANGE && (x1 - x0 + 1) * (y1 - y0 + 1) <= MAX_CELLS;
    const e: Entry = { id, minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY, x0, y0, x1, y1, filed, seen: 0 };
    this.entries.set(id, e);
    if (!filed) {
      this.oversized.push(e);
      return;
    }
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const key = keyOf(cx, cy);
        const list = this.cells.get(key);
        if (list) list.push(e);
        else this.cells.set(key, [e]);
      }
    }
  }

  /** Forget [id]. */
  remove(id: number): void {
    const e = this.entries.get(id);
    if (!e) return;
    this.entries.delete(id);
    if (!e.filed) {
      this.oversized = this.oversized.filter((o) => o !== e);
      return;
    }
    for (let cx = e.x0; cx <= e.x1; cx++) {
      for (let cy = e.y0; cy <= e.y1; cy++) {
        const key = keyOf(cx, cy);
        const list = this.cells.get(key);
        if (!list) continue;
        const at = list.indexOf(e);
        if (at >= 0) {
          list[at] = list[list.length - 1];
          list.pop();
        }
        if (!list.length) this.cells.delete(key);
      }
    }
  }

  /** Move [id] to [b] (the same as [insert]). */
  update(id: number, b: Bounds): void {
    this.insert(id, b);
  }

  /** Ids whose boxes meet [b] (edges touching count), ascending, each once. */
  query(b: Bounds): number[] {
    const out: number[] = [];
    if (isEmptyBounds(b) || !this.entries.size) return out;
    const stamp = ++this.stamp;
    const take = (e: Entry) => {
      if (e.seen === stamp) return;
      e.seen = stamp;
      if (e.minX <= b.maxX && e.maxX >= b.minX && e.minY <= b.maxY && e.maxY >= b.minY) out.push(e.id);
    };
    const x0 = Math.max(Math.floor(b.minX / this.cell), -RANGE);
    const y0 = Math.max(Math.floor(b.minY / this.cell), -RANGE);
    const x1 = Math.min(Math.floor(b.maxX / this.cell), RANGE - 1);
    const y1 = Math.min(Math.floor(b.maxY / this.cell), RANGE - 1);
    if (x0 <= x1 && y0 <= y1) {
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > this.cells.size) {
        // A view wider than the drawing: walk the cells that hold something rather than every cell in view, each
        // key unpacked back to its cell as [keyOf] packed it.
        for (const [key, list] of this.cells) {
          const near = key < FAR;
          const cx = near ? Math.floor((key + NEAR) / (2 * NEAR)) : Math.floor((key - FAR) / (2 * RANGE)) - RANGE;
          const cy = near ? key - cx * 2 * NEAR : key - FAR - (cx + RANGE) * 2 * RANGE - RANGE;
          if (cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1) for (const e of list) take(e);
        }
      } else {
        for (let cx = x0; cx <= x1; cx++) {
          for (let cy = y0; cy <= y1; cy++) {
            const list = this.cells.get(keyOf(cx, cy));
            if (list) for (const e of list) take(e);
          }
        }
      }
    }
    for (const e of this.oversized) take(e);
    return out.sort((p, q) => p - q);
  }

  /** Ids whose boxes come within [tol] of (x, y), ascending. */
  queryPoint(x: number, y: number, tol: number): number[] {
    const r = tol > 0 ? tol : 0;
    return this.query({ minX: x - r, minY: y - r, maxX: x + r, maxY: y + r });
  }

  /** Forget every item. */
  clear(): void {
    this.entries.clear();
    this.cells.clear();
    this.oversized = [];
  }
}

/** A grid over [items], each filed under its position in the list; items with empty bounds are left out. */
export function buildGrid(items: readonly { bounds: Bounds }[], cellSize?: number): GridIndex {
  const grid = new GridIndex(cellSize);
  for (let i = 0; i < items.length; i++) grid.insert(i, items[i].bounds);
  return grid;
}
