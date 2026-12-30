/**
 * What the studio and the presenter draw: the document's items in z-order, then the lesson's own ink, with a
 * spatial index for drawing and picking. When only the lesson's ink changes, the document part (items and grid)
 * is reused, and ink strokes that did not move are kept by identity so the renderer redraws only what changed.
 */
import type { Rgba } from "../core/color";
import { emptyBounds, isEmptyBounds, unionInto, type Bounds, type Point } from "../core/geometry";
import { decodeStroke } from "../format/decode";
import type { Background, Pattern, XDocument, XItem, XPage } from "../format/types";
import type { BackgroundChoice, ItemKey, OverlayInk } from "../lesson/model";
import { buildGrid, type GridIndex } from "./grid";
import { pickAt, ringMembers } from "./hit";

/** A document and a lesson's ink, ready to draw and to pick from. */
export interface DocScene {
  readonly doc: XDocument;
  /** Document items, then lesson ink; item.index equals its position. */
  readonly items: readonly XItem[];
  /** Item keys in the same order (lesson ink: its id). */
  readonly keys: readonly ItemKey[];
  /** How many of [items] come from the document; the rest are lesson ink. */
  readonly docCount: number;
  readonly overlay: readonly OverlayInk[];
  readonly backdrop: Pick<XDocument, "background" | "pages">;
  readonly paper: Rgba;
  /** Colour around a note's pages; null = the Studio's grey desk, which shows where pages end. */
  readonly desk: Rgba | null;
  /** Everything drawn, pages included. */
  readonly bounds: Bounds;
  /** Positions of items whose bounds meet [b], ascending. */
  query(b: Bounds): readonly number[];
  /** Topmost item under (x, y) within [tol] document px, or -1. */
  pick(x: number, y: number, tol: number, visible?: (i: number) => boolean): number;
  /** Items the closed [ring] touches or surrounds, ascending. */
  inRing(ring: readonly Point[], visible?: (i: number) => boolean): number[];
}

const docGrids = new WeakMap<XDocument, GridIndex>();

function docGrid(doc: XDocument): GridIndex {
  let g = docGrids.get(doc);
  if (!g) docGrids.set(doc, (g = buildGrid(doc.items)));
  return g;
}

/** A stand-in that keeps positions aligned when a stored stroke cannot be read: never drawn or picked. */
function brokenInk(ink: OverlayInk, index: number): XItem {
  return {
    kind: "placeholder",
    rawKind: "stroke",
    key: ink.id,
    index,
    sourceIndex: -1,
    page: ink.page,
    raw: ink.raw,
    bounds: emptyBounds(),
  };
}

/** Lesson ink as a drawable stroke; on a note's page its samples are page-local. */
function inkItem(doc: XDocument, ink: OverlayInk, index: number): XItem {
  const page = ink.page !== null ? doc.pages?.[ink.page] : undefined;
  const at = {
    key: ink.id,
    index,
    sourceIndex: -1,
    page: page ? ink.page : null,
    dx: page?.bounds.minX ?? 0,
    dy: page?.bounds.minY ?? 0,
  };
  try {
    return decodeStroke(ink.raw, at);
  } catch {
    return brokenInk(ink, index);
  }
}

/** What the paper looks like: its colour and the ruling the lesson chose. */
export interface SceneLook {
  readonly paper: Rgba;
  readonly background: BackgroundChoice;
  /** Paper all around a note's pages too, so no grey shows beside them (presenting). */
  readonly seamless?: boolean;
}

type Backdrop = Pick<XDocument, "background" | "pages">;

const PATTERN_OF: Record<BackgroundChoice, Pattern> = { dots: "dots", grid: "grid", lines: "lines", plain: "none" };
const backdrops = new WeakMap<XDocument, Map<BackgroundChoice, Backdrop>>();

/**
 * The document's paper with the lesson's ruling instead of its own, keeping its spacing and colour (pages that
 * show a PDF page keep it as it is). The same object for the same document and choice.
 */
export function backdropFor(doc: XDocument, choice: BackgroundChoice): Backdrop {
  let byChoice = backdrops.get(doc);
  if (!byChoice) backdrops.set(doc, (byChoice = new Map<BackgroundChoice, Backdrop>()));
  const had = byChoice.get(choice);
  if (had) return had;
  const pattern = PATTERN_OF[choice];
  const background: Background = { ...doc.background, pattern };
  const keep = (pg: XPage) => pg.pdfPage !== null || pg.pattern === pattern;
  const pages = doc.pages ? doc.pages.map((pg): XPage => (keep(pg) ? pg : { ...pg, pattern })) : null;
  const out: Backdrop = { background, pages };
  byChoice.set(choice, out);
  return out;
}

/**
 * The scene for [doc] with the lesson's [overlay] ink on [look]'s paper. Passing the previous scene of the same
 * document reuses its ink strokes that did not change.
 */
export function buildScene(
  doc: XDocument,
  overlay: readonly OverlayInk[],
  look: SceneLook,
  prev?: DocScene | null,
): DocScene {
  const docCount = doc.items.length;
  const reuse = prev && prev.doc === doc ? prev : null;
  const old = new Map<OverlayInk, XItem>();
  if (reuse) reuse.overlay.forEach((ink, i) => old.set(ink, reuse.items[docCount + i]));

  const inkItems = overlay.map((ink, i) => {
    const index = docCount + i;
    const had = old.get(ink);
    return had && had.index === index ? had : inkItem(doc, ink, index);
  });
  const items: XItem[] = docCount ? [...doc.items, ...inkItems] : inkItems;
  const keys =
    reuse && reuse.overlay === overlay ? reuse.keys : [...doc.items.map((it) => it.key), ...overlay.map((o) => o.id)];

  const grid = docGrid(doc);
  const inkGrid = inkItems.length ? buildGrid(inkItems.map((it, i) => ({ ...it, index: i }))) : null;
  const bounds = { ...doc.bounds };
  for (const it of inkItems) if (!isEmptyBounds(it.bounds)) unionInto(bounds, it.bounds);

  // Both grids answer in ascending order, and every ink position comes after every document position.
  const query = (b: Bounds): number[] => {
    const hits = grid.query(b);
    if (inkGrid) for (const i of inkGrid.query(b)) hits.push(docCount + i);
    return hits;
  };

  return {
    doc,
    items,
    keys,
    docCount,
    overlay,
    backdrop: backdropFor(doc, look.background),
    paper: look.paper,
    desk: look.seamless ? look.paper : null,
    bounds,
    query,
    pick(x, y, tol, visible) {
      const near = query({ minX: x - tol, minY: y - tol, maxX: x + tol, maxY: y + tol });
      const seen = visible ? (it: XItem) => visible(it.index) : undefined;
      const hit = pickAt(items, x, y, tol, { candidates: near, visible: seen });
      return hit ? hit.index : -1;
    },
    inRing(ring, visible) {
      const box = emptyBounds();
      for (const p of ring) unionInto(box, { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y });
      const near = query(box)
        .map((i) => items[i])
        .filter((it) => !isEmptyBounds(it.bounds) && (!visible || visible(it.index)));
      return ringMembers(near, ring)
        .map((it) => it.index)
        .sort((a, b) => a - b);
    },
  };
}

/** The same scene on other paper. */
export function withLook(scene: DocScene, look: SceneLook): DocScene {
  const backdrop = backdropFor(scene.doc, look.background);
  const desk = look.seamless ? look.paper : null;
  if (scene.paper === look.paper && scene.backdrop === backdrop && scene.desk === desk) return scene;
  return { ...scene, paper: look.paper, backdrop, desk };
}
