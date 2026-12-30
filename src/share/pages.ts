/** Laying ink out on printed pages: sheet sizes, cutting a long canvas into pages, and framing a step. */
import { boundsHeight, boundsWidth, type Bounds } from "../core/geometry";

/** Sheet sizes in points (1/72 inch), portrait. */
export const SHEETS = {
  a4: { width: 595.28, height: 841.89 },
  letter: { width: 612, height: 792 },
} as const;
export type SheetName = keyof typeof SHEETS;

export interface Sheet {
  readonly width: number;
  readonly height: number;
}

/** [sheet] turned to suit [area]: landscape when the area is wider than tall. */
export function orient(sheet: Sheet, area: Bounds): Sheet {
  const wide = boundsWidth(area) > boundsHeight(area);
  const long = Math.max(sheet.width, sheet.height);
  const short = Math.min(sheet.width, sheet.height);
  return wide ? { width: long, height: short } : { width: short, height: long };
}

/** How much longer than a page an area may be and still go on one page (it is then shrunk a little). */
const SHRINK_TO_FIT = 1.15;
/** A page may end this much early to cut in a gap rather than through writing. */
const EARLY_CUT = 0.25;
const CANDIDATES = 160;

interface Span {
  lo: number;
  hi: number;
}

/** Where to cut between [from] and [to] (an emptier row wins, then the later one, so pages stay full). */
function bestCut(spans: readonly Span[], from: number, to: number): number {
  let best = to;
  let bestCover = Infinity;
  for (let k = CANDIDATES; k >= 0; k--) {
    const y = from + ((to - from) * k) / CANDIDATES;
    let cover = 0;
    for (const s of spans) if (s.lo < y && s.hi > y) cover++;
    if (cover < bestCover) {
      bestCover = cover;
      best = y;
      if (!cover) break;
    }
  }
  return best;
}

/**
 * Cuts [area] (e.g. a whole infinite canvas) into page-shaped pieces along its long side, each filling the page's
 * width. [pageAspect] is the page's long side over its short side. Cuts go through the emptiest rows near each page
 * end, so lines of writing ([boxes]: item bounds) stay whole where possible.
 */
export function sliceArea(area: Bounds, boxes: readonly Bounds[], pageAspect: number): Bounds[] {
  const vertical = boundsHeight(area) >= boundsWidth(area);
  const across = vertical ? boundsWidth(area) : boundsHeight(area);
  const along = vertical ? boundsHeight(area) : boundsWidth(area);
  const page = Math.max(1e-6, across * pageAspect);
  if (along <= page * SHRINK_TO_FIT) return [area];

  const start = vertical ? area.minY : area.minX;
  const end = vertical ? area.maxY : area.maxX;
  const spans: Span[] = boxes.map((b) => (vertical ? { lo: b.minY, hi: b.maxY } : { lo: b.minX, hi: b.maxX }));
  const piece = (lo: number, hi: number): Bounds =>
    vertical ? { minX: area.minX, maxX: area.maxX, minY: lo, maxY: hi } : { minX: lo, maxX: hi, minY: area.minY, maxY: area.maxY };

  const out: Bounds[] = [];
  let at = start;
  while (end - at > page * SHRINK_TO_FIT) {
    const cut = bestCut(spans, at + page * (1 - EARLY_CUT), at + page);
    out.push(piece(at, cut));
    at = cut;
  }
  out.push(piece(at, end));
  return out;
}

/**
 * The area a handout page shows for one step: the step's own camera framing when it has one, else its ink with a
 * margin, widened so a single word is not blown up to fill a page.
 */
export function stepArea(ink: Bounds, view: Bounds | null, content: Bounds): Bounds {
  if (view) return view;
  const w = boundsWidth(ink);
  const h = boundsHeight(ink);
  const pad = Math.max(w, h) * 0.08 + 1;
  const minWide = boundsWidth(content) * 0.35;
  const minHigh = boundsHeight(content) * 0.2;
  const cx = (ink.minX + ink.maxX) / 2;
  const cy = (ink.minY + ink.maxY) / 2;
  const halfW = Math.max(w / 2 + pad, minWide / 2);
  const halfH = Math.max(h / 2 + pad, minHigh / 2);
  return { minX: cx - halfW, maxX: cx + halfW, minY: cy - halfH, maxY: cy + halfH };
}
