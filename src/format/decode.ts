/**
 * Reader for XNotes files: .xcanvas (an infinite canvas) and .xnote (a paged notebook). It follows XNotes' own
 * readers, format/CanvasCodec.kt and format/DocumentCodec.kt (MIT, Shardul Vikram Singh): the same forgiving
 * coercions, the same defaults, the same items dropped. It never changes the file; every item keeps its JSON as stored.
 */
import { unzipSync, type UnzipFileInfo } from "fflate";
import type { Rgba } from "../core/color";
import { boundsOf, emptyBounds, growBounds, isEmptyBounds, unionInto, type Bounds, type Point } from "../core/geometry";
import { clamp } from "../core/math";
import {
  buildConnector,
  buildShape,
  labelCorners,
  shapePolylines,
  type LabelSpec,
  type ShapeDraw,
} from "../ink/shapes/item";
import {
  TAPE_DEFAULT_WIDTH,
  tapeBody,
  tapeBounds,
  tapeOutline,
  tapePattern,
  tapePatternSize,
  tapePrintColor,
  type TapeLine,
  type TapeMode,
  type TapePattern,
  type TapeShape,
} from "../ink/shapes/tape";
import {
  DEFAULT_SPEED_SMOOTHING,
  SPEED_HI,
  buildRibbon,
  speedWidths,
  type BuildParams,
  type RibbonGeometry,
} from "../ink/stroke/engine";
import { fontFor, naturalWidth, ptToPx, wrap } from "../ink/text";
import { documentSignature, itemKeys } from "./identity";
import {
  arr,
  bool,
  boolOr,
  doubles,
  finite,
  int,
  intOr,
  num,
  numOr,
  obj,
  point,
  points,
  rect,
  rgba,
  str,
  toInt,
  type JsonObject,
} from "./read";
import {
  DEFAULT_LIMITS,
  DecodeError,
  type Background,
  type DecodeLimits,
  type DecodeOptions,
  type DocFormat,
  type DocWarning,
  type ImageItem,
  type ItemPlace,
  type Pattern,
  type PlaceholderItem,
  type ShapeItem,
  type StrokeItem,
  type TapeItem,
  type TextItem,
  type XAsset,
  type XDocument,
  type XItem,
  type XPage,
} from "./types";

// --- defaults, each as XNotes reads it ---

/** InkPalette.LEGACY (InkPalette.kt:26): ink and tape saved without a colour. */
const LEGACY_INK: Rgba = [0, 230, 118, 255];
/** CanvasCodec.DEFAULT_SHAPE_STROKE (CanvasCodec.kt:1378): a shape or connector outline saved without a colour. */
const DEFAULT_SHAPE_STROKE: Rgba = [0, 230, 118, 255];
/** TextItem.DEFAULT_COLOR (TextItem.kt:343). */
const DEFAULT_TEXT_COLOR: Rgba = [236, 236, 236, 255];
/** CanvasBackground.DEFAULT_PATTERN_COLOR (InfiniteDocument.kt:30): the canvas grid, grey at about 25%. */
const CANVAS_PATTERN_COLOR: Rgba = [150, 150, 150, 64];
/** PageStyle.DEFAULT_PATTERN_COLOR (PageStyle.kt:86): page rulings, grey at 50%. */
const PAGE_PATTERN_COLOR: Rgba = [150, 150, 150, 128];
/** PageStyle.DEFAULT_SPACING, MIN_SPACING, MAX_SPACING (PageStyle.kt:83-85), content px. */
const SPACING = { def: 64, min: 16, max: 200 };
/** The built-in rulings' spacing parameter, mm (assets/templates/lines.xtemplate:8, the same in dots and grid). */
const RULING_MM = { def: 10.837333, min: 2.709333, max: 33.866667 };
/** PageSize.DEFAULT_DPI (PageSize.kt:41). */
const DEFAULT_DPI = 150;
/** The gap between stacked pages, content px: CanvasState.pageGap = sideMargin = MARGIN (CanvasState.kt:231, 2568). */
const PAGE_GAP = 48;
/** AudioItem.WIDTH_MM, HEIGHT_MM (AudioItem.kt:83-84): an audio pill saved without a box. */
const AUDIO_MM = { w: 64, h: 14 };
/** TextItem.PAD_X, PAD_Y (TextItem.kt:346-347): the box's inset round its text. */
const TEXT_PAD = { x: 12, y: 8 };
/** TextItem.MIN_TEXT_WIDTH = FlowLayout.MIN_LINE_WIDTH (FlowLayout.kt:1031). */
const MIN_TEXT_WIDTH = 20;
/** DocumentCodec.OWN_TEMPLATE_SETTINGS_SINCE (DocumentCodec.kt:2015). */
const OWN_TEMPLATE_SETTINGS_SINCE = 67;
/** DocumentCodec.TEMPLATE_KEY (DocumentCodec.kt:2035). */
const TEMPLATE_KEY = /^[A-Za-z0-9._-]{1,64}$/;
/** PagePattern ids (PageStyle.kt:7-11); "none" is an explicit "off". */
const PATTERNS: readonly Pattern[] = ["none", "lines", "dots", "grid"];
/** Tool ids (Tool.kt:5-28). A stroke keeps any of them (Tool.fromId); an unknown one is a pen. */
const TOOL_IDS: ReadonlySet<string> = new Set([
  "pen",
  "dashed",
  "calligraphy",
  "speed",
  "taper",
  "highlighter",
  "eraser",
  "pan",
  "select",
  "lasso",
  "screenshot",
  "shape",
  "text",
  "text_box",
  "image",
  "markup",
  "tape",
  "insert_space",
]);
const TAPE_MODES: readonly TapeMode[] = ["straight", "rectangle", "freehand"];
const TAPE_PATTERNS: readonly TapePattern[] = ["solid", "stripes", "dots", "grid"];

// --- safety caps of this reader's own (XNotes has none) ---

/** Points a freehand tape keeps: its body is a capsule per point, so a runaway band stays drawable. */
const MAX_TAPE_POINTS = 10_000;
/** Printed marks a tape may cut; a bigger tape is drawn plain. */
const MAX_TAPE_MARKS = 200_000;
/** Sample-to-segment tests a freehand tape's peeled outline may take; past it each piece is outlined whole. */
const MAX_TAPE_OUTLINE_WORK = 4_000_000;

// --- warnings ---

/** A kind of warning: its code and its user-facing sentence for [n] occurrences. */
interface Note {
  code: DocWarning["code"];
  text: (n: number) => string;
}

/** A note whose sentence reads [one] once, else [many] with "#" standing for the count. */
const counted = (code: DocWarning["code"], one: string, many: string): Note => ({
  code,
  text: (n) => (n === 1 ? one : many.replace("#", String(n))),
});

const NOTES = {
  unreadableBox: counted(
    "unreadable-item",
    "An item could not be read and is shown as a box.",
    "# items could not be read and are shown as boxes.",
  ),
  unreadableSkipped: counted(
    "unreadable-item",
    "An item could not be read and was left out.",
    "# items could not be read and were left out.",
  ),
  unknownBox: counted(
    "approximated",
    "An item of a kind RevealNotes does not know is shown as a box.",
    "# items of kinds RevealNotes does not know are shown as boxes.",
  ),
  unknownSkipped: counted(
    "skipped",
    "An item of a kind RevealNotes does not know was left out.",
    "# items of kinds RevealNotes does not know were left out.",
  ),
  audio: counted(
    "approximated",
    "An audio clip is shown as a box (audio does not play).",
    "# audio clips are shown as boxes (audio does not play).",
  ),
  imageMissing: counted(
    "approximated",
    "A picture is missing from the file and is shown as a box.",
    "# pictures are missing from the file and are shown as boxes.",
  ),
  imageDamaged: counted(
    "approximated",
    "A picture in the file is damaged and is shown as a box.",
    "# pictures in the file are damaged and are shown as boxes.",
  ),
  imageUnsized: counted(
    "skipped",
    "A picture saved without its size was left out.",
    "# pictures saved without their size were left out.",
  ),
  pdfDamaged: counted(
    "skipped",
    "The PDF behind this note's pages is damaged; those pages are shown blank.",
    "The PDF behind this note's pages is damaged; those pages are shown blank.",
  ),
  template: counted(
    "template",
    "A page uses a custom template and is shown on plain paper.",
    "# pages use custom templates and are shown on plain paper.",
  ),
  tapePoints: counted(
    "limit",
    "A very long freehand tape was cut short.",
    "# very long freehand tapes were cut short.",
  ),
  tapeMarks: counted(
    "limit",
    "A very large tape is shown without its printed pattern.",
    "# very large tapes are shown without their printed pattern.",
  ),
  tapeOutline: counted(
    "approximated",
    "A very long freehand tape shows a simpler outline when peeled.",
    "# very long freehand tapes show a simpler outline when peeled.",
  ),
};

/** The notes that name a limit, worded for [limits]. */
function limitNotes(limits: DecodeLimits) {
  return {
    items: {
      code: "limit",
      text: (n: number) => `This file has ${limits.maxItems + n} items; only the first ${limits.maxItems} are shown.`,
    } satisfies Note,
    samples: counted(
      "limit",
      `A very long stroke was cut short at ${limits.maxSamplesPerStroke} points.`,
      `# very long strokes were cut short at ${limits.maxSamplesPerStroke} points.`,
    ),
    shapeCount: counted(
      "limit",
      `A shape asks for more than ${limits.maxShapeCount} sides or ticks and was capped.`,
      `# shapes ask for more than ${limits.maxShapeCount} sides or ticks and were capped.`,
    ),
    tapeWidth: counted(
      "limit",
      `A tape wider than ${limits.maxTapeWidth} px was narrowed.`,
      `# tapes wider than ${limits.maxTapeWidth} px were narrowed.`,
    ),
  };
}

type Warn = (note: Note) => void;
type Place = Required<ItemPlace>;
type Cut = [number, number, number, number];

/** What every item reader needs besides the item itself. */
interface Ctx {
  limits: DecodeLimits;
  notes: ReturnType<typeof limitNotes>;
  dpi: number;
  /** Every entry name in the archive. */
  entries: ReadonlySet<string>;
  /** The pictures, unpacked. */
  assets: ReadonlyMap<string, XAsset>;
  /** Entries that would not unpack. */
  damaged: ReadonlySet<string>;
  warn: Warn;
}

/** A reader with default limits that reports nothing (single strokes). */
const QUIET: Ctx = {
  limits: DEFAULT_LIMITS,
  notes: limitNotes(DEFAULT_LIMITS),
  dpi: DEFAULT_DPI,
  entries: new Set(),
  assets: new Map(),
  damaged: new Set(),
  warn: () => undefined,
};

// --- small helpers ---

/** Grow [b] by the disc at (x, y); a coordinate that is not finite makes the item unreadable. */
function growFinite(b: Bounds, x: number, y: number, r = 0): void {
  if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(r))) throw new RangeError("non-finite geometry");
  growBounds(b, x, y, r);
}

/** [b] as an item's bounds: empty when it draws nothing; an overflow to infinity makes the item unreadable. */
function settled(b: Bounds): Bounds {
  if (isEmptyBounds(b)) return emptyBounds();
  if (!(Number.isFinite(b.minX) && Number.isFinite(b.minY) && Number.isFinite(b.maxX) && Number.isFinite(b.maxY))) {
    throw new RangeError("non-finite bounds");
  }
  return b;
}

const isFiniteBox = (b: Bounds): boolean =>
  !isEmptyBounds(b) &&
  Number.isFinite(b.minX) &&
  Number.isFinite(b.minY) &&
  Number.isFinite(b.maxX) &&
  Number.isFinite(b.maxY);

const placeOf = (at: ItemPlace): Place => ({ ...at, dx: at.dx ?? 0, dy: at.dy ?? 0 });

const baseOf = (raw: JsonObject, at: Place) => ({
  key: at.key,
  index: at.index,
  sourceIndex: at.sourceIndex,
  page: at.page,
  raw,
});

const moved = (p: Point | null, at: Place): Point | null => (p ? { x: p.x + at.dx, y: p.y + at.dy } : null);

const mb = (n: number): string => `${Math.ceil(n / (1024 * 1024))} MB`;

/** True for a file name RevealNotes opens: an XNotes canvas or note (.xcanvas, .xnote, any case). */
export const isNoteFileName = (name: string): boolean => /\.(xcanvas|xnote)$/i.test(name);

/** The MIME type of a picture entry by its extension (octet-stream when unknown, which browsers still sniff). */
export function mimeFor(name: string): string {
  const n = name.toLowerCase();
  if (n.endsWith(".svg")) return "image/svg+xml";
  if (n.endsWith(".png")) return "image/png";
  if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
  if (n.endsWith(".webp")) return "image/webp";
  if (n.endsWith(".gif")) return "image/gif";
  if (n.endsWith(".bmp")) return "image/bmp";
  return "application/octet-stream";
}

/** [poly] cut down by each edge [x, y, nx, ny] (CutEdges.clip, CutEdge.kt:66): what lies past an edge's normal goes. */
export function clipByCuts(poly: Point[], cuts: readonly [number, number, number, number][]): Point[] {
  let out = poly;
  for (const [x, y, nx, ny] of cuts) {
    if (!out.length) break;
    const next: Point[] = [];
    const past = (p: Point) => (p.x - x) * nx + (p.y - y) * ny;
    for (let i = 0; i < out.length; i++) {
      const a = out[i];
      const b = out[(i + 1) % out.length];
      const da = past(a);
      const db = past(b);
      if (da <= 0) next.push(a);
      if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
        const t = da / (da - db);
        next.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    }
    out = next;
  }
  return out;
}

// --- strokes ---

/** One sample slot as JsonPull.nextSample reads it (JsonPull.kt:163): unreadable is NaN, which takes [fallback]. */
function slot(a: readonly unknown[], i: number, fallback: number): number {
  const v = num(a[i]);
  return v === null || Number.isNaN(v) ? fallback : v;
}

/** Neon bloom radii for a stroke (Stroke.neonGlowRadius and paintNeon, Stroke.kt:614-618, 630-633, 1074-1082). */
function neonOf(strength: number, baseWidth: number): NonNullable<StrokeItem["neon"]> {
  const s = clamp(strength, 0, 1);
  return {
    strength: s,
    wide: Math.max(baseWidth * (1.8 + 5.0 * s), 6.0),
    tight: Math.max(baseWidth * (0.7 + 1.8 * s), 2.5),
  };
}

/**
 * A stroke's box: every disc of the ribbon (Stroke.ribbonBounds, Stroke.kt:688), a dashed pen's at least half its
 * width. Cut by room edges, each stretch between two samples is boxed and cut on its own (Stroke.kt:671).
 */
function strokeBounds(g: RibbonGeometry, minR: number, cuts: readonly Cut[]): Bounds {
  const c = g.centers;
  const h = g.halfWidths;
  const n = h.length;
  const r = (i: number) => Math.max(h[i], minR);
  const whole = emptyBounds();
  for (let i = 0; i < n; i++) growFinite(whole, c[2 * i], c[2 * i + 1], r(i));
  if (!cuts.length || n === 0) return whole;
  const out = emptyBounds();
  const add = (i: number, j: number) => {
    const l = Math.min(c[2 * i] - r(i), c[2 * j] - r(j));
    const t = Math.min(c[2 * i + 1] - r(i), c[2 * j + 1] - r(j));
    const rr = Math.max(c[2 * i] + r(i), c[2 * j] + r(j));
    const b = Math.max(c[2 * i + 1] + r(i), c[2 * j + 1] + r(j));
    const kept = clipByCuts(
      [
        { x: l, y: t },
        { x: rr, y: t },
        { x: rr, y: b },
        { x: l, y: b },
      ],
      cuts,
    );
    if (kept.length >= 3) for (const q of kept) growBounds(out, q.x, q.y);
  };
  if (n === 1) add(0, 0);
  else for (let i = 0; i < n - 1; i++) add(i, i + 1);
  // Nothing shows: a zero box at the first centre, as XNotes keeps.
  return isEmptyBounds(out) ? boundsOf(c[0], c[1], c[0], c[1]) : out;
}

function strokeItem(raw: JsonObject, at: Place, ctx: Ctx): StrokeItem {
  // CanvasCodec.buildStroke (CanvasCodec.kt:924) and DocumentCodec.buildStroke (DocumentCodec.kt:1365).
  const toolId = str(raw.tool);
  const tool = toolId !== null && TOOL_IDS.has(toolId) ? toolId : "pen";
  const c = obj(raw.config); // parseConfig: anything but an object reads as no config
  const cfg = (key: string): number | null => (c ? num(c[key]) : null);
  const flag = (key: string): boolean | null => (c ? bool(c[key]) : null);
  // ToolConfig defaults (ToolConfig.kt:48-121).
  const baseWidth = cfg("base_width") ?? 3.0;
  const pressureEnabled = flag("pressure_enabled") ?? true;
  const pressureMinFactor = cfg("pressure_min_factor") ?? 0.35;
  const directionStrength = cfg("direction_strength") ?? 0.0;
  const ink = (c ? rgba(c.rgba) : null) ?? LEGACY_INK;
  const speedStrength = cfg("speed_strength") ?? 0.0;
  const speedSmoothing = cfg("speed_smoothing") ?? DEFAULT_SPEED_SMOOTHING;
  const speedTop = cfg("speed_top") ?? SPEED_HI;
  // A note's legacy taper_length turns the taper on (DocumentCodec.kt:1378); a canvas has no such field.
  const legacyTaper = at.page !== null && (cfg("taper_length") ?? 0) > 0;
  const taperEnabled = flag("taper_enabled") ?? legacyTaper;
  // Absent on legacy taper strokes: the legacy tip, ToolDefaults.LEGACY_TAPER_TIP (ToolConfig.kt:137).
  const taperMinFactor = cfg("taper_min_factor") ?? 0.3;
  const neonOn = flag("neon") ?? false;
  const neonStrength = cfg("neon_strength") ?? 0.6;
  const dashLength = cfg("dash_length") ?? 10.0;
  const dashGap = cfg("dash_gap") ?? 8.0;
  const highlighterAlpha = cfg("highlighter_alpha") ?? 0.35;
  const highlighterInverse = flag("highlighter_inverse") ?? false;
  // Opacity is on when the file gives one (CanvasCodec.kt:945), kept to ToolConfig.OPACITY_MIN..1 (ToolConfig.kt:126).
  const opacitySet = cfg("opacity");
  const opacity = clamp(opacitySet ?? 0.5, 0.1, 1.0);
  const speedScale = numOr(raw.speed_scale, 1.0);
  const smoothScale = numOr(raw.smooth_scale, 1.0);
  const straight = boolOr(raw.straight, false);

  // parseSamples (CanvasCodec.kt:1157): non-list entries skipped, up to five slots each.
  const rows: (readonly unknown[])[] = [];
  let cut = false;
  for (const s of arr(raw.samples) ?? []) {
    const a = arr(s);
    if (!a) continue;
    if (rows.length >= ctx.limits.maxSamplesPerStroke) {
      cut = true;
      break;
    }
    rows.push(a);
  }
  if (cut) ctx.warn(ctx.notes.samples);
  // Stroke.setSamples (Stroke.kt:189): float offsets from the first sample, float pressure, time and width.
  const n = rows.length;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const p = new Float64Array(n);
  const times = new Float64Array(n);
  const kept = new Float64Array(n);
  const ox = n ? slot(rows[0], 0, 0) : 0;
  const oy = n ? slot(rows[0], 1, 0) : 0;
  let timed = false;
  let widths = n > 0;
  for (let i = 0; i < n; i++) {
    const s = rows[i];
    x[i] = ox + Math.fround(slot(s, 0, 0) - ox);
    y[i] = oy + Math.fround(slot(s, 1, 0) - oy);
    p[i] = Math.fround(slot(s, 2, 1));
    times[i] = slot(s, 3, 0);
    kept[i] = slot(s, 4, 0);
    if (times[i] !== 0) timed = true;
    if (!(kept[i] > 0)) widths = false;
  }
  if (timed) for (let i = 0; i < n; i++) times[i] = Math.fround(times[i]);
  if (widths) for (let i = 0; i < n; i++) kept[i] = Math.fround(kept[i]);

  const params: BuildParams = {
    x,
    y,
    p,
    t: timed ? times : null,
    widthFactor: widths ? kept : null,
    baseWidth,
    pressureEnabled,
    m: pressureMinFactor,
    ds: directionStrength,
    speedStrength,
    taperEnabled,
    taperMinFactor,
    speedScale,
    smooth: !straight,
    holdEnds: tool === "pen" || tool === "highlighter",
    smoothScale,
    speedTop,
    speedSmoothing,
  };
  // Stroke.freezeSpeedWidths (Stroke.kt:306): speed ink saved without its widths works them out once, kept as floats.
  if (params.widthFactor === null && params.t !== null && n > 0 && !(speedStrength <= 0)) {
    const w = speedWidths(params);
    for (let i = 0; i < n; i++) w[i] = Math.fround(w[i]);
    params.widthFactor = w;
  }
  // Built in the page's own space, as XNotes does, then placed on the document.
  const ribbon = buildRibbon(params);
  if (at.dx !== 0 || at.dy !== 0) {
    for (let i = 0; i < ribbon.centers.length; i += 2) {
      ribbon.centers[i] += at.dx;
      ribbon.centers[i + 1] += at.dy;
    }
  }

  // parseCuts (CanvasCodec.kt:1298): four finite numbers, the normal made unit; a degenerate edge is dropped.
  const cuts: Cut[] = [];
  for (const e of arr(raw.cuts) ?? []) {
    const v = doubles(e);
    if (!v || v.length < 4) continue;
    const len = Math.hypot(v[2], v[3]);
    if (len > 1e-9) cuts.push([v[0] + at.dx, v[1] + at.dy, v[2] / len, v[3] / len]);
  }

  // Stroke.renderColor (Stroke.kt:238): the alpha scaled by the highlighter's alpha, else the opacity when set.
  const factor = tool === "highlighter" ? highlighterAlpha : opacitySet !== null ? opacity : 1.0;
  const alpha = clamp(toInt(ink[3] * factor), 0, 255) / 255;
  // Stroke.paintInk (Stroke.kt:492): the dashed pen never glows, the highlighter neither; neon paints opaque.
  const neon = neonOn && tool !== "highlighter" && tool !== "dashed";
  const dashedMin = tool === "dashed" ? baseWidth / 2 : -Infinity;
  return {
    kind: "stroke",
    ...baseOf(raw, at),
    bounds: settled(strokeBounds(ribbon, dashedMin, cuts)),
    tool,
    color: [ink[0], ink[1], ink[2], 255],
    alpha: neon ? 1 : alpha,
    // Stroke.blendMode (Stroke.kt:248).
    blend: tool === "highlighter" ? (highlighterInverse ? "screen" : "multiply") : "source-over",
    dashed: tool === "dashed" ? { width: baseWidth, on: dashLength, gap: dashGap } : null,
    ribbon,
    neon: neon ? neonOf(neonStrength, baseWidth) : null,
    cuts,
  };
}

/**
 * A stroke item from its XNotes JSON (a manifest entry, or one made by [newStrokeRaw]), placed at [at]. An item on
 * a page reads as an .xnote item, else as a canvas one.
 */
export function decodeStroke(raw: Readonly<Record<string, unknown>>, at: ItemPlace): StrokeItem {
  return strokeItem(raw, placeOf(at), QUIET);
}

/**
 * The XNotes JSON of a new pen or highlighter stroke, as RevealNotes 1.x wrote it: positions to 0.01 px and
 * pressure to 0.001, which keeps lesson files small.
 */
export function newStrokeRaw(opts: {
  tool: "pen" | "highlighter";
  rgba: Rgba;
  baseWidth: number;
  samples: readonly [number, number, number][];
}): Record<string, unknown> {
  const round = (v: number, step: number) => Math.round(v / step) * step;
  return {
    kind: "stroke",
    tool: opts.tool,
    config: {
      base_width: opts.baseWidth,
      pressure_enabled: true,
      rgba: [opts.rgba[0], opts.rgba[1], opts.rgba[2], opts.rgba[3]],
      highlighter_alpha: opts.tool === "highlighter" ? 0.35 : 1,
    },
    smooth_scale: 1.0,
    samples: opts.samples.map(([sx, sy, sp]) => [
      Math.round(sx * 100) / 100,
      Math.round(sy * 100) / 100,
      round(sp, 0.001) === 0 ? 0 : Math.round(sp * 1000) / 1000,
    ]),
  };
}

// --- shapes, connectors, drawn text and fills ---

/** A shape's label (parseLabel, CanvasCodec.kt:986, and buildShape): kept only with some text. */
function labelOf(v: unknown, stroke: Rgba): LabelSpec | null {
  const l = obj(v);
  if (!l) return null;
  const text = str(l.text) ?? "";
  if (!text) return null;
  const pt = numOr(l.point_size, 13); // TextItem.DEFAULT_POINT_SIZE (TextItem.kt:341)
  const size = ptToPx(Number.isFinite(pt) && pt > 0 ? pt : 13);
  const at = finite(l.at);
  return {
    text,
    color: rgba(l.rgba) ?? stroke,
    font: fontFor(str(l.font_face) ?? ""),
    size,
    lineHeight: size * 1.2,
    at: at === null ? 0.5 : clamp(at, 0, 1), // ShapeItem.labelAt (ShapeItem.kt:94)
  };
}

function shapeItem(raw: JsonObject, at: Place, ctx: Ctx): ShapeItem {
  // CanvasCodec.buildShape (CanvasCodec.kt:956) over buildDrawnShape (CanvasCodec.kt:1100); ItemScratch defaults.
  const stroke = rgba(raw.stroke_rgba) ?? DEFAULT_SHAPE_STROKE;
  const width = numOr(raw.stroke_width, 3.0);
  const label = labelOf(raw.label, stroke);
  const pts = points(raw.points)?.map((q) => ({ x: q.x + at.dx, y: q.y + at.dy })) ?? null;
  const start = moved(point(raw.start), at);
  const end = moved(point(raw.end), at);
  const headStart = str(raw.head_start);
  const headEnd = str(raw.head_end);
  const connector = str(raw.kind) === "shape" ? obj(raw.connector) : null;
  let draw: ShapeDraw;
  if (connector) {
    // CanvasCodec.buildConnector (CanvasCodec.kt:1077).
    draw = buildConnector({
      points: pts,
      from: moved(point(obj(connector.from)?.at), at),
      to: moved(point(obj(connector.to)?.at), at),
      start,
      end,
      width,
      headStart,
      headEnd,
      label,
    });
  } else {
    let n = intOr(raw.n, 0);
    if (n > ctx.limits.maxShapeCount) {
      n = ctx.limits.maxShapeCount;
      ctx.warn(ctx.notes.shapeCount);
    }
    const f = rect(raw.rect);
    draw = buildShape({
      shape: str(raw.shape),
      geom: str(raw.geom) ?? str(raw.flip_geom),
      frame: f ? [f[0] + at.dx, f[1] + at.dy, f[2], f[3]] : null,
      angle: numOr(raw.angle, 0),
      path: str(raw.path),
      points: pts,
      start,
      end,
      width,
      flip: str(raw.flip),
      n,
      adj: doubles(raw.adj),
      headStart,
      headEnd,
      label,
    });
  }
  // Every point drawn, outset by half the outline (XNotes adds 1 px more, ShapeItem.kt:302), and the label.
  const b = emptyBounds();
  const pad = Math.max(0, width) / 2;
  for (const line of shapePolylines(draw.paths)) for (const q of line.pts) growFinite(b, q.x, q.y, pad);
  if (draw.label) for (const q of labelCorners(draw.label)) growFinite(b, q.x, q.y);
  if (isEmptyBounds(b)) for (const q of draw.frame) growFinite(b, q.x, q.y, pad);
  return {
    kind: "shape",
    ...baseOf(raw, at),
    bounds: settled(b),
    shapeKind: draw.kindId,
    paths: draw.paths,
    stroke,
    width,
    fill: rgba(raw.fill_rgba),
    dash: boolOr(raw.dashed, false) ? [numOr(raw.dash_length, 10.0), numOr(raw.dash_gap, 8.0)] : null,
    neon: boolOr(raw.neon, false) ? clamp(numOr(raw.neon_strength, 0.6), 0, 1) : null,
    label: draw.label,
  };
}

// --- pictures, audio, tape and text ---

/** A picture's crop kept to the picture (partWithin, CanvasCodec.kt:1316): null for none of it, or all of it. */
function partWithin(v: unknown): [number, number, number, number] | null {
  const r = rect(v);
  if (!r) return null;
  const l = clamp(r[0], 0, 1);
  const t = clamp(r[1], 0, 1);
  const rr = clamp(r[0] + r[2], 0, 1);
  const b = clamp(r[1] + r[3], 0, 1);
  if (![l, t, rr, b].every(Number.isFinite)) return null;
  if (rr - l <= 1e-9 || b - t <= 1e-9) return null;
  // ImageCrop.isWhole (ImageCrop.kt:105).
  if (l <= 1e-4 && t <= 1e-4 && rr >= 1 - 1e-4 && b >= 1 - 1e-4) return null;
  return [l, t, rr - l, b - t];
}

function placeholder(raw: JsonObject, at: Place, rawKind: string, bounds: Bounds): PlaceholderItem {
  return { kind: "placeholder", ...baseOf(raw, at), bounds, rawKind };
}

function imageItem(raw: JsonObject, at: Place, ctx: Ctx): ImageItem | PlaceholderItem | null {
  // CanvasCodec.materializeImage (CanvasCodec.kt:1186): the frame as written, else the picture's own size.
  let frame = rect(raw.rect);
  if (!frame) {
    const w = intOr(raw.src_w, 0);
    const h = intOr(raw.src_h, 0);
    if (w > 0 && h > 0) frame = [0, 0, w, h];
  }
  if (!frame) {
    // XNotes probes the picture's size here; this reader does not decode pictures.
    ctx.warn(NOTES.imageUnsized);
    return null;
  }
  const x = frame[0] + at.dx;
  const y = frame[1] + at.dy;
  const [, , w, h] = frame;
  const angle = numOr(raw.angle, 0);
  let corners: Point[];
  if (angle === 0) {
    corners = [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ];
  } else {
    // ImageItem.corners: the frame turned [angle] about its centre.
    const cx = x + w / 2;
    const cy = y + h / 2;
    const cs = Math.cos(angle);
    const sn = Math.sin(angle);
    const signs: [number, number][] = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    corners = signs.map(([sx, sy]) => {
      const px = (sx * w) / 2;
      const py = (sy * h) / 2;
      return { x: cx + px * cs - py * sn, y: cy + px * sn + py * cs };
    });
  }
  const bounds = emptyBounds();
  for (const q of corners) growFinite(bounds, q.x, q.y);
  // XNotes drops a picture whose file is not in the archive (CanvasCodec.kt:1187); it is shown here as a box.
  const asset = str(raw.asset) ?? "";
  if (!asset || !ctx.assets.has(asset)) {
    ctx.warn(ctx.damaged.has(asset) ? NOTES.imageDamaged : NOTES.imageMissing);
    return placeholder(raw, at, "image", settled(bounds));
  }
  // A quarter turn inside the frame; XNotes writes only these (AndroidRenderer.drawImage normalizes mod 360).
  const quarter = Math.round(intOr(raw.orientation, 0) / 90) * 90;
  const flip = str(raw.flip); // Flip.fromId (Flip.kt:44): exact ids only
  return {
    kind: "image",
    ...baseOf(raw, at),
    bounds: settled(bounds),
    asset,
    rect: [x, y, w, h],
    angle,
    orientation: ((quarter % 360) + 360) % 360,
    flip: { x: flip === "x" || flip === "xy", y: flip === "y" || flip === "xy" },
    part: partWithin(raw.part),
    corners,
  };
}

function audioItem(raw: JsonObject, at: Place, ctx: Ctx): PlaceholderItem | null {
  // XNotes plays recordings from assets/audio-* and drops a clip without one (CanvasCodec.kt:1205).
  const asset = str(raw.asset) ?? "";
  if (!asset.startsWith("assets/audio-") || !ctx.entries.has(asset)) return null;
  const r = rect(raw.rect);
  let box: [number, number, number, number];
  if (r && r[2] > 0 && r[3] > 0) box = r;
  else {
    // AudioItem.boxAt (AudioItem.kt:91): centred on the canvas origin, or at a page's corner (DocumentCodec.kt:1757).
    const w = (AUDIO_MM.w / 25.4) * ctx.dpi;
    const h = (AUDIO_MM.h / 25.4) * ctx.dpi;
    box = at.page === null ? [-w / 2, -h / 2, w, h] : [0, 0, w, h];
  }
  const b = emptyBounds();
  growFinite(b, box[0] + at.dx, box[1] + at.dy);
  growFinite(b, box[0] + box[2] + at.dx, box[1] + box[3] + at.dy);
  ctx.warn(NOTES.audio);
  return placeholder(raw, at, "audio", settled(b));
}

function tapeItem(raw: JsonObject, at: Place, ctx: Ctx): TapeItem | null {
  // CanvasCodec.buildTape (CanvasCodec.kt:913): no tape without the points it runs along.
  const all = points(raw.points);
  if (!all) return null;
  const modeId = str(raw.mode);
  const mode = TAPE_MODES.find((m) => m === modeId) ?? "straight";
  // A note reads `width` as a text box's first (DocumentCodec.kt:1266): present but unreadable is 300.
  const w = at.page !== null && Object.hasOwn(raw, "width") ? numOr(raw.width, 300) : num(raw.width);
  let width = w !== null && Number.isFinite(w) && w > 0 ? w : TAPE_DEFAULT_WIDTH;
  if (width > ctx.limits.maxTapeWidth) {
    width = ctx.limits.maxTapeWidth;
    ctx.warn(ctx.notes.tapeWidth);
  }
  let pts = all;
  if (mode !== "freehand") pts = all.slice(0, 2);
  else if (all.length > MAX_TAPE_POINTS) {
    pts = all.slice(0, MAX_TAPE_POINTS);
    ctx.warn(NOTES.tapePoints);
  }
  const placed = pts.map((q) => ({ x: q.x + at.dx, y: q.y + at.dy }));
  for (const q of placed) growFinite(emptyBounds(), q.x, q.y);
  const shape: TapeShape = { mode, points: placed, width };
  const patternId = str(raw.pattern);
  const pattern = TAPE_PATTERNS.find((t) => t === patternId) ?? "solid";
  const c = rgba(raw.rgba) ?? LEGACY_INK;
  const cover: Rgba = [c[0], c[1], c[2], 255]; // TapeItem.coverColor (TapeItem.kt:127): always opaque
  const body = tapeBody(shape);
  let marks: Point[][] = [];
  if (tapePatternSize(shape, pattern) > MAX_TAPE_MARKS) ctx.warn(NOTES.tapeMarks);
  else marks = tapePattern(shape, pattern);
  let outline: TapeLine[] | null = tapeOutline(shape, MAX_TAPE_OUTLINE_WORK);
  if (!outline) {
    outline = body.map((piece) => ({ pts: piece, closed: true }));
    ctx.warn(NOTES.tapeOutline);
  }
  // TapeItem.bounds = TapeGeometry.bounds (TapeItem.kt:152).
  const r = tapeBounds(shape);
  const b = emptyBounds();
  growFinite(b, r.x, r.y);
  growFinite(b, r.x + r.w, r.y + r.h);
  return {
    kind: "tape",
    ...baseOf(raw, at),
    bounds: settled(b),
    body,
    marks,
    outline,
    color: cover,
    printColor: tapePrintColor(cover),
  };
}

function textItem(raw: JsonObject, at: Place): TextItem | null {
  // DocumentCodec.buildText (DocumentCodec.kt:1795); a box with no words is dropped (DocumentCodec.kt:1338).
  const text = str(raw.text) ?? "";
  if (!text.trim()) return null;
  const pos = point(raw.pos) ?? { x: 0, y: 0 };
  const x = pos.x + at.dx;
  const y = pos.y + at.dy;
  const pt = numOr(raw.point_size, 13); // TextItem.DEFAULT_POINT_SIZE (TextItem.kt:341)
  const fontSize = ptToPx(Number.isFinite(pt) && pt > 0 ? pt : 13);
  const font = fontFor(str(raw.font_face) ?? "");
  const lineHeight = fontSize * 1.25;
  // TextItem.typeset (TextItem.kt:198-206): a hugging box is as wide as its text and wraps nothing.
  const hugs = boolOr(raw.auto_width, false);
  const width = hugs
    ? Math.max(Math.ceil(naturalWidth(text, font, fontSize)) + 1, MIN_TEXT_WIDTH)
    : Math.max(numOr(raw.width, 300), MIN_TEXT_WIDTH); // TextItem.DEFAULT_WIDTH (TextItem.kt:340)
  const lines = hugs ? text.split("\n") : wrap(text, width, font, fontSize);
  // The laid-out text sets the height; a saved `height` is read but never used (DocumentCodec.kt:1267, 1812).
  const height = lines.length * lineHeight;
  // TextItem.bounds (TextItem.kt:213): the text inset by PAD_X, PAD_Y.
  const b = emptyBounds();
  growFinite(b, x - TEXT_PAD.x, y - TEXT_PAD.y);
  growFinite(b, x + width + TEXT_PAD.x, y + height + TEXT_PAD.y);
  return {
    kind: "text",
    ...baseOf(raw, at),
    bounds: settled(b),
    text,
    x,
    y,
    width,
    fontSize,
    font,
    color: rgba(raw.rgba) ?? DEFAULT_TEXT_COLOR,
    lines,
    lineHeight,
  };
}

/** The box an item's raw coordinates span (rect, start and end, points, stroke samples), padded by its widths. */
function rawGeometryBounds(raw: JsonObject, dx: number, dy: number): Bounds {
  const b = emptyBounds();
  const add = (x: number, y: number) => growBounds(b, x + dx, y + dy);
  const r = rect(raw.rect);
  if (r) {
    add(r[0], r[1]);
    add(r[0] + r[2], r[1] + r[3]);
  }
  for (const q of [point(raw.start), point(raw.end), ...(points(raw.points) ?? [])]) if (q) add(q.x, q.y);
  for (const s of arr(raw.samples) ?? []) {
    const a = arr(s);
    if (a) add(slot(a, 0, 0), slot(a, 1, 0));
  }
  if (isEmptyBounds(b)) return b;
  const half = (v: unknown) => Math.max(0, finite(v) ?? 0) / 2;
  const pad = half(raw.width) + half(raw.stroke_width) + half(obj(raw.config)?.base_width);
  return boundsOf(b.minX - pad, b.minY - pad, b.maxX + pad, b.maxY + pad);
}

/** A kind XNotes does not have (it skips those, CanvasCodec.kt:903): a box where its coordinates are, if any. */
function unknownItem(raw: JsonObject, at: Place, kind: string, ctx: Ctx): PlaceholderItem | null {
  const b = rawGeometryBounds(raw, at.dx, at.dy);
  if (isFiniteBox(b)) {
    ctx.warn(NOTES.unknownBox);
    return placeholder(raw, at, kind, b);
  }
  ctx.warn(NOTES.unknownSkipped);
  return null;
}

/** One manifest entry as XNotes' parseItem reads it (CanvasCodec.kt:817, DocumentCodec.kt:1244), or null. */
function readItem(raw: JsonObject, at: Place, ctx: Ctx): XItem | null {
  const kind = str(raw.kind) ?? "";
  switch (kind) {
    case "stroke":
      return strokeItem(raw, at, ctx);
    case "image":
      return imageItem(raw, at, ctx);
    case "audio":
      return audioItem(raw, at, ctx);
    case "shape":
    case "glyphs":
    case "fill":
      return shapeItem(raw, at, ctx);
    case "tape":
      return tapeItem(raw, at, ctx);
    case "text":
      // Only a note has text boxes; XNotes' canvas reader skips them (CanvasCodec.kt:903).
      return at.page === null ? null : textItem(raw, at);
    default:
      return unknownItem(raw, at, kind, ctx);
  }
}

/** Read every entry of [list] into [out]; an entry that throws is drawn as a box where it was, or left out. */
function readItems(list: unknown, page: number | null, dx: number, dy: number, ctx: Ctx, out: XItem[]): void {
  const all = arr(list);
  if (!all) return;
  for (let i = 0; i < all.length; i++) {
    const raw = obj(all[i]);
    if (!raw) continue; // parseItem skips anything but an object
    if (out.length >= ctx.limits.maxItems) {
      ctx.warn(ctx.notes.items);
      continue;
    }
    const at: Place = { key: "", index: out.length, sourceIndex: i, page, dx, dy };
    let item: XItem | null;
    try {
      item = readItem(raw, at, ctx);
    } catch {
      const b = rawGeometryBounds(raw, dx, dy);
      item = isFiniteBox(b) ? placeholder(raw, at, str(raw.kind) ?? "", b) : null;
      ctx.warn(item ? NOTES.unreadableBox : NOTES.unreadableSkipped);
    }
    if (item) out.push(item);
  }
}

// --- the archive ---

/** What unpacking an entry allocates: its declared size, or for a stored entry the bytes it is copied from. */
const entryCost = (f: UnzipFileInfo): number => (f.compression === 0 ? f.size : f.originalSize);

/** [d] in a buffer of its own, so it never holds a larger one alive (or drags it across to a worker). */
const own = (d: Uint8Array): Uint8Array =>
  d.byteOffset === 0 && d.byteLength === d.buffer.byteLength ? d : d.slice();

const tooLarge = (name: string, limits: DecodeLimits): DecodeError =>
  new DecodeError("too-large", `${name} is too large to open: it unpacks to more than ${mb(limits.maxUnzippedBytes)}.`);

/**
 * The archive's directory and its manifest. XNotes reads the first manifest.json it meets (CanvasCodec.read,
 * CanvasCodec.kt:506-509); nothing else is unpacked yet.
 */
function openArchive(name: string, bytes: Uint8Array, limits: DecodeLimits) {
  const entries = new Map<string, UnzipFileInfo>();
  let taken = false;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        if (f.name.endsWith("/")) return false;
        entries.set(f.name, f);
        if (f.name !== "manifest.json" || taken) return false;
        if (entryCost(f) > limits.maxUnzippedBytes) throw tooLarge(name, limits);
        taken = true;
        return true;
      },
    });
  } catch (e) {
    if (e instanceof DecodeError) throw e;
    throw new DecodeError("not-zip", `${name} is not an XNotes file: it could not be opened as a ZIP archive.`);
  }
  const manifest = files["manifest.json"] as Uint8Array | undefined;
  if (!manifest) throw new DecodeError("no-manifest", `${name} is not an XNotes file: it has no manifest.json.`);
  return { entries, manifest };
}

/** Unpack [names]; when one will not unpack, the rest are unpacked one by one so only that one is lost. */
function unpack(bytes: Uint8Array, names: readonly string[]): { files: Map<string, Uint8Array>; failed: string[] } {
  const files = new Map<string, Uint8Array>();
  const failed: string[] = [];
  if (!names.length) return { files, failed };
  const want = new Set(names);
  try {
    const all = unzipSync(bytes, { filter: (f) => want.has(f.name) });
    for (const n of names) {
      const d = all[n] as Uint8Array | undefined;
      if (d) files.set(n, own(d));
    }
  } catch {
    for (const n of names) {
      try {
        const d = unzipSync(bytes, { filter: (f) => f.name === n })[n] as Uint8Array | undefined;
        if (d) files.set(n, own(d));
        else failed.push(n);
      } catch {
        failed.push(n);
      }
    }
  }
  return { files, failed };
}

// --- pages and paper ---

/** A page's or the note's own style (DocumentCodec.parseStyle, DocumentCodec.kt:1630); null fields inherit. */
interface Style {
  pageColor: Rgba | null;
  template: string | null;
  patternColor: Rgba | null;
  spacing: number | null;
}

function styleOf(v: unknown): Style {
  const s = obj(v);
  if (!s) return { pageColor: null, template: null, patternColor: null, spacing: null };
  const key = str(s.template);
  const pattern = str(s.pattern);
  return {
    pageColor: rgba(s.page_color),
    template: (key !== null && TEMPLATE_KEY.test(key) ? key : null) ?? PATTERNS.find((p) => p === pattern) ?? null,
    patternColor: rgba(s.pattern_color),
    spacing: num(s.spacing),
  };
}

const isBuiltIn = (key: string): boolean => key === "lines" || key === "dots" || key === "grid";

/**
 * What a note written before each template kept its own settings let a page borrow from the note's style
 * (Document.keepBorrowedTemplateSettings, PageStyle.kt:136): the colour always, the spacing between rulings.
 */
function borrowed(page: Style, note: Style): Style {
  const noteKey = note.template ?? "none";
  const key = page.template;
  if (key === null || key === "none" || key === noteKey) return page;
  const out = { ...page, patternColor: page.patternColor ?? note.patternColor };
  if (note.template === null || (isBuiltIn(key) && isBuiltIn(noteKey))) out.spacing ??= note.spacing;
  return out;
}

/**
 * A page's paper as XNotes resolves it (PageStyle.kt:100-117): the page's own setting, else the note's while it shows
 * the same template. A ruling's spacing is its template's mm parameter (TemplateLibrary.kt:479), clamped
 * (TemplateEval.kt:36, Template.kt:79).
 */
function paperOf(page: Style, note: Style, dpi: number) {
  const template = page.template ?? note.template ?? "none";
  const levels = (note.template ?? "none") === template ? [page, note] : [page];
  const color = levels.find((l) => l.patternColor !== null)?.patternColor ?? PAGE_PATTERN_COLOR;
  const px = levels.find((l) => l.spacing !== null)?.spacing ?? null;
  const mm = px === null || Number.isNaN(px) ? RULING_MM.def : (px * 25.4) / dpi;
  return {
    template,
    pageColor: page.pageColor ?? note.pageColor,
    patternColor: color,
    spacing: (clamp(mm, RULING_MM.min, RULING_MM.max) * dpi) / 25.4,
  };
}

/** A note's pages laid out (DocumentCodec.parsePages, DocumentCodec.kt:1091), their items still to read. */
interface PageDraft {
  page: XPage;
  items: unknown;
}

function layoutPages(manifest: JsonObject, note: Style, dpi: number, writer: number, warn: Warn): PageDraft[] {
  // PageSize.A4.pixels (PageSize.kt:34): the size of a page that gives none.
  const fallback = { w: (210 / 25.4) * dpi, h: (297 / 25.4) * dpi };
  const read: { w: number; h: number; pdfPage: number | null; pdfTurn: number; style: Style; items: unknown }[] = [];
  for (const v of arr(manifest.pages) ?? []) {
    const pg = obj(v);
    if (!pg) continue;
    let w = numOr(pg.width, fallback.w);
    let h = numOr(pg.height, fallback.h);
    let pdfPage = int(pg.pdf_page);
    if (!(w > 0 && Number.isFinite(w) && h > 0 && Number.isFinite(h))) {
      // A page with no area (a broken PDF page from an older import) takes its neighbour's size.
      const prev = read.at(-1);
      w = prev?.w ?? fallback.w;
      h = prev?.h ?? fallback.h;
      pdfPage = null;
    }
    if (pdfPage !== null && pdfPage < 0) pdfPage = null;
    // PageTurn.normalize (PageTurn.kt:11), only for a PDF page.
    const turn = int(pg.pdf_turn) ?? 0;
    read.push({
      w,
      h,
      pdfPage,
      pdfTurn: pdfPage === null ? 0 : ((turn % 4) + 4) % 4,
      style: styleOf(pg.style),
      items: pg.items,
    });
  }
  if (!read.length) {
    // No pages: one blank A4 page (DocumentCodec.kt:890-892).
    read.push({ ...fallback, pdfPage: null, pdfTurn: 0, style: styleOf(null), items: null });
  } else if (writer < OWN_TEMPLATE_SETTINGS_SINCE) {
    for (const r of read) r.style = borrowed(r.style, note);
  }
  let widest = 0;
  for (const r of read) widest = Math.max(widest, r.w);
  const out: PageDraft[] = [];
  let y = 0;
  for (const r of read) {
    const x = (widest - r.w) / 2;
    const paper = paperOf(r.style, note, dpi);
    let pattern: Pattern = "none";
    if (isBuiltIn(paper.template)) pattern = paper.template as Pattern;
    else if (paper.template !== "none" && r.pdfPage === null) warn(NOTES.template);
    out.push({
      page: {
        bounds: boundsOf(x, y, x + r.w, y + r.h),
        color: paper.pageColor,
        // A PDF page shows its template only in margins and inserted room (TemplateLibrary.kt:491), not ported here.
        pattern: r.pdfPage === null ? pattern : "none",
        patternColor: paper.patternColor,
        spacing: paper.spacing,
        pdfPage: r.pdfPage,
        pdfTurn: r.pdfTurn,
      },
      items: r.items,
    });
    y += r.h + PAGE_GAP;
  }
  return out;
}

/**
 * The canvas paper as CanvasCodec.parseBackground reads it (CanvasCodec.kt:679), with CanvasBackground's defaults and
 * clamped spacing (InfiniteDocument.kt:17-31).
 */
function canvasBackground(v: unknown): Background {
  const bg = obj(v);
  const pattern = str(bg?.pattern);
  const spacing = num(bg?.spacing);
  return {
    pattern: PATTERNS.find((p) => p === pattern) ?? "grid",
    patternColor: rgba(bg?.pattern_color) ?? CANVAS_PATTERN_COLOR,
    spacing: clamp(spacing === null || Number.isNaN(spacing) ? SPACING.def : spacing, SPACING.min, SPACING.max),
    paperColor: rgba(bg?.paper_color),
  };
}

/** The note-wide paper: what a page with no style of its own shows. */
function noteBackground(note: Style, dpi: number): Background {
  const paper = paperOf(styleOf(null), note, dpi);
  return {
    pattern: isBuiltIn(paper.template) ? (paper.template as Pattern) : "none",
    patternColor: paper.patternColor,
    spacing: paper.spacing,
    paperColor: paper.pageColor,
  };
}

function mergeLimits(given: Partial<DecodeLimits> | undefined): DecodeLimits {
  const out = { ...DEFAULT_LIMITS };
  if (!given) return out;
  for (const k of Object.keys(DEFAULT_LIMITS) as (keyof DecodeLimits)[]) {
    const v = given[k];
    if (typeof v === "number" && !Number.isNaN(v)) out[k] = v;
  }
  return out;
}

/** Counts each kind of warning; [list] words them, in the order they first came up. */
function collector() {
  const counts = new Map<Note, number>();
  const warn: Warn = (n) => counts.set(n, (counts.get(n) ?? 0) + 1);
  const list = (): DocWarning[] => [...counts].map(([n, count]) => ({ code: n.code, message: n.text(count), count }));
  return { warn, list };
}

/** The picture entries the items name: only those are unpacked (XNotes resolves no other name, CanvasCodec.kt:516). */
function picturesNamed(manifest: JsonObject, format: DocFormat, entries: ReadonlyMap<string, unknown>): string[] {
  const lists = format === "xnote" ? (arr(manifest.pages) ?? []).map((p) => obj(p)?.items) : [manifest.items];
  const out = new Set<string>();
  for (const list of lists) {
    for (const v of arr(list) ?? []) {
      const it = obj(v);
      const asset = it && it.kind === "image" ? str(it.asset) : null;
      if (asset !== null && asset.startsWith("assets/image-") && entries.has(asset)) out.add(asset);
    }
  }
  return [...out];
}

/**
 * Decode an XNotes file ([fileName] is only used in messages and kept as the document's name). Throws a
 * [DecodeError] when the file cannot be opened at all; anything less is drawn as closely as it can be and noted in
 * `warnings`.
 */
export function decodeDocument(fileName: string, bytes: Uint8Array, options?: DecodeOptions): XDocument {
  const limits = mergeLimits(options?.limits);
  if (bytes.length > limits.maxFileBytes) {
    throw new DecodeError(
      "too-large",
      `${fileName} is too large to open (${mb(bytes.length)}; the limit is ${mb(limits.maxFileBytes)}).`,
    );
  }
  const archive = openArchive(fileName, bytes, limits);
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(archive.manifest));
  } catch {
    throw new DecodeError("bad-json", `${fileName} is damaged: its manifest.json could not be read.`);
  }
  const manifest = obj(parsed);
  if (!manifest) throw new DecodeError("bad-json", `${fileName} is damaged: its manifest.json is not an object.`);
  const formatId = manifest.format;
  if (formatId !== "xcanvas" && formatId !== "xnote") {
    const said = typeof formatId === "string" ? `"${formatId}"` : "missing";
    throw new DecodeError("unsupported-format", `${fileName} is not an XNotes canvas or note (its format is ${said}).`);
  }
  const format: DocFormat = formatId;
  const { warn, list } = collector();
  // XNotes writes version 1 and never reads it back (CanvasCodec.kt:138); another number is a newer, untested file.
  const version = finite(manifest.version) ?? 0;
  if (version !== 1) {
    const says = manifest.version === undefined ? "does not say which" : `uses XNotes file format ${version}, not the`;
    warn({
      code: "untested-version",
      text: () => `${fileName} ${says} format RevealNotes was tested with (1), so some things may look different.`,
    });
  }
  // CanvasCodec.kt:665-667, DocumentCodec.kt:1051-1053; a dpi below 1 cannot size anything, so it reads as the default.
  const writer = int(manifest.writer);
  const dpiRead = intOr(manifest.dpi, DEFAULT_DPI);
  const dpi = dpiRead > 0 ? dpiRead : DEFAULT_DPI;

  let background: Background;
  let drafts: PageDraft[] | null = null;
  if (format === "xnote") {
    const noteStyle = styleOf(manifest.style);
    background = noteBackground(noteStyle, dpi);
    drafts = layoutPages(manifest, noteStyle, dpi, writer ?? 0, warn);
  } else {
    background = canvasBackground(manifest.background);
  }

  // Unpack the pictures (CanvasCodec.kt:516) and, for a note with PDF pages, the PDF (DocumentCodec.kt:818).
  const names = picturesNamed(manifest, format, archive.entries);
  const pdfName = "assets/source.pdf";
  if (drafts?.some((d) => d.page.pdfPage !== null) && archive.entries.has(pdfName)) names.push(pdfName);
  let declared = archive.manifest.length;
  for (const n of names) declared += entryCost(archive.entries.get(n) as UnzipFileInfo);
  if (declared > limits.maxUnzippedBytes) throw tooLarge(fileName, limits);
  const { files, failed } = unpack(bytes, names);
  // fflate sizes each output by its declared size, so this only confirms what was checked above.
  let used = archive.manifest.length;
  for (const d of files.values()) used += d.length;
  if (used > limits.maxUnzippedBytes) throw tooLarge(fileName, limits);
  if (failed.includes(pdfName)) warn(NOTES.pdfDamaged);
  const assets = new Map<string, XAsset>();
  for (const [n, d] of files) if (n !== pdfName) assets.set(n, { name: n, mime: mimeFor(n), bytes: d });

  const ctx: Ctx = {
    limits,
    notes: limitNotes(limits),
    dpi,
    entries: new Set(archive.entries.keys()),
    assets,
    damaged: new Set(failed),
    warn,
  };
  const items: XItem[] = [];
  if (drafts) {
    drafts.forEach((d, i) => readItems(d.items, i, d.page.bounds.minX, d.page.bounds.minY, ctx, items));
  } else {
    readItems(manifest.items, null, 0, 0, ctx, items);
  }

  const keys = itemKeys(items);
  for (let i = 0; i < items.length; i++) items[i].key = keys[i];
  const bounds = emptyBounds();
  for (const it of items) unionInto(bounds, it.bounds);
  for (const d of drafts ?? []) unionInto(bounds, d.page.bounds);
  return {
    format,
    name: fileName,
    version,
    writer,
    dpi,
    background,
    pages: drafts ? drafts.map((d) => d.page) : null,
    items,
    assets,
    pdfBytes: files.get(pdfName) ?? null,
    bounds: isEmptyBounds(bounds) ? boundsOf(0, 0, 1000, 1000) : bounds,
    signature: documentSignature(format, keys),
    warnings: list(),
  };
}
