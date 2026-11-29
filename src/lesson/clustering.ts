import type { Bounds, CanvasDoc, CanvasItem, Rgba, StrokeItem } from "../format/xcanvas";

export interface ClusterOptions {
  /**
   * Maximum distance in content pixels between stroke bounding boxes to merge them
   * into the same cluster (default: 20).
   */
  gap?: number;
  /**
   * Whether to merge inner items enclosed within an outer bounding box
   * (e.g. number written inside an array cell box). Default: true.
   */
  containment?: boolean;
  /**
   * Whether to merge strokes on the same line (horizontal reading line). Default: true.
   */
  lineAware?: boolean;
}

export interface ItemCluster {
  items: CanvasItem[];
  bounds: Bounds;
  /** Earliest document item index in this cluster (chronological order). */
  firstIndex: number;
}

export type SequenceDirection = "lr" | "tb" | "chrono";

function emptyBounds(): Bounds {
  return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
}

function unionBounds(a: Bounds, b: Bounds): Bounds {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

/**
 * Determines whether two stroke bounding boxes touch, overlap, or are within a small gap.
 * Also accounts for vertically stacked elements of single symbols (like '=', ':', 'i' dot).
 */
function boxesClose(a: Bounds, b: Bounds, gap: number, lineAware = true): boolean {
  const dx = Math.max(0, Math.max(a.minX, b.minX) - Math.min(a.maxX, b.maxX));
  const dy = Math.max(0, Math.max(a.minY, b.minY) - Math.min(a.maxY, b.maxY));

  // Overlap or touch at corners / edges
  if (dx === 0 && dy === 0) return true;

  // Euclidean distance between boxes within gap threshold
  if (Math.hypot(dx, dy) <= gap) return true;

  // Check for vertically stacked elements of the same glyph/token (like '=' sign, colon, accent):
  const widthA = Math.max(1, a.maxX - a.minX);
  const widthB = Math.max(1, b.maxX - b.minX);
  const overlapX = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  if (overlapX >= 0.25 * Math.min(widthA, widthB) && dy <= Math.max(gap, 28)) {
    return true;
  }

  // Same line awareness: horizontal gap within word threshold and strong vertical overlap
  if (lineAware) {
    const heightA = Math.max(1, a.maxY - a.minY);
    const heightB = Math.max(1, b.maxY - b.minY);
    const midYA = (a.minY + a.maxY) / 2;
    const midYB = (b.minY + b.maxY) / 2;
    const minHeight = Math.min(heightA, heightB);
    const lineOverlapY = Math.abs(midYA - midYB) <= Math.max(minHeight * 0.7, 24);
    if (lineOverlapY && dx <= Math.max(gap * 2, 40)) {
      return true;
    }
  }

  return false;
}

/**
 * Cluster a list of canvas items into cohesive units (e.g. multi-stroke characters,
 * multi-stroke rectangles, words, and items contained inside enclosing shapes).
 */
export function clusterCanvasItems(items: CanvasItem[], options: ClusterOptions = {}): ItemCluster[] {
  const gap = options.gap ?? 16;
  const containment = options.containment ?? true;
  const lineAware = options.lineAware ?? false;

  const valid = items.filter((it) => Number.isFinite(it.bounds.minX) && Number.isFinite(it.bounds.minY));
  if (valid.length <= 1) {
    if (valid.length === 0) return [];
    return [{
      items: [valid[0]],
      bounds: { ...valid[0].bounds },
      firstIndex: valid[0].index,
    }];
  }

  // Phase 1: Disjoint Set Union (Union-Find) based on proximity & touching
  const parent = valid.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (i: number, j: number) => {
    const rootI = find(i);
    const rootJ = find(j);
    if (rootI !== rootJ) parent[rootI] = rootJ;
  };

  for (let i = 0; i < valid.length; i++) {
    for (let j = i + 1; j < valid.length; j++) {
      if (boxesClose(valid[i].bounds, valid[j].bounds, gap, lineAware)) {
        union(i, j);
      }
    }
  }

  // Group into initial clusters
  const groups = new Map<number, CanvasItem[]>();
  for (let i = 0; i < valid.length; i++) {
    const root = find(i);
    const list = groups.get(root) ?? [];
    list.push(valid[i]);
    groups.set(root, list);
  }

  let clusters: ItemCluster[] = [];
  for (const groupItems of groups.values()) {
    let b = emptyBounds();
    let minIdx = Infinity;
    for (const it of groupItems) {
      b = unionBounds(b, it.bounds);
      if (it.index < minIdx) minIdx = it.index;
    }
    clusters.push({ items: groupItems, bounds: b, firstIndex: minIdx });
  }

  // Phase 2: Containment fusion
  // If an inner cluster's center is inside an outer cluster (e.g. index/digit inside a cell box)
  if (containment && clusters.length > 1) {
    let mergedAny = true;
    while (mergedAny) {
      mergedAny = false;
      for (let i = 0; i < clusters.length; i++) {
        const outer = clusters[i];
        const outerArea = (outer.bounds.maxX - outer.bounds.minX) * (outer.bounds.maxY - outer.bounds.minY);
        for (let j = 0; j < clusters.length; j++) {
          if (i === j) continue;
          const inner = clusters[j];
          const innerArea = (inner.bounds.maxX - inner.bounds.minX) * (inner.bounds.maxY - inner.bounds.minY);

          // Outer must be larger
          if (outerArea < innerArea * 1.2) continue;

          // Inner's center must be inside outer's bounds (with a small margin)
          const cx = (inner.bounds.minX + inner.bounds.maxX) / 2;
          const cy = (inner.bounds.minY + inner.bounds.maxY) / 2;
          const MARGIN = 6;
          const inside =
            cx >= outer.bounds.minX - MARGIN &&
            cx <= outer.bounds.maxX + MARGIN &&
            cy >= outer.bounds.minY - MARGIN &&
            cy <= outer.bounds.maxY + MARGIN;

          if (inside) {
            outer.items = [...outer.items, ...inner.items];
            outer.bounds = unionBounds(outer.bounds, inner.bounds);
            outer.firstIndex = Math.min(outer.firstIndex, inner.firstIndex);
            clusters.splice(j, 1);
            mergedAny = true;
            break;
          }
        }
        if (mergedAny) break;
      }
    }
  }

  return clusters;
}

/**
 * Sort clusters by specified direction:
 * - "lr": Left-to-Right reading order (row-aware)
 * - "tb": Top-to-Bottom
 * - "chrono": Original drawing order (earliest stroke index first)
 */
export function sortClusters(clusters: ItemCluster[], direction: SequenceDirection): ItemCluster[] {
  const copy = [...clusters];
  if (direction === "chrono") {
    return copy.sort((a, b) => a.firstIndex - b.firstIndex);
  }

  if (direction === "tb") {
    return copy.sort((a, b) => {
      const dy = a.bounds.minY - b.bounds.minY;
      if (Math.abs(dy) > 16) return dy;
      return a.bounds.minX - b.bounds.minX;
    });
  }

  // Left-to-Right reading order:
  // Clusters on the same row sort by minX; clusters on different rows sort row-first.
  return copy.sort((a, b) => {
    const midYA = (a.bounds.minY + a.bounds.maxY) / 2;
    const midYB = (b.bounds.minY + b.bounds.maxY) / 2;
    const heightA = Math.max(1, a.bounds.maxY - a.bounds.minY);
    const heightB = Math.max(1, b.bounds.maxY - b.bounds.minY);
    const rowGap = Math.max(heightA, heightB) * 0.7;

    if (Math.abs(midYA - midYB) > rowGap) {
      return a.bounds.minY - b.bounds.minY;
    }
    return a.bounds.minX - b.bounds.minX;
  });
}

function colorHex(c: Rgba): string {
  const h = (v: number) => v.toString(16).padStart(2, "0");
  return `#${h(c[0])}${h(c[1])}${h(c[2])}`;
}

export interface DocumentColorAnalysis {
  totalStrokes: number;
  dominantColor: Rgba;
  dominantHex: string;
  dominantCount: number;
  hasAccents: boolean;
  accentColors: { rgba: Rgba; hex: string; count: number }[];
  accentStrokesCount: number;
}

/**
 * Quantize RGBA color to group minor antialiasing variances into the same hue bucket.
 */
function quantizeRgba(c: Rgba): string {
  const r = Math.round(c[0] / 32) * 32;
  const g = Math.round(c[1] / 32) * 32;
  const b = Math.round(c[2] / 32) * 32;
  return `${r},${g},${b}`;
}

/**
 * Analyzes document ink colors to detect whether the user authored base content
 * in one dominant ink and wrote annotations / steps in distinct accent colors.
 */
export function analyzeDocumentColors(doc: CanvasDoc): DocumentColorAnalysis {
  const strokes = doc.items.filter((it): it is StrokeItem => it.kind === "stroke");
  if (strokes.length === 0) {
    const fallback: Rgba = [27, 27, 31, 255];
    return {
      totalStrokes: 0,
      dominantColor: fallback,
      dominantHex: "#1b1b1f",
      dominantCount: 0,
      hasAccents: false,
      accentColors: [],
      accentStrokesCount: 0,
    };
  }

  // Count strokes per color bucket
  const buckets = new Map<string, { rgba: Rgba; count: number; items: CanvasItem[] }>();
  for (const it of strokes) {
    const key = quantizeRgba(it.color);
    const entry = buckets.get(key) ?? { rgba: it.color, count: 0, items: [] };
    entry.count++;
    entry.items.push(it);
    buckets.set(key, entry);
  }

  const sortedBuckets = [...buckets.values()].sort((a, b) => b.count - a.count);
  const dominant = sortedBuckets[0];
  const dominantHex = colorHex(dominant.rgba);

  // If document is overwhelmingly one color (e.g. >= 85%), it's monochromatic
  const dominantRatio = dominant.count / strokes.length;
  const accentBuckets = sortedBuckets.slice(1).filter((b) => {
    // Highlighter is always considered accent
    const hasHighlighter = b.items.some((it) => it.kind === "stroke" && it.tool === "highlighter");
    if (hasHighlighter) return true;
    // Euclidean color distance in RGB space from dominant ink
    const dist = Math.hypot(
      b.rgba[0] - dominant.rgba[0],
      b.rgba[1] - dominant.rgba[1],
      b.rgba[2] - dominant.rgba[2],
    );
    return dist >= 45 && b.count >= 2;
  });

  const accentStrokesCount = accentBuckets.reduce((sum, b) => sum + b.count, 0);
  const hasAccents = dominantRatio < 0.92 && accentBuckets.length > 0 && accentStrokesCount >= 2;

  return {
    totalStrokes: strokes.length,
    dominantColor: dominant.rgba,
    dominantHex,
    dominantCount: dominant.count,
    hasAccents,
    accentColors: accentBuckets.map((b) => ({ rgba: b.rgba, hex: colorHex(b.rgba), count: b.count })),
    accentStrokesCount,
  };
}

/**
 * Checks whether an item is an accent stroke compared to base ink.
 */
export function isAccentItem(it: CanvasItem, baseColor?: Rgba): boolean {
  if (it.kind !== "stroke") return false;
  if (it.tool === "highlighter") return true;

  const [r, g, b, a] = it.color;
  if (a < 30) return false;

  if (baseColor) {
    const dist = Math.hypot(r - baseColor[0], g - baseColor[1], b - baseColor[2]);
    return dist >= 45;
  }

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;

  // Dark neutrals
  if (chroma < 35 && max < 85) return false;
  // Light neutrals
  if (chroma < 25 && min > 180) return false;
  // Medium neutrals
  if (chroma < 30) return false;

  return true;
}

export interface ColorSequenceResult {
  stages: Map<string, number>;
  names: Map<number, string>;
  stepCount: number;
  accentCount: number;
  baseCount: number;
}

/**
 * Automatically partition document items by ink color:
 * - Dominant base ink stays at Step 0 (Always visible)
 * - Accent annotations are clustered and sequenced into a sensible presentation step budget (maxSteps, default 10).
 * Returns null if the document has no distinct accent colors.
 */
export function autoSequenceByColor(
  doc: CanvasDoc,
  ids: string[],
  direction: SequenceDirection = "lr",
  maxSteps: number = 10,
): ColorSequenceResult | null {
  const analysis = analyzeDocumentColors(doc);
  if (!analysis.hasAccents) return null;

  const accentItems: CanvasItem[] = [];
  const baseItems: CanvasItem[] = [];
  const idOf = new Map<CanvasItem, string>();

  doc.items.forEach((it, i) => {
    idOf.set(it, ids[i]);
    if (isAccentItem(it, analysis.dominantColor)) {
      accentItems.push(it);
    } else {
      baseItems.push(it);
    }
  });

  if (accentItems.length === 0) return null;

  const rawClusters = clusterCanvasItems(accentItems, { gap: 24, lineAware: true });
  if (rawClusters.length === 0) return null;

  const sorted = sortClusters(rawClusters, direction);

  // If there are too many clusters (e.g. > maxSteps), merge adjacent clusters into balanced steps
  // so the user never gets an unmanageable number of steps!
  const finalClusters: CanvasItem[][] = [];
  if (sorted.length <= maxSteps) {
    for (const c of sorted) finalClusters.push(c.items);
  } else {
    const stepTarget = Math.min(maxSteps, 10);
    const chunkSize = sorted.length / stepTarget;
    for (let s = 0; s < stepTarget; s++) {
      const startIdx = Math.floor(s * chunkSize);
      const endIdx = Math.min(sorted.length, Math.floor((s + 1) * chunkSize));
      const group: CanvasItem[] = [];
      for (let i = startIdx; i < endIdx; i++) {
        group.push(...sorted[i].items);
      }
      if (group.length > 0) finalClusters.push(group);
    }
  }

  const stages = new Map<string, number>();
  const names = new Map<number, string>();

  // Base items stay in Always (0)
  for (const it of baseItems) {
    stages.set(idOf.get(it)!, 0);
  }

  // Accent items assigned to 1..N
  finalClusters.forEach((items, idx) => {
    const stepNum = idx + 1;
    names.set(stepNum, `Step ${stepNum}`);
    for (const it of items) {
      stages.set(idOf.get(it)!, stepNum);
    }
  });

  return {
    stages,
    names,
    stepCount: finalClusters.length,
    accentCount: accentItems.length,
    baseCount: baseItems.length,
  };
}

/**
 * Partition any document into a user-specified target number of balanced presentation steps (e.g. 5 or 6 steps).
 * Clusters strokes into rows/blocks and splits them sequentially top-to-bottom.
 */
export function autoSequenceBySections(
  doc: CanvasDoc,
  ids: string[],
  targetSteps: number = 6,
): { stages: Map<string, number>; names: Map<number, string>; stepCount: number } {
  const idOf = new Map<CanvasItem, string>();
  doc.items.forEach((it, i) => idOf.set(it, ids[i]));

  const valid = doc.items.filter((it) => Number.isFinite(it.bounds.minX) && Number.isFinite(it.bounds.minY));
  if (valid.length === 0) {
    return { stages: new Map(), names: new Map(), stepCount: 0 };
  }

  // Cluster strokes into lines and blocks
  const clusters = clusterCanvasItems(valid, { gap: 32, lineAware: true });
  // Sort top-to-bottom
  const sorted = sortClusters(clusters, "tb");

  const effectiveSteps = Math.max(1, Math.min(targetSteps, sorted.length));
  const stages = new Map<string, number>();
  const names = new Map<number, string>();

  const chunkSize = sorted.length / effectiveSteps;
  for (let s = 0; s < effectiveSteps; s++) {
    const startIdx = Math.floor(s * chunkSize);
    const endIdx = Math.min(sorted.length, Math.floor((s + 1) * chunkSize));
    const stepNum = s + 1;
    names.set(stepNum, `Section ${stepNum}`);
    for (let i = startIdx; i < endIdx; i++) {
      for (const it of sorted[i].items) {
        stages.set(idOf.get(it)!, stepNum);
      }
    }
  }

  return { stages, names, stepCount: effectiveSteps };
}

/**
 * Group document items by line and paragraph blocks, capped at maxSteps (default: 10).
 */
export function autoSequenceByLines(
  doc: CanvasDoc,
  ids: string[],
  maxSteps: number = 10,
): { stages: Map<string, number>; names: Map<number, string>; stepCount: number } {
  const valid = doc.items.filter((it) => Number.isFinite(it.bounds.minX) && Number.isFinite(it.bounds.minY));
  const clusters = clusterCanvasItems(valid, { gap: 24, lineAware: true });
  const sorted = sortClusters(clusters, "tb");

  return autoSequenceBySections(doc, ids, Math.min(maxSteps, Math.max(2, sorted.length)));
}

export interface PageBreak {
  pageIndex: number;
  label: string;
  bounds: Bounds;
}

/**
 * Detect pages in a document:
 * - In an .xnote: reads explicit pages from manifest.pages
 * - In an .xcanvas: groups strokes by natural vertical whitespace gaps (gap >= 72px)
 *   or divides tall canvases by screen height.
 */
export function detectDocumentPages(doc: CanvasDoc): PageBreak[] {
  // Case 1: .xnote document with explicit pages in manifest
  if (doc.pages && doc.pages.length > 0) {
    return doc.pages.map((pg, i) => ({
      pageIndex: i,
      label: `Page ${i + 1}`,
      bounds: pg.bounds,
    }));
  }

  // Case 2: Check if items have page indices (from .xnote item parser)
  const explicitPageIndices = new Set<number>();
  for (const it of doc.items) {
    if (typeof it.page === "number") explicitPageIndices.add(it.page);
  }
  if (explicitPageIndices.size > 1) {
    const sortedPageNums = [...explicitPageIndices].sort((a, b) => a - b);
    return sortedPageNums.map((pNum, i) => {
      let b = emptyBounds();
      for (const it of doc.items) {
        if (it.page === pNum) b = unionBounds(b, it.bounds);
      }
      return {
        pageIndex: i,
        label: `Page ${i + 1}`,
        bounds: b,
      };
    });
  }

  // Case 3: Infinite canvas .xcanvas
  const valid = doc.items.filter((it) => Number.isFinite(it.bounds.minX) && Number.isFinite(it.bounds.minY));
  if (valid.length === 0) {
    return [{ pageIndex: 0, label: "Page 1", bounds: doc.bounds }];
  }

  // Sort items by vertical position
  const sorted = [...valid].sort((a, b) => a.bounds.minY - b.bounds.minY);

  // Group items separated by significant vertical gaps (gap >= 72px)
  const GAP_THRESHOLD = 72;
  const groups: CanvasItem[][] = [];
  let curGroup: CanvasItem[] = [sorted[0]];
  let curMaxY = sorted[0].bounds.maxY;

  for (let i = 1; i < sorted.length; i++) {
    const it = sorted[i];
    if (it.bounds.minY - curMaxY >= GAP_THRESHOLD) {
      groups.push(curGroup);
      curGroup = [it];
      curMaxY = it.bounds.maxY;
    } else {
      curGroup.push(it);
      curMaxY = Math.max(curMaxY, it.bounds.maxY);
    }
  }
  if (curGroup.length > 0) groups.push(curGroup);

  if (groups.length > 1) {
    return groups.map((grp, i) => {
      let b = emptyBounds();
      for (const it of grp) b = unionBounds(b, it.bounds);
      return {
        pageIndex: i,
        label: `Page ${i + 1}`,
        bounds: b,
      };
    });
  }

  // Fallback: If vertical height is large, divide into standard screen heights
  const totalH = doc.bounds.maxY - doc.bounds.minY;
  const totalW = Math.max(1, doc.bounds.maxX - doc.bounds.minX);
  const targetPageH = Math.max(800, totalW * 1.33);

  if (totalH > targetPageH * 1.4) {
    const count = Math.max(2, Math.ceil(totalH / targetPageH));
    const h = totalH / count;
    const pages: PageBreak[] = [];
    for (let i = 0; i < count; i++) {
      pages.push({
        pageIndex: i,
        label: `Page ${i + 1}`,
        bounds: {
          minX: doc.bounds.minX,
          minY: doc.bounds.minY + i * h,
          maxX: doc.bounds.maxX,
          maxY: doc.bounds.minY + (i + 1) * h,
        },
      });
    }
    return pages;
  }

  return [{ pageIndex: 0, label: "Page 1", bounds: doc.bounds }];
}

export interface PageSequenceResult {
  stages: Map<string, number>;
  names: Map<number, string>;
  stepCount: number;
  pageCount: number;
}

/**
 * Assign steps strictly page by page:
 * - Each page of the notebook or visual section becomes a presentation step.
 * - If keepFirstPageAlways is true, Page 1 is in Always (step 0), Pages 2..N are steps 1..N-1.
 * - Otherwise (default), Page 1 = Step 1, Page 2 = Step 2, etc.
 */
export function autoSequenceByPages(
  doc: CanvasDoc,
  ids: string[],
  options: { keepFirstPageAlways?: boolean } = {},
): PageSequenceResult {
  const keepFirstPageAlways = options.keepFirstPageAlways ?? false;
  const pages = detectDocumentPages(doc);
  const pageCount = pages.length;

  const idOf = new Map<CanvasItem, string>();
  doc.items.forEach((it, i) => idOf.set(it, ids[i]));

  const stages = new Map<string, number>();
  const names = new Map<number, string>();

  // Determine item's page
  const getPageIndex = (it: CanvasItem): number => {
    if (typeof it.page === "number" && it.page >= 0 && it.page < pageCount) {
      return it.page;
    }
    const cy = (it.bounds.minY + it.bounds.maxY) / 2;
    for (let i = 0; i < pages.length; i++) {
      const b = pages[i].bounds;
      if (cy >= b.minY - 10 && cy <= b.maxY + 10) return i;
    }
    let closest = 0;
    let minDist = Infinity;
    for (let i = 0; i < pages.length; i++) {
      const midY = (pages[i].bounds.minY + pages[i].bounds.maxY) / 2;
      const d = Math.abs(cy - midY);
      if (d < minDist) {
        minDist = d;
        closest = i;
      }
    }
    return closest;
  };

  if (keepFirstPageAlways && pageCount > 1) {
    for (const it of doc.items) {
      const pIdx = getPageIndex(it);
      stages.set(idOf.get(it)!, pIdx === 0 ? 0 : pIdx);
    }
    for (let i = 1; i < pageCount; i++) {
      names.set(i, `Page ${i + 1}`);
    }
    return { stages, names, stepCount: pageCount - 1, pageCount };
  } else {
    for (const it of doc.items) {
      const pIdx = getPageIndex(it);
      stages.set(idOf.get(it)!, pIdx + 1);
    }
    for (let i = 0; i < pageCount; i++) {
      names.set(i + 1, `Page ${i + 1}`);
    }
    return { stages, names, stepCount: pageCount, pageCount };
  }
}

/**
 * Reset all document strokes back to Step 0 (Always visible from start).
 */
export function resetAllStepsToAlways(ids: string[]): Map<string, number> {
  const stages = new Map<string, number>();
  for (const id of ids) stages.set(id, 0);
  return stages;
}
