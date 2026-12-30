/**
 * The decoded XNotes document: what an .xcanvas (infinite canvas) or .xnote (paged notebook) contains,
 * with drawing geometry already built. Decoding never changes or re-writes the original file.
 */
import type { Rgba } from "../core/color";
import type { Bounds, Point } from "../core/geometry";
import type { LabelDraw } from "../ink/shapes/item";
import type { ShapePath } from "../ink/shapes/types";
import type { RibbonGeometry } from "../ink/stroke/engine";

/** Which XNotes file: an infinite canvas (.xcanvas) or a paged notebook (.xnote). */
export type DocFormat = "xcanvas" | "xnote";

/** The ruling printed on the paper. */
export type Pattern = "none" | "lines" | "dots" | "grid";

/** The paper behind the drawing: a canvas's background, or what a note's pages show unless they say otherwise. */
export interface Background {
  pattern: Pattern;
  patternColor: Rgba;
  /**
   * Ruling period in content px. A canvas clamps it to 16..200 like XNotes; a note's is its template's spacing in mm
   * at the note's dpi, clamped in mm (2.709333..33.866667 mm, which is 16..200 px at 150 dpi).
   */
  spacing: number;
  /** null = the theme's paper colour. */
  paperColor: Rgba | null;
}

interface ItemBase {
  /**
   * Stable identity derived from the item's own content (XNotes stores no ids): `${rawKind}_${14 hex digits}`,
   * with `-2`, `-3`… for exact duplicates in z-order. Reordering keeps keys; editing or moving an item changes its key.
   * Identical to RevealNotes 1.x object ids, so old lessons map straight across.
   */
  key: string;
  /** Position in the flattened document = z-order (later items paint on top; pages in order for .xnote). */
  index: number;
  /** Index in the item's source list in manifest.json (`items`, or `pages[n].items`), counting skipped entries. */
  sourceIndex: number;
  /** 0-based page of an .xnote item; null on an infinite canvas. */
  page: number | null;
  /** The item's JSON exactly as stored in the file. Never mutated. */
  raw: Readonly<Record<string, unknown>>;
  /** Drawn extent in document coordinates, ink width included; empty (core isEmptyBounds) when it draws nothing. */
  bounds: Bounds;
}

/** A pen stroke, with the ribbon XNotes paints already built. */
export interface StrokeItem extends ItemBase {
  kind: "stroke";
  /** pen | dashed | calligraphy | speed | taper | highlighter (any other XNotes tool id draws as plain ink). */
  tool: string;
  /** Opaque ink colour; transparency lives in [alpha]. */
  color: Rgba;
  /**
   * 0..1, composited once per stroke (Stroke.renderColor): the rgba alpha scaled by highlighter_alpha for the
   * highlighter, else by config.opacity when set, truncated to a whole 0..255 step; 1 for neon ink.
   */
  alpha: number;
  blend: GlobalCompositeOperation;
  dashed: { width: number; on: number; gap: number } | null;
  ribbon: RibbonGeometry;
  /** Neon glow: strength 0..1 and the two bloom radii (content px); null for plain ink and the highlighter. */
  neon: { strength: number; wide: number; tight: number } | null;
  /** Room-cut edges [x, y, nx, ny]: ink past an edge (along its normal) is hidden. */
  cuts: [number, number, number, number][];
}

/** Shapes, connectors, drawn text (glyphs) and colour fills: XNotes' role-tagged paths. */
export interface ShapeItem extends ItemBase {
  kind: "shape";
  /** Kind id, e.g. "rectangle", "arrow", "connector". */
  shapeKind: string;
  /** Document space. */
  paths: ShapePath[];
  stroke: Rgba;
  width: number;
  fill: Rgba | null;
  dash: [number, number] | null;
  /** Neon glow strength 0..1, or null. */
  neon: number | null;
  label: LabelDraw | null;
}

/** A picture in its frame, turned about the frame centre (XNotes ImageItem). */
export interface ImageItem extends ItemBase {
  kind: "image";
  /** Asset entry name in the ZIP, e.g. "assets/image-001.png". */
  asset: string;
  /** The unturned frame [x, y, w, h]. */
  rect: [number, number, number, number];
  /** Radians about the frame centre. */
  angle: number;
  /** Quarter turns of the picture inside the frame, in degrees (0/90/180/270). */
  orientation: number;
  flip: { x: boolean; y: boolean };
  /** Crop: the shown part as fractions [x, y, w, h] of the picture, or null for all of it. */
  part: [number, number, number, number] | null;
  /** Frame corners in document space (turned). */
  corners: Point[];
}

/** Masking tape: an opaque strip over the ink that the presenter can peel back. */
export interface TapeItem extends ItemBase {
  kind: "tape";
  /** Convex body pieces; their union is the tape. */
  body: Point[][];
  /** Printed pattern polygons. */
  marks: Point[][];
  /** What shows once peeled: the dashed edge. */
  outline: { pts: Point[]; closed: boolean }[];
  color: Rgba;
  printColor: Rgba;
}

/** A text box (.xnote only). Lines are wrapped at decode time. */
export interface TextItem extends ItemBase {
  kind: "text";
  text: string;
  x: number;
  y: number;
  width: number;
  /** Content px. */
  fontSize: number;
  font: string;
  color: Rgba;
  lines: string[];
  lineHeight: number;
}

/** An item this reader cannot draw exactly (audio, unknown kinds): shown as its bounding box. */
export interface PlaceholderItem extends ItemBase {
  kind: "placeholder";
  /** The `kind` string from the file. */
  rawKind: string;
}

/** Every kind of item a decoded document holds. */
export type XItem = StrokeItem | ShapeItem | ImageItem | TapeItem | TextItem | PlaceholderItem;

/** Where a decoded item goes: its identity, its place in the document, and the offset of the page it sits on. */
export interface ItemPlace {
  key: string;
  index: number;
  sourceIndex: number;
  page: number | null;
  /** Document offset of the item's page (an .xnote stores page coordinates); 0 on a canvas. */
  dx?: number;
  dy?: number;
}

/** One page of an .xnote, placed in document coordinates (pages stack vertically). */
export interface XPage {
  bounds: Bounds;
  /** null = theme paper. */
  color: Rgba | null;
  pattern: Pattern;
  patternColor: Rgba;
  spacing: number;
  /** Page of the note's PDF drawn as this page's backdrop (0-based), or null. */
  pdfPage: number | null;
  /** Quarter turns clockwise applied to the PDF page. */
  pdfTurn: number;
}

/** A file carried inside the archive (a picture), with its MIME type. */
export interface XAsset {
  name: string;
  mime: string;
  bytes: Uint8Array;
}

/** Something the reader approximated or skipped, counted per kind of problem. */
export interface DocWarning {
  code: "untested-version" | "approximated" | "skipped" | "unreadable-item" | "template" | "limit";
  message: string;
  count: number;
}

/** A decoded .xcanvas or .xnote: its items in z-order, its pages and paper, and what the reader had to approximate. */
export interface XDocument {
  format: DocFormat;
  /** File name the document was opened from, e.g. "lecture.xcanvas". */
  name: string;
  /** manifest.json `version`. */
  version: number;
  /** manifest.json `writer` (XNotes build), when present. */
  writer: number | null;
  dpi: number;
  background: Background;
  /** Pages of an .xnote, stacked vertically; null for an infinite canvas. */
  pages: XPage[] | null;
  /** Every drawable item in z-order. */
  items: XItem[];
  /** Image assets by ZIP entry name. */
  assets: ReadonlyMap<string, XAsset>;
  /** The source PDF behind PDF-backed .xnote pages, else null. */
  pdfBytes: Uint8Array | null;
  /** Union of all items and pages. Never empty: a blank document gets a 1000×1000 box at the origin. */
  bounds: Bounds;
  /**
   * Fingerprint of the drawing: a hash of the format and every item key in z-order. It changes when ink is added,
   * removed, edited or reordered, but not when XNotes only re-saves the view, groups or locks.
   */
  signature: string;
  warnings: DocWarning[];
}

/** How to decode: [limits] override [DEFAULT_LIMITS] one by one. */
export interface DecodeOptions {
  limits?: Partial<DecodeLimits>;
}

/** Safety limits for untrusted files. Exceeding one fails the load (or skips the item) with a clear message. */
export interface DecodeLimits {
  /** Compressed file size. */
  maxFileBytes: number;
  /** Total uncompressed size of the entries we read. */
  maxUnzippedBytes: number;
  maxItems: number;
  maxSamplesPerStroke: number;
  /** Tick/segment counts in parametric shapes (axes, number lines). */
  maxShapeCount: number;
  /** Tape width in content px. */
  maxTapeWidth: number;
}

/** The limits a file is held to unless [DecodeOptions.limits] says otherwise. */
export const DEFAULT_LIMITS: DecodeLimits = {
  maxFileBytes: 256 * 1024 * 1024,
  maxUnzippedBytes: 768 * 1024 * 1024,
  maxItems: 200_000,
  maxSamplesPerStroke: 200_000,
  maxShapeCount: 1_000,
  maxTapeWidth: 4_000,
};

/** Why a file could not be opened at all. */
export type DecodeErrorCode = "not-zip" | "no-manifest" | "bad-json" | "unsupported-format" | "too-large";

/** A file that cannot be opened at all; the message says why, in words fit to show the user. */
export class DecodeError extends Error {
  readonly code: DecodeErrorCode;
  constructor(code: DecodeErrorCode, message: string) {
    super(message);
    this.name = "DecodeError";
    this.code = code;
  }
}
