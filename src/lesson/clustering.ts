import type { Bounds, CanvasDoc, CanvasItem, Rgba, StrokeItem } from "../format/xcanvas";
import { insertStepWithItems } from "./reveal";

export { insertStepWithItems };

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
  const heightA = Math.max(1, a.maxY - a.minY);
  const heightB = Math.max(1, b.maxY - b.minY);
  const overlapX = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  const isSmallGlyph = Math.min(widthA, widthB) <= 64 && Math.max(heightA, heightB) <= 48;
  if (isSmallGlyph && overlapX >= 0.25 * Math.min(widthA, widthB) && dy <= Math.max(gap, 28)) {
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
 * Checks whether an item is a horizontal divider stroke (e.g. underline, section rule).
 */
export function isDividerStroke(it: CanvasItem, contentWidth: number = 0): boolean {
  if (it.kind !== "stroke") return false;
  const w = it.bounds.maxX - it.bounds.minX;
  const h = Math.max(1, it.bounds.maxY - it.bounds.minY);
  const aspect = w / h;
  const meetsWidth = w >= 120 || (contentWidth > 0 && w >= contentWidth * 0.28);
  return aspect >= 4.5 && h <= 36 && meetsWidth;
}

/**
 * Extracts sample timestamp boundaries from stroke data if recorded by the pen engine.
 */
export function extractStrokeTimes(it: CanvasItem): { start: number; end: number } | null {
  if (it.kind !== "stroke") return null;
  const raw = it.raw as { samples?: unknown };
  if (!raw || !Array.isArray(raw.samples) || raw.samples.length === 0) return null;
  const samples = raw.samples as number[][];
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (Array.isArray(first) && Array.isArray(last) && typeof first[3] === "number" && typeof last[3] === "number") {
    if (first[3] > 0 || last[3] > 0) {
      return { start: Math.min(first[3], last[3]), end: Math.max(first[3], last[3]) };
    }
  }
  return null;
}

export function extractItemsTimeRange(items: CanvasItem[]): { start: number; end: number } | null {
  let minT = Infinity;
  let maxT = -Infinity;
  for (const it of items) {
    const t = extractStrokeTimes(it);
    if (t) {
      if (t.start < minT) minT = t.start;
      if (t.end > maxT) maxT = t.end;
    }
  }
  return Number.isFinite(minT) && Number.isFinite(maxT) ? { start: minT, end: maxT } : null;
}

export function computeMedian(arr: number[]): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 !== 0) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface StructuralLine {
  items: CanvasItem[];
  bounds: Bounds;
  firstIndex: number;
  hasDivider: boolean;
  timeRange: { start: number; end: number } | null;
}

/**
 * Analyzes note layout without AI using horizontal projection profiles and
 * proximity grouping to detect coherent lines of writing, headings, and dividers.
 */
export function detectStructuralLines(items: CanvasItem[]): StructuralLine[] {
  const valid = items.filter((it) => Number.isFinite(it.bounds.minX) && Number.isFinite(it.bounds.minY));
  if (valid.length === 0) return [];

  let minX = Infinity;
  let maxX = -Infinity;
  for (const it of valid) {
    if (it.bounds.minX < minX) minX = it.bounds.minX;
    if (it.bounds.maxX > maxX) maxX = it.bounds.maxX;
  }
  const contentWidth = Math.max(1, maxX - minX);

  const clusters = clusterCanvasItems(valid, { gap: 12, lineAware: true, containment: true });
  const sortedClusters = sortClusters(clusters, "tb");

  if (sortedClusters.length <= 1) {
    if (sortedClusters.length === 0) return [];
    const c = sortedClusters[0];
    const isDiv = c.items.some((it) => isDividerStroke(it, contentWidth));
    return [{
      items: c.items,
      bounds: c.bounds,
      firstIndex: c.firstIndex,
      hasDivider: isDiv,
      timeRange: extractItemsTimeRange(c.items),
    }];
  }

  const lines: StructuralLine[] = [];
  let curClusters: ItemCluster[] = [sortedClusters[0]];
  let curBounds: Bounds = { ...sortedClusters[0].bounds };

  for (let i = 1; i < sortedClusters.length; i++) {
    const cl = sortedClusters[i];
    const clH = Math.max(1, cl.bounds.maxY - cl.bounds.minY);
    const lineH = Math.max(1, curBounds.maxY - curBounds.minY);
    const midYLine = (curBounds.minY + curBounds.maxY) / 2;
    const midYCl = (cl.bounds.minY + cl.bounds.maxY) / 2;

    const overlapY = Math.abs(midYLine - midYCl) <= Math.max(18, Math.min(lineH, clH) * 0.7);
    const isCurDiv = curClusters.some((c) => c.items.some((it) => isDividerStroke(it, contentWidth)));
    const isNewDiv = cl.items.some((it) => isDividerStroke(it, contentWidth));

    if (overlapY && !isCurDiv && !isNewDiv) {
      curClusters.push(cl);
      curBounds = unionBounds(curBounds, cl.bounds);
    } else {
      const allItems = curClusters.flatMap((c) => c.items);
      const minIdx = Math.min(...curClusters.map((c) => c.firstIndex));
      lines.push({
        items: allItems,
        bounds: curBounds,
        firstIndex: minIdx,
        hasDivider: isCurDiv,
        timeRange: extractItemsTimeRange(allItems),
      });
      curClusters = [cl];
      curBounds = { ...cl.bounds };
    }
  }

  if (curClusters.length > 0) {
    const allItems = curClusters.flatMap((c) => c.items);
    const minIdx = Math.min(...curClusters.map((c) => c.firstIndex));
    const isDiv = curClusters.some((c) => c.items.some((it) => isDividerStroke(it, contentWidth)));
    lines.push({
      items: allItems,
      bounds: curBounds,
      firstIndex: minIdx,
      hasDivider: isDiv,
      timeRange: extractItemsTimeRange(allItems),
    });
  }

  return lines;
}

/**
 * Optimally partitions structural lines into balanced presentation steps using
 * 1D Dynamic Programming, preferring cuts at natural whitespace valleys,
 * divider lines, and temporal pauses over cutting cohesive text lines.
 */
export function partitionLinesIntoSteps(
  lines: StructuralLine[],
  targetSteps: number,
): CanvasItem[][] {
  const n = lines.length;
  if (n === 0) return [];
  const k = Math.max(1, Math.min(targetSteps, n));
  if (k === 1) {
    return [lines.flatMap((l) => l.items)];
  }
  if (k >= n) {
    return lines.map((l) => l.items);
  }

  const heights = lines.map((l) => Math.max(14, l.bounds.maxY - l.bounds.minY));
  const medianHeight = computeMedian(heights) || 24;

  const rawGaps: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    rawGaps.push(Math.max(0, lines[i + 1].bounds.minY - lines[i].bounds.maxY));
  }
  const medianGap = computeMedian(rawGaps.filter((g) => g > 0)) || 16;

  // Score semantic boundaries between adjacent lines
  const boundaryScores: number[] = new Array(n - 1).fill(0);
  for (let i = 0; i < n - 1; i++) {
    let score = 0;
    const gap = rawGaps[i];

    // Whitespace gap / Paragraph break
    if (gap >= 2.5 * medianHeight) {
      score += 50;
    } else if (gap >= 1.3 * medianHeight) {
      score += 25;
    } else if (gap > medianGap * 1.6) {
      score += 15;
    }

    // Divider rule
    if (lines[i].hasDivider || lines[i + 1].hasDivider) {
      score += 90;
    }

    // Temporal pause (inter-stroke latency)
    const tEndPrev = lines[i].timeRange?.end;
    const tStartNext = lines[i + 1].timeRange?.start;
    if (typeof tEndPrev === "number" && typeof tStartNext === "number") {
      const dt = (tStartNext - tEndPrev) / 1000;
      if (dt >= 3.0) score += 35;
      else if (dt >= 1.5) score += 20;
      else if (dt >= 0.75) score += 10;
    }

    // Indentation shift
    const marginPrev = lines[i].bounds.minX;
    const marginNext = lines[i + 1].bounds.minX;
    if (marginPrev > marginNext + 1.8 * medianHeight) {
      score += 15;
    }

    boundaryScores[i] = score;
  }

  const weights = lines.map((l) => Math.max(1, l.items.length));
  const prefixWeights = new Array(n + 1).fill(0);
  for (let i = 0; i < n; i++) {
    prefixWeights[i + 1] = prefixWeights[i] + weights[i];
  }
  const totalWeight = prefixWeights[n];
  const idealStepWeight = totalWeight / k;

  const cost = (i: number, j: number): number => {
    const w = prefixWeights[j] - prefixWeights[i];
    const diff = w - idealStepWeight;
    const balancePenalty = (diff * diff) / (idealStepWeight + 1);
    const cutBonus = j < n ? boundaryScores[j - 1] * 0.4 : 0;
    return balancePenalty - cutBonus;
  };

  const dp: number[][] = Array.from({ length: k + 1 }, () => new Array(n + 1).fill(Infinity));
  const parent: number[][] = Array.from({ length: k + 1 }, () => new Array(n + 1).fill(0));

  for (let j = 1; j <= n; j++) {
    dp[1][j] = cost(0, j);
  }

  for (let s = 2; s <= k; s++) {
    for (let j = s; j <= n; j++) {
      for (let i = s - 1; i < j; i++) {
        const val = dp[s - 1][i] + cost(i, j);
        if (val < dp[s][j]) {
          dp[s][j] = val;
          parent[s][j] = i;
        }
      }
    }
  }

  const cuts: number[] = new Array(k + 1);
  cuts[k] = n;
  let curJ = n;
  for (let s = k; s >= 2; s--) {
    const prevJ = parent[s][curJ];
    cuts[s - 1] = prevJ;
    curJ = prevJ;
  }
  cuts[0] = 0;

  const result: CanvasItem[][] = [];
  for (let s = 0; s < k; s++) {
    const start = cuts[s];
    const end = cuts[s + 1];
    const stepItems: CanvasItem[] = [];
    for (let l = start; l < end; l++) {
      stepItems.push(...lines[l].items);
    }
    if (stepItems.length > 0) {
      result.push(stepItems);
    }
  }

  return result;
}

/**
 * Partition any document into a user-specified target number of balanced presentation steps (e.g. 5 or 6 steps).
 * Uses structural layout analysis and dynamic programming to preserve cohesive lines, formulas, and paragraphs.
 */
export function autoSequenceBySections(
  doc: CanvasDoc,
  ids: string[],
  targetSteps: number = 6,
): { stages: Map<string, number>; names: Map<number, string>; stepCount: number; lineCount: number } {
  const idOf = new Map<CanvasItem, string>();
  doc.items.forEach((it, i) => idOf.set(it, ids[i]));

  const valid = doc.items.filter((it) => Number.isFinite(it.bounds.minX) && Number.isFinite(it.bounds.minY));
  if (valid.length === 0) {
    return { stages: new Map(), names: new Map(), stepCount: 0, lineCount: 0 };
  }

  const lines = detectStructuralLines(valid);
  if (lines.length === 0) {
    return { stages: new Map(), names: new Map(), stepCount: 0, lineCount: 0 };
  }

  const effectiveSteps = Math.max(1, Math.min(targetSteps, lines.length));
  const stepGroups = partitionLinesIntoSteps(lines, effectiveSteps);

  const stages = new Map<string, number>();
  const names = new Map<number, string>();

  stepGroups.forEach((items, idx) => {
    const stepNum = idx + 1;
    // Leave step names unlabelled by default so unwanted "Section N" labels are not created
    for (const it of items) {
      stages.set(idOf.get(it)!, stepNum);
    }
  });

  return { stages, names, stepCount: stepGroups.length, lineCount: lines.length };
}

/**
 * Group document items by line and paragraph blocks, capped at maxSteps (default: 10).
 */
export function autoSequenceByLines(
  doc: CanvasDoc,
  ids: string[],
  maxSteps: number = 10,
): { stages: Map<string, number>; names: Map<number, string>; stepCount: number } {
  return autoSequenceBySections(doc, ids, maxSteps);
}

export interface PageBreak {
  pageIndex: number;
  label: string;
  bounds: Bounds;
}

/**
 * Resolves which page an item belongs to given detected page boundaries.
 */
export function resolveItemPageIndex(it: CanvasItem, pages: PageBreak[]): number {
  if (pages.length <= 1) return 0;
  if (typeof it.page === "number" && it.page >= 0 && it.page < pages.length) {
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

  if (keepFirstPageAlways && pageCount > 1) {
    for (const it of doc.items) {
      const pIdx = resolveItemPageIndex(it, pages);
      stages.set(idOf.get(it)!, pIdx === 0 ? 0 : pIdx);
    }
    // Leave step names unlabelled by default so unwanted "Page N" labels are not created
    return { stages, names, stepCount: pageCount - 1, pageCount };
  } else {
    for (const it of doc.items) {
      const pIdx = resolveItemPageIndex(it, pages);
      stages.set(idOf.get(it)!, pIdx + 1);
    }
    // Leave step names unlabelled by default so unwanted "Page N" labels are not created
    return { stages, names, stepCount: pageCount, pageCount };
  }
}

export interface PageAndAccentsOptions {
  /** Keep Page 1's base ink visible from the start in Always (step 0). Default: false. */
  keepFirstPageAlways?: boolean;
  /** Maximum number of accent sub-steps per page (default: 2). */
  maxAccentsPerPage?: number;
  /** Spatial sequencing direction for accent clusters within a page (default: "tb"). */
  direction?: SequenceDirection;
}

export interface PageAndAccentsResult {
  stages: Map<string, number>;
  names: Map<number, string>;
  stepCount: number;
  pageCount: number;
  accentCount: number;
  baseCount: number;
}

/**
 * Hybrid Option A: "Page + Accent Notes"
 * Sequences by page, but within each page reveals the base structure first,
 * then brings in accent annotations / highlighters as sub-steps.
 */
export function autoSequenceByPageAndAccents(
  doc: CanvasDoc,
  ids: string[],
  options: PageAndAccentsOptions = {},
): PageAndAccentsResult {
  const keepFirstPageAlways = options.keepFirstPageAlways ?? false;
  const maxAccentsPerPage = Math.max(1, Math.min(5, options.maxAccentsPerPage ?? 2));
  const direction = options.direction ?? "tb";

  const pages = detectDocumentPages(doc);
  const pageCount = pages.length;
  const analysis = analyzeDocumentColors(doc);

  const idOf = new Map<CanvasItem, string>();
  doc.items.forEach((it, i) => idOf.set(it, ids[i]));

  const pageItems: CanvasItem[][] = Array.from({ length: pageCount }, () => []);
  for (const it of doc.items) {
    const pIdx = resolveItemPageIndex(it, pages);
    pageItems[pIdx].push(it);
  }

  const stages = new Map<string, number>();
  const names = new Map<number, string>();
  let currentStep = 0;
  let totalAccentCount = 0;
  let totalBaseCount = 0;

  for (let pIdx = 0; pIdx < pageCount; pIdx++) {
    const items = pageItems[pIdx];
    if (items.length === 0) continue;

    const baseItems: CanvasItem[] = [];
    const accentItems: CanvasItem[] = [];

    for (const it of items) {
      if (isAccentItem(it, analysis.dominantColor)) {
        accentItems.push(it);
      } else {
        baseItems.push(it);
      }
    }

    totalBaseCount += baseItems.length;
    totalAccentCount += accentItems.length;
    const pageNum = pIdx + 1;

    // Page 1 with keepFirstPageAlways
    if (keepFirstPageAlways && pIdx === 0) {
      for (const it of baseItems) {
        stages.set(idOf.get(it)!, 0);
      }

      if (accentItems.length > 0) {
        const rawClusters = clusterCanvasItems(accentItems, { gap: 24, lineAware: true });
        const sorted = sortClusters(rawClusters, direction);
        const k = Math.min(maxAccentsPerPage, sorted.length);

        if (k <= 1) {
          currentStep++;
          names.set(currentStep, `Page ${pageNum}: Annotations`);
          for (const it of accentItems) {
            stages.set(idOf.get(it)!, currentStep);
          }
        } else {
          const chunkSize = sorted.length / k;
          for (let s = 0; s < k; s++) {
            const startIdx = Math.floor(s * chunkSize);
            const endIdx = Math.min(sorted.length, Math.floor((s + 1) * chunkSize));
            currentStep++;
            names.set(currentStep, `Page ${pageNum}: Annotations ${s + 1}`);
            for (let i = startIdx; i < endIdx; i++) {
              for (const it of sorted[i].items) {
                stages.set(idOf.get(it)!, currentStep);
              }
            }
          }
        }
      }
      continue;
    }

    // Normal page processing:
    // 1. Base content step
    if (baseItems.length > 0) {
      currentStep++;
      const baseLabel = accentItems.length > 0 ? `Page ${pageNum}: Base` : `Page ${pageNum}`;
      names.set(currentStep, baseLabel);
      for (const it of baseItems) {
        stages.set(idOf.get(it)!, currentStep);
      }
    }

    // 2. Accent content step(s)
    if (accentItems.length > 0) {
      const rawClusters = clusterCanvasItems(accentItems, { gap: 24, lineAware: true });
      const sorted = sortClusters(rawClusters, direction);

      if (baseItems.length === 0) {
        // Page only has accents
        currentStep++;
        names.set(currentStep, `Page ${pageNum}`);
        for (const it of accentItems) {
          stages.set(idOf.get(it)!, currentStep);
        }
      } else {
        const k = Math.min(maxAccentsPerPage, sorted.length);
        if (k <= 1) {
          currentStep++;
          names.set(currentStep, `Page ${pageNum}: Annotations`);
          for (const it of accentItems) {
            stages.set(idOf.get(it)!, currentStep);
          }
        } else {
          const chunkSize = sorted.length / k;
          for (let s = 0; s < k; s++) {
            const startIdx = Math.floor(s * chunkSize);
            const endIdx = Math.min(sorted.length, Math.floor((s + 1) * chunkSize));
            currentStep++;
            names.set(currentStep, `Page ${pageNum}: Annotations ${s + 1}`);
            for (let i = startIdx; i < endIdx; i++) {
              for (const it of sorted[i].items) {
                stages.set(idOf.get(it)!, currentStep);
              }
            }
          }
        }
      }
    }
  }

  return {
    stages,
    names,
    stepCount: currentStep,
    pageCount,
    accentCount: totalAccentCount,
    baseCount: totalBaseCount,
  };
}

export interface PageSectionsOptions {
  /** Number of vertical sections per page (2 = Top/Bottom, 3 = Top/Mid/Bottom). Default: 2. */
  sectionsPerPage?: number;
  /** Keep Page 1 (Top) visible from start in Always (step 0). Default: false. */
  keepFirstPageAlways?: boolean;
  /** Minimum strokes required on a page to divide it into multiple sections (default: 4). */
  minStrokesToSplit?: number;
}

export interface PageSectionsResult {
  stages: Map<string, number>;
  names: Map<number, string>;
  stepCount: number;
  pageCount: number;
}

/**
 * Hybrid Option B: "Page + Progressive Sections"
 * Divides each page of a document vertically into progressive presentation chunks
 * (e.g. Top / Bottom or Top / Middle / Bottom) for smooth, bite-sized pacing.
 */
export function autoSequenceByPageSections(
  doc: CanvasDoc,
  ids: string[],
  options: PageSectionsOptions = {},
): PageSectionsResult {
  const sectionsPerPage = Math.max(2, Math.min(4, options.sectionsPerPage ?? 2));
  const keepFirstPageAlways = options.keepFirstPageAlways ?? false;
  const minStrokes = options.minStrokesToSplit ?? 4;

  const pages = detectDocumentPages(doc);
  const pageCount = pages.length;

  const idOf = new Map<CanvasItem, string>();
  doc.items.forEach((it, i) => idOf.set(it, ids[i]));

  const pageItems: CanvasItem[][] = Array.from({ length: pageCount }, () => []);
  for (const it of doc.items) {
    const pIdx = resolveItemPageIndex(it, pages);
    pageItems[pIdx].push(it);
  }

  const stages = new Map<string, number>();
  const names = new Map<number, string>();
  let currentStep = 0;

  for (let pIdx = 0; pIdx < pageCount; pIdx++) {
    const items = pageItems[pIdx];
    if (items.length === 0) continue;
    const pageNum = pIdx + 1;

    const spanY =
      items.reduce((max, it) => Math.max(max, it.bounds.maxY), -Infinity) -
      items.reduce((min, it) => Math.min(min, it.bounds.minY), Infinity);

    if (items.length < minStrokes || spanY < 80) {
      if (keepFirstPageAlways && pIdx === 0) {
        for (const it of items) stages.set(idOf.get(it)!, 0);
      } else {
        currentStep++;
        names.set(currentStep, `Page ${pageNum}`);
        for (const it of items) stages.set(idOf.get(it)!, currentStep);
      }
      continue;
    }

    const lines = detectStructuralLines(items);
    const k = Math.min(sectionsPerPage, lines.length);

    if (k <= 1) {
      if (keepFirstPageAlways && pIdx === 0) {
        for (const it of items) stages.set(idOf.get(it)!, 0);
      } else {
        currentStep++;
        names.set(currentStep, `Page ${pageNum}`);
        for (const it of items) stages.set(idOf.get(it)!, currentStep);
      }
      continue;
    }

    const stepGroups = partitionLinesIntoSteps(lines, k);
    stepGroups.forEach((chunkItems, s) => {
      let sectionLabel: string;
      if (k === 2) {
        sectionLabel = s === 0 ? `Page ${pageNum} (Top)` : `Page ${pageNum} (Bottom)`;
      } else if (k === 3) {
        sectionLabel =
          s === 0
            ? `Page ${pageNum} (Top)`
            : s === 1
            ? `Page ${pageNum} (Middle)`
            : `Page ${pageNum} (Bottom)`;
      } else {
        sectionLabel = `Page ${pageNum} (Part ${s + 1})`;
      }

      if (keepFirstPageAlways && pIdx === 0 && s === 0) {
        for (const it of chunkItems) stages.set(idOf.get(it)!, 0);
      } else {
        currentStep++;
        names.set(currentStep, sectionLabel);
        for (const it of chunkItems) stages.set(idOf.get(it)!, currentStep);
      }
    });
  }

  return {
    stages,
    names,
    stepCount: currentStep,
    pageCount,
  };
}

/**
 * Reset all document strokes back to Step 0 (Always visible from start).
 */
export function resetAllStepsToAlways(ids: string[]): Map<string, number> {
  const stages = new Map<string, number>();
  for (const id of ids) stages.set(id, 0);
  return stages;
}
