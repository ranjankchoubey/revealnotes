// A saved XNotes shape, connector, glyphs or fill item turned into document-space paths and a placed
// label, following core/model/ShapeItem.kt, ConnectorItem.kt and format/CanvasCodec.kt (MIT).
import type { Rgba } from "../../core/color";
import { clamp } from "../../core/math";
import { naturalWidth, wrap } from "../text";
import * as FP from "./freePath";
import { attachHeads } from "./head";
import { kindById } from "./kinds";
import {
  bounding,
  flipPoint,
  mapPath,
  polylinePath,
  pt,
  rectFromPoints,
  type Contour,
  type Flip,
  type Head,
  type Pt,
  type Rect,
  type ShapeKind,
  type ShapePath,
} from "./types";

/** A label laid out and placed: its wrapped lines in a frame centred on (cx, cy), turned by [rotation]. */
export interface LabelDraw {
  lines: string[];
  font: string;
  size: number;
  lineHeight: number;
  color: Rgba;
  /** Centre of the label frame in the document; the frame turns about it. */
  cx: number;
  cy: number;
  w: number;
  h: number;
  rotation: number;
}

/** A shape's typed label before layout (ShapeLabel); [text] is never empty. */
export interface LabelSpec {
  text: string;
  color: Rgba;
  /** CSS font-family list. */
  font: string;
  /** Font size in content px. */
  size: number;
  lineHeight: number;
  /** Where along an open shape's line the label sits, as a share of its length (0..1). */
  at: number;
}

/**
 * A shape item's fields as the file stores them (CanvasCodec's ItemScratch), already read and placed in the
 * document. Defaults are the reader's: absent ids are null, [n] 0 and [angle] 0.
 */
export interface ShapeSpec {
  /** `shape`: the kind id written for older readers (a stand-in's polygon or polyline). */
  shape: string | null;
  /** `geom` (or `flip_geom`): the real kind behind a stand-in. */
  geom: string | null;
  /** `rect`: the unturned frame [x, y, w, h]. */
  frame: [number, number, number, number] | null;
  /** `angle`: the turn about the frame centre, radians. */
  angle: number;
  /** `path`: a free outline as SVG path data, normalized to the frame. */
  path: string | null;
  /** `points` (two or more): a stand-in's outline or a free kind's vertices. */
  points: Pt[] | null;
  start: Pt | null;
  end: Pt | null;
  width: number;
  flip: string | null;
  /** `n`: a star's points or a polygon's sides; 0 or less keeps the kind's own. */
  n: number;
  /** `adj`: knob values, finite ones only; null keeps the kind's own. */
  adj: number[] | null;
  headStart: string | null;
  headEnd: string | null;
  label: LabelSpec | null;
}

/** A connector's fields: the polyline it was flattened to for older readers, its ends, heads and label. */
export interface ConnectorSpec {
  /** The stand-in polyline (two or more points), or null. */
  points: Pt[] | null;
  /** `connector.from.at` / `connector.to.at`. */
  from: Pt | null;
  to: Pt | null;
  start: Pt | null;
  end: Pt | null;
  width: number;
  headStart: string | null;
  headEnd: string | null;
  label: LabelSpec | null;
}

/** What a shape-like item draws: its kind, its paths in document space and its placed label. */
export interface ShapeDraw {
  kindId: string;
  paths: ShapePath[];
  label: LabelDraw | null;
  /** The shape's frame corners in the document (turned): what bounds it when its paths draw nothing. */
  frame: Pt[];
}

const HEADS: readonly Head[] = ["none", "open", "filled", "hollow_triangle", "filled_diamond", "hollow_diamond"];
/** Head.fromId: an unknown id draws no head. */
const headFromId = (id: string | null): Head => HEADS.find((h) => h === id) ?? "none";
/** Flip.fromId: exact ids only. */
const flipFromId = (id: string | null): Flip => (id === "x" || id === "y" || id === "xy" ? id : "");

// ShapeLabel / ConnectorItem constants.
const MIN_WIDTH_LINES = 2;
const MAX_WIDTH_LINES = 16;
const LABEL_SLACK = 2;
const LABEL_GAP_LINES = 0.2;
const FLATTEN_STEPS = 16;

/** The points a contour passes through, curves cut into short lines. */
export function flatten(c: Contour): Pt[] {
  const out = [c.start];
  let from = c.start;
  for (const s of c.segs) {
    if (s.t === "L") out.push(s.end);
    else {
      for (let i = 1; i <= FLATTEN_STEPS; i++) {
        const t = i / FLATTEN_STEPS;
        const u = 1 - t;
        const a = u * u * u;
        const b = 3 * u * u * t;
        const d = 3 * u * t * t;
        const e = t * t * t;
        out.push(
          pt(a * from.x + b * s.c1.x + d * s.c2.x + e * s.end.x, a * from.y + b * s.c1.y + d * s.c2.y + e * s.end.y),
        );
      }
    }
    from = s.end;
  }
  if (c.closed && out.length > 2) out.push(c.start);
  return out;
}

function pointAt(pts: Pt[], share: number): Pt {
  if (pts.length < 2) return pts[0] ?? pt(0, 0);
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  let want = clamp(share, 0, 1) * total;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (want <= d && d > 0) return pt(a.x + ((b.x - a.x) * want) / d, a.y + ((b.y - a.y) * want) / d);
    want -= d;
  }
  return pts[pts.length - 1];
}

/** The parameter span of segment a→b inside [r] (Liang–Barsky), or null when it misses. */
function inside(a: Pt, b: Pt, r: Rect): [number, number] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const edges: [number, number][] = [
    [-dx, a.x - r.x],
    [dx, r.x + r.w - a.x],
    [-dy, a.y - r.y],
    [dy, r.y + r.h - a.y],
  ];
  for (const [p, q] of edges) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return null;
    }
  }
  return [t0, t1];
}

/** The runs of an open contour outside [r] (ConnectorPaths.clipOut), as straight-edged contours. */
function clipOut(c: Contour, r: Rect): Contour[] {
  const pts = flatten(c);
  const runs: Pt[][] = [];
  let run: Pt[] = [pts[0]];
  const lerp = (a: Pt, b: Pt, t: number) => pt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const span = inside(a, b, r);
    if (!span) {
      run.push(b);
      continue;
    }
    if (span[0] > 0) run.push(lerp(a, b, span[0]));
    if (run.length >= 2) runs.push(run);
    run = span[1] < 1 ? [lerp(a, b, span[1]), b] : [];
    if (!run.length && i + 1 < pts.length) run = [b];
  }
  if (run.length >= 2) runs.push(run);
  return runs.map((p) => FP.lines(p, false));
}

/** A label on the open line [line]: as wide as its longest line, clamped, centred [at] of the way along. */
function onLine(l: LabelSpec, line: Contour): Rect {
  const natural = Math.ceil(naturalWidth(l.text, l.font, l.size)) + LABEL_SLACK;
  const w = clamp(natural, l.lineHeight * MIN_WIDTH_LINES, l.lineHeight * MAX_WIDTH_LINES);
  const h = wrap(l.text, w, l.font, l.size).length * l.lineHeight;
  const c = pointAt(flatten(line), l.at);
  return { x: c.x - w / 2, y: c.y - h / 2, w, h };
}

/** A label centred on a closed kind's text rect, as wide as it (never under two lines' height). */
function inRect(l: LabelSpec, t: Rect): Rect {
  const w = Math.max(t.w, l.lineHeight * MIN_WIDTH_LINES);
  const h = wrap(l.text, w, l.font, l.size).length * l.lineHeight;
  return { x: t.x + t.w / 2 - w / 2, y: t.y + t.h / 2 - h / 2, w, h };
}

function placed(l: LabelSpec, frame: Rect, centre: Pt, rotation: number): LabelDraw {
  return {
    lines: wrap(l.text, frame.w, l.font, l.size),
    font: l.font,
    size: l.size,
    lineHeight: l.lineHeight,
    color: l.color,
    cx: centre.x,
    cy: centre.y,
    w: frame.w,
    h: frame.h,
    rotation,
  };
}

/** Open stroked runs broken round [gap], as XNotes leaves room for a label on a line. */
function breakAround(paths: ShapePath[], gap: Rect): ShapePath[] {
  return paths.map((p) =>
    p.role !== "STROKE_ONLY" ? p : { ...p, contours: p.contours.flatMap((c) => (c.closed ? [c] : clipOut(c, gap))) },
  );
}

const outset = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d });

function flipRect(flip: Flip, r: Rect, box: Rect): Rect {
  if (!flip) return r;
  return rectFromPoints(flipPoint(flip, pt(r.x, r.y), box), flipPoint(flip, pt(r.x + r.w, r.y + r.h), box));
}

/** A point of the unturned frame in the document: turned [rotation] about the box centre (ShapeItem.toPage). */
function toPage(p: Pt, box: Rect, rotation: number): Pt {
  if (rotation === 0) return p;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const cs = Math.cos(rotation);
  const sn = Math.sin(rotation);
  return pt(cx + (p.x - cx) * cs - (p.y - cy) * sn, cy + (p.x - cx) * sn + (p.y - cy) * cs);
}

/** A document point into the unturned frame; the inverse of [toPage] (ShapeItem.toLocal). */
function toLocal(p: Pt, box: Rect, rotation: number): Pt {
  if (rotation === 0) return p;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const cs = Math.cos(rotation);
  const sn = Math.sin(rotation);
  return pt(cx + (p.x - cx) * cs + (p.y - cy) * sn, cy - (p.x - cx) * sn + (p.y - cy) * cs);
}

const boxCorners = (b: Rect): Pt[] => [pt(b.x, b.y), pt(b.x + b.w, b.y), pt(b.x + b.w, b.y + b.h), pt(b.x, b.y + b.h)];

const RECTANGLE = kindById("rectangle") as ShapeKind;

/**
 * Document-space geometry for a shape, drawn text or colour fill, as CanvasCodec.buildShape restores it: the
 * kind named by `shape` (a rectangle for one this version does not know), its stand-in's real kind and frame
 * when the file gives them, then the file's flip, knobs, heads and label.
 */
export function buildShape(spec: ShapeSpec): ShapeDraw {
  // buildDrawnShape: the kind as written, boxed by its points (ShapeItem.poly) or its two drag points.
  let kind = kindById(spec.shape) ?? RECTANGLE;
  let box: Rect;
  let path: Contour[] | null = null;
  let standIn: Pt[] | null = null;
  if (spec.points) {
    box = bounding(spec.points);
    const outline = FP.lines(spec.points, kind.isClosed);
    if (kind.isFree) {
      path = FP.normalize([outline], box);
      standIn = FP.vertices(outline);
    }
  } else {
    box = rectFromPoints(spec.start ?? pt(0, 0), spec.end ?? pt(0, 0));
  }
  let rotation = 0;
  let adj = kind.defaultAdj;
  let n = kind.defaultN;
  let headStart = kind.defaultHeadStart;
  let headEnd = kind.defaultHeadEnd;

  // ShapeItem.restoreFrame: the real geometry behind a stand-in polygon. (Earlier versions' baked turns,
  // ShapeItem.unbake, are drawn as the polygons they were saved as.)
  const f = spec.frame;
  if (f && (spec.geom !== null || spec.angle !== 0 || spec.path !== null)) {
    const target = kindById(spec.geom) ?? kind;
    const finite = f.every(Number.isFinite) && Number.isFinite(spec.angle);
    if (!target.isEndpointShape && finite) {
      if (target !== kind) {
        adj = target.defaultAdj;
        n = target.defaultN;
        headStart = target.defaultHeadStart;
        headEnd = target.defaultHeadEnd;
      }
      kind = target;
      box = rectFromPoints(pt(f[0], f[1]), pt(f[0] + f[2], f[1] + f[3]));
      rotation = spec.angle;
      const frame = box;
      const unturned = standIn?.map((q) => toLocal(q, frame, rotation)) ?? null;
      const svg = FP.fromSvg(spec.path);
      if (!kind.isFree) path = null;
      else if (svg) path = svg;
      else path = unturned ? FP.normalize([FP.lines(unturned, kind.isClosed)], frame) : null;
    }
  }
  const flip: Flip = !kind.isFree && !kind.isEndpointShape ? flipFromId(spec.flip) : "";
  if (spec.n > 0) n = spec.n;
  if (spec.adj) adj = spec.adj;
  if (spec.headStart !== null) headStart = headFromId(spec.headStart);
  if (spec.headEnd !== null) headEnd = headFromId(spec.headEnd);

  // ShapeItem.localGeometry: the kind's paths in the unturned frame, mirrored, heads on an open kind's ends.
  let paths: ShapePath[];
  let textRect: Rect;
  if (kind.isEndpointShape) {
    const a = spec.points ? pt(box.x, box.y) : (spec.start ?? pt(0, 0));
    const b = spec.points ? pt(box.x + box.w, box.y + box.h) : (spec.end ?? pt(0, 0));
    paths = [polylinePath([a, b])];
    textRect = rectFromPoints(a, b);
  } else {
    const frame = box;
    const g = kind.build(frame, { adj, n, path, width: spec.width });
    paths = flip ? g.paths.map((p) => mapPath(p, (q) => flipPoint(flip, q, frame))) : g.paths;
    textRect = flipRect(flip, g.textRect, frame);
  }
  if (!kind.isClosed && (headStart !== "none" || headEnd !== "none")) {
    paths = attachHeads(paths, headStart, headEnd, spec.width);
  }

  // ShapeItem.labelRect: an open kind's label rides its first stroked run, a closed kind's fills its text rect.
  let label: LabelDraw | null = null;
  const l = spec.label;
  if (l) {
    let rect: Rect | null = null;
    if (!kind.isClosed) {
      const line = paths.find((p) => p.role === "STROKE_ONLY")?.contours.find((c) => c.segs.length > 0);
      if (line) {
        rect = onLine(l, line);
        paths = breakAround(paths, outset(rect, l.lineHeight * LABEL_GAP_LINES));
      }
    }
    rect ??= inRect(l, textRect);
    label = placed(l, rect, toPage(pt(rect.x + rect.w / 2, rect.y + rect.h / 2), box, rotation), rotation);
  }

  // ShapeItem.paths: the unturned frame turned onto the document.
  const frame = box;
  const turn = rotation;
  if (turn !== 0) paths = paths.map((p) => mapPath(p, (q) => toPage(q, frame, turn)));
  return { kindId: kind.id, paths, label, frame: boxCorners(frame).map((q) => toPage(q, frame, turn)) };
}

/**
 * A connector drawn as the polyline it was flattened to (its routing is not re-run), heads at its ends and the
 * label riding the line. Without a stand-in it runs straight between its two ends.
 */
export function buildConnector(spec: ConnectorSpec): ShapeDraw {
  // CanvasCodec.buildConnector: an end's own point, else the stand-in's, else the shape's start or end.
  const pts = spec.points ?? [
    spec.from ?? spec.start ?? pt(0, 0),
    spec.to ?? spec.end ?? pt(0, 0),
  ];
  const line = FP.lines(pts, false);
  let paths = attachHeads([polylinePath(pts)], headFromId(spec.headStart), headFromId(spec.headEnd), spec.width);
  const frame = boxCorners(bounding(pts));
  const l = spec.label;
  if (!l) return { kindId: "connector", paths, label: null, frame };
  const r = onLine(l, line);
  paths = breakAround(paths, outset(r, l.lineHeight * LABEL_GAP_LINES));
  return { kindId: "connector", paths, label: placed(l, r, pt(r.x + r.w / 2, r.y + r.h / 2), 0), frame };
}

/** Every point a shape draws through (for bounds and selection), curves flattened. */
export function shapePolylines(paths: ShapePath[]): { pts: Pt[]; closed: boolean }[] {
  return paths.flatMap((p) => p.contours.map((c) => ({ pts: flatten(c), closed: c.closed })));
}

/** The four document corners of a turned label. */
export function labelCorners(l: LabelDraw): Pt[] {
  const cs = Math.cos(l.rotation);
  const sn = Math.sin(l.rotation);
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([sx, sy]) => {
    const x = (sx * l.w) / 2;
    const y = (sy * l.h) / 2;
    return pt(l.cx + x * cs - y * sn, l.cy + x * sn + y * cs);
  });
}
