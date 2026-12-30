/**
 * The lesson: how the ink of one XNotes document is revealed, step by step. The document itself is never
 * changed; a lesson only refers to its items by their content keys (see format/identity.ts).
 *
 * Every lesson value is immutable. Edits go through `changes.ts` so they can be undone.
 */
import type { Bounds } from "../core/geometry";
import type { DocFormat } from "../format/types";

/** A document item's content key, or the id of ink drawn in RevealNotes ("ink_…"). */
export type ItemKey = string;

/** "step_…" */
export type StepId = `step_${string}`;

/**
 * Where an item shows:
 * - a step id: hidden until that step is revealed;
 * - "always": visible from the start;
 * - "hidden": never shown (erased in RevealNotes; the document keeps it).
 *
 * An item with no placement is not in any step yet: left out while making steps, or added in XNotes later. When
 * presenting it shows from the start, or is kept back until it is placed (LessonSettings.unplaced).
 */
export type Placement = StepId | "always" | "hidden";

/** Ink not in any step, when presenting: shown from the start, or kept back until it is put in a step. */
export const UNPLACED_INK = ["show", "hide"] as const;
export type UnplacedInk = (typeof UNPLACED_INK)[number];

export const REVEAL_STYLES = ["fade", "write", "rise", "pop", "wipe", "roll", "instant"] as const;
export type RevealStyle = (typeof REVEAL_STYLES)[number];

export const PAPERS = ["auto", "light", "dark"] as const;
/** "auto" follows the document's own paper colour. */
export type Paper = (typeof PAPERS)[number];

/** The ruling on the paper, whatever the notes had: dots, a grid, lines, or none ("plain"). */
export const BACKGROUNDS = ["dots", "grid", "lines", "plain"] as const;
export type BackgroundChoice = (typeof BACKGROUNDS)[number];

export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;

export interface Step {
  readonly id: StepId;
  /** As typed. Empty shows as "Step n". */
  readonly title: string;
  /** Speaker notes, shown only on the presenter's screen. */
  readonly notes: string;
  /** Reveal animation of this step; null = the lesson's. */
  readonly style: RevealStyle | null;
  /** Where the presenter's camera frames this step (document coordinates); null = follow the ink. */
  readonly view: Bounds | null;
}

/** Ink drawn in RevealNotes on top of the document. */
export interface OverlayInk {
  /** "ink_…" */
  readonly id: ItemKey;
  /** The .xnote page it was drawn on (its samples are then page-local), or null for document coordinates. */
  readonly page: number | null;
  /** XNotes stroke JSON (format/decode.ts newStrokeRaw), so it draws exactly like XNotes ink. */
  readonly raw: Readonly<Record<string, unknown>>;
}

/** How the camera frames the lesson when presenting: the page's width across the screen, or whole steps. */
export const FITS = ["width", "page"] as const;
export type Fit = (typeof FITS)[number];

/** Presenting choices a lesson carries (into an exported page too); the presenter can change them for a session. */
export interface PresentSettings {
  readonly fit: Fit;
  /** The camera goes to each step as it appears; off, it stays where the presenter puts it. */
  readonly follow: boolean;
  /** "#rrggbb" */
  readonly laserColor: string;
  /** How long a laser line stays after the pointer lifts. */
  readonly laserSeconds: number;
  readonly penColor: string;
  readonly highlighterColor: string;
}

export const MIN_LASER_SECONDS = 0.5;
export const MAX_LASER_SECONDS = 10;

export const DEFAULT_PRESENT: PresentSettings = {
  fit: "width",
  follow: true,
  laserColor: "#ff3b3b",
  laserSeconds: 2,
  penColor: "#e5353b",
  highlighterColor: "#ffd400",
};

export interface LessonSettings {
  readonly paper: Paper;
  readonly background: BackgroundChoice;
  /** Default reveal animation. */
  readonly style: RevealStyle;
  /** Animation pace: 0.5 = half speed, 2 = double. */
  readonly speed: number;
  /** Text kept in a corner while presenting and in exports, e.g. the teacher's name; empty = none. */
  readonly watermark: string;
  /** Ink not in any step: shown from the start (so nothing forgotten goes missing), or kept back. */
  readonly unplaced: UnplacedInk;
  readonly present: PresentSettings;
}

export const MAX_WATERMARK = 120;

/** The document version the lesson was last matched against. */
export interface LessonSource {
  /** File name, e.g. "lecture.xcanvas". */
  readonly name: string;
  readonly format: DocFormat;
  /** XDocument.signature. */
  readonly signature: string;
  readonly itemCount: number;
}

export interface Lesson {
  /** "lesson_…" */
  readonly id: string;
  readonly title: string;
  /** ISO 8601. */
  readonly createdAt: string;
  /** ISO 8601. Set by the store when it saves, not by edits. */
  readonly updatedAt: string;
  readonly source: LessonSource;
  readonly settings: LessonSettings;
  /** In reveal order. */
  readonly steps: readonly Step[];
  readonly placements: ReadonlyMap<ItemKey, Placement>;
  /** RevealNotes ink, drawn above the document in this order. */
  readonly overlay: readonly OverlayInk[];
}

export const DEFAULT_SETTINGS: LessonSettings = {
  paper: "auto",
  background: "dots",
  style: "fade",
  speed: 1,
  watermark: "",
  unplaced: "show",
  present: DEFAULT_PRESENT,
};

export const isStepId = (p: string | null | undefined): p is StepId => typeof p === "string" && p.startsWith("step_");

export const isInkKey = (key: ItemKey): boolean => key.startsWith("ink_");

/** "Step 3" for an untitled third step. */
export const stepLabel = (step: Step, index: number): string => step.title.trim() || `Step ${index + 1}`;

export const newStep = (id: StepId, title = ""): Step => ({ id, title, notes: "", style: null, view: null });
