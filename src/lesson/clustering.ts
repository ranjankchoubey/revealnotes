import type { Bounds, CanvasDoc, CanvasItem } from "../format/xcanvas";

export interface ClusterOptions {
  /**
   * Maximum distance in content pixels between stroke bounding boxes to merge them
   * into the same cluster (default: 16).
   */
  gap?: number;
  /**
   * Whether to merge inner items enclosed within an outer bounding box
   * (e.g. number written inside an array cell box). Default: true.
   */
  containment?: boolean;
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
function boxesClose(a: Bounds, b: Bounds, gap: number): boolean {
  const dx = Math.max(0, Math.max(a.minX, b.minX) - Math.min(a.maxX, b.maxX));
  const dy = Math.max(0, Math.max(a.minY, b.minY) - Math.min(a.maxY, b.maxY));

  // Overlap or touch at corners / edges
  if (dx === 0 && dy === 0) return true;

  // Euclidean distance between boxes within gap threshold
  if (Math.hypot(dx, dy) <= gap) return true;

  // Check for vertically stacked elements of the same glyph/token (like '=' sign or colon):
  const widthA = Math.max(1, a.maxX - a.minX);
  const widthB = Math.max(1, b.maxX - b.minX);
  const overlapX = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  if (overlapX >= 0.3 * Math.min(widthA, widthB) && dy <= Math.max(gap, 24)) {
    return true;
  }

  return false;
}

/**
 * Cluster a list of canvas items into cohesive units (e.g. multi-stroke characters,
 * multi-stroke rectangles, and items contained inside enclosing shapes).
 */
export function clusterCanvasItems(items: CanvasItem[], options: ClusterOptions = {}): ItemCluster[] {
  const gap = options.gap ?? 16;
  const containment = options.containment ?? true;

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
      if (boxesClose(valid[i].bounds, valid[j].bounds, gap)) {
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
      if (Math.abs(dy) > 12) return dy;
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
    const rowGap = Math.max(heightA, heightB) * 0.6;

    if (Math.abs(midYA - midYB) > rowGap) {
      return a.bounds.minY - b.bounds.minY;
    }
    return a.bounds.minX - b.bounds.minX;
  });
}

/**
 * Determines whether a canvas item is an accent annotation stroke (e.g. red, bright blue,
 * green, orange, or highlighter) as opposed to base structure ink (black/dark grey).
 */
export function isAccentItem(it: CanvasItem): boolean {
  if (it.kind !== "stroke") return false;
  if (it.tool === "highlighter") return true;

  const [r, g, b, a] = it.color;
  if (a < 30) return false;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;

  // Base inks: dark neutrals (black, dark pencil, off-black)
  if (chroma < 35 && max < 85) return false;

  // Base inks: light neutrals on dark paper (white/light grey)
  if (chroma < 25 && min > 180) return false;

  // Medium neutral greys
  if (chroma < 30) return false;

  return true;
}

export interface ColorSequenceResult {
  stages: Map<string, number>;
  stepCount: number;
  accentCount: number;
  baseCount: number;
}

/**
 * Automatically partition document items by ink color:
 * - Base ink (black/dark grey) & shapes -> Step 0 (Always visible)
 * - Accent ink (red, blue, green, highlighter) -> Clustered and sequenced into Steps 1..N
 */
export function autoSequenceByColor(
  doc: CanvasDoc,
  ids: string[],
  direction: SequenceDirection = "lr",
): ColorSequenceResult | null {
  const accentItems: CanvasItem[] = [];
  const baseItems: CanvasItem[] = [];
  const idOf = new Map<CanvasItem, string>();

  doc.items.forEach((it, i) => {
    idOf.set(it, ids[i]);
    if (isAccentItem(it)) {
      accentItems.push(it);
    } else {
      baseItems.push(it);
    }
  });

  if (accentItems.length === 0) return null;

  const clusters = clusterCanvasItems(accentItems);
  if (clusters.length === 0) return null;

  const sorted = sortClusters(clusters, direction);
  const stages = new Map<string, number>();

  // Base items stay at step 0 (always visible)
  for (const it of baseItems) {
    stages.set(idOf.get(it)!, 0);
  }

  // Accent clusters get assigned to sequential steps 1..N
  sorted.forEach((cluster, idx) => {
    const stepNum = idx + 1;
    for (const it of cluster.items) {
      stages.set(idOf.get(it)!, stepNum);
    }
  });

  return {
    stages,
    stepCount: sorted.length,
    accentCount: accentItems.length,
    baseCount: baseItems.length,
  };
}
