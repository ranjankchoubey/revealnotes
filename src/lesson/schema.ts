/**
 * The lesson file format (lesson.json inside a .revealnotes bundle, and the record kept in the browser library).
 * Reading is strict about structure and forgiving about details: a bad field falls back to its default and is
 * reported, so one odd value never loses a teacher's lesson.
 */
import { z } from "zod";
import { newId } from "../core/id";
import { clamp } from "../core/math";
import {
  BACKGROUNDS,
  DEFAULT_PRESENT,
  DEFAULT_SETTINGS,
  FITS,
  MAX_LASER_SECONDS,
  MIN_LASER_SECONDS,
  MAX_SPEED,
  MAX_WATERMARK,
  MIN_SPEED,
  PAPERS,
  REVEAL_STYLES,
  isStepId,
  type ItemKey,
  type Lesson,
  type OverlayInk,
  type Placement,
  type Step,
  type StepId,
} from "./model";

export const LESSON_FORMAT = "revealnotes-lesson";
export const LESSON_SCHEMA = 2;

export class LessonFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LessonFileError";
  }
}

const finite = z.number().refine(Number.isFinite);
const BoundsZ = z.object({ minX: finite, minY: finite, maxX: finite, maxY: finite });

const StepZ = z.object({
  id: z
    .string()
    .regex(/^step_[\w-]{1,64}$/)
    .transform((v) => v as StepId),
  title: z.string().max(500).catch(""),
  notes: z.string().max(50_000).catch(""),
  style: z.enum(REVEAL_STYLES).nullable().catch(null),
  view: BoundsZ.nullable().catch(null),
});

const OverlayZ = z.object({
  id: z.string().regex(/^ink_[\w-]{1,64}$/),
  page: z.number().int().min(0).nullable().catch(null),
  raw: z.record(z.string(), z.unknown()).refine((r) => r.kind === "stroke", "not a stroke"),
});

const hex = (fallback: string) =>
  z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .transform((v) => v.toLowerCase())
    .catch(fallback);

const PresentZ = z.object({
  fit: z.enum(FITS).catch(DEFAULT_PRESENT.fit),
  follow: z.boolean().catch(DEFAULT_PRESENT.follow),
  laserColor: hex(DEFAULT_PRESENT.laserColor),
  laserSeconds: finite.catch(DEFAULT_PRESENT.laserSeconds).transform((v) => clamp(v, MIN_LASER_SECONDS, MAX_LASER_SECONDS)),
  penColor: hex(DEFAULT_PRESENT.penColor),
  highlighterColor: hex(DEFAULT_PRESENT.highlighterColor),
});

const SettingsZ = z.object({
  paper: z.enum(PAPERS).catch(DEFAULT_SETTINGS.paper),
  background: z.enum(BACKGROUNDS).catch(DEFAULT_SETTINGS.background),
  style: z.enum(REVEAL_STYLES).catch(DEFAULT_SETTINGS.style),
  speed: finite.catch(DEFAULT_SETTINGS.speed).transform((v) => clamp(v, MIN_SPEED, MAX_SPEED)),
  watermark: z
    .string()
    .catch(DEFAULT_SETTINGS.watermark)
    .transform((v) => v.trim().slice(0, MAX_WATERMARK)),
  present: PresentZ.catch(DEFAULT_PRESENT),
});

const iso = z.iso.datetime({ offset: true });

const LessonFileZ = z.object({
  format: z.literal(LESSON_FORMAT),
  schema: z.literal(LESSON_SCHEMA),
  id: z.string().regex(/^lesson_[\w-]{1,64}$/).catch(() => newId("lesson")),
  title: z.string().max(500).catch("Untitled lesson"),
  createdAt: iso.catch(() => new Date().toISOString()),
  updatedAt: iso.catch(() => new Date().toISOString()),
  source: z.object({
    name: z.string().max(1000),
    format: z.enum(["xcanvas", "xnote"]),
    signature: z.string().max(200),
    itemCount: z.number().int().min(0),
  }),
  settings: SettingsZ.catch(DEFAULT_SETTINGS),
  steps: z.array(z.unknown()).max(5_000),
  placements: z.record(z.string(), z.unknown()),
  overlay: z.array(z.unknown()).catch([]),
});

/** The JSON form of a lesson. */
export interface LessonJson {
  format: typeof LESSON_FORMAT;
  schema: typeof LESSON_SCHEMA;
  /** Writer, for support: "RevealNotes 2.0.0". */
  app: string;
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  source: Lesson["source"];
  settings: Lesson["settings"];
  steps: Step[];
  placements: Record<ItemKey, Placement>;
  overlay: OverlayInk[];
}

export function lessonToJson(lesson: Lesson, app = "RevealNotes"): LessonJson {
  return {
    format: LESSON_FORMAT,
    schema: LESSON_SCHEMA,
    app,
    id: lesson.id,
    title: lesson.title,
    createdAt: lesson.createdAt,
    updatedAt: lesson.updatedAt,
    source: { ...lesson.source },
    settings: { ...lesson.settings },
    steps: lesson.steps.map((s) => ({ ...s })),
    placements: Object.fromEntries(lesson.placements),
    overlay: lesson.overlay.map((o) => ({ ...o })),
  };
}

/** Read a lesson. Throws LessonFileError when it is not a lesson or cannot be used; minor problems become warnings. */
export function lessonFromJson(value: unknown): { lesson: Lesson; warnings: string[] } {
  if (!value || typeof value !== "object") throw new LessonFileError("This is not a RevealNotes lesson.");
  const head = value as { format?: unknown; schema?: unknown };
  if (head.format !== LESSON_FORMAT) throw new LessonFileError("This is not a RevealNotes lesson.");
  if (typeof head.schema === "number" && head.schema > LESSON_SCHEMA) {
    throw new LessonFileError("This lesson was saved by a newer RevealNotes. Update the app to open it.");
  }
  const parsed = LessonFileZ.safeParse(value);
  if (!parsed.success) throw new LessonFileError(`This lesson file is damaged.\n${z.prettifyError(parsed.error)}`);
  const f = parsed.data;
  const warnings: string[] = [];
  const note = (n: number, what: string) => {
    if (n > 0) warnings.push(`${n} ${what}`);
  };

  const steps: Step[] = [];
  const stepIds = new Set<string>();
  let badSteps = 0;
  for (const raw of f.steps) {
    const s = StepZ.safeParse(raw);
    if (!s.success || stepIds.has(s.data.id)) {
      badSteps++;
      continue;
    }
    stepIds.add(s.data.id);
    steps.push(s.data);
  }
  note(badSteps, badSteps === 1 ? "damaged step was skipped." : "damaged steps were skipped.");

  const overlay: OverlayInk[] = [];
  const inkIds = new Set<string>();
  let badInk = 0;
  for (const raw of f.overlay) {
    const o = OverlayZ.safeParse(raw);
    if (!o.success || inkIds.has(o.data.id)) {
      badInk++;
      continue;
    }
    inkIds.add(o.data.id);
    overlay.push(o.data);
  }
  note(badInk, badInk === 1 ? "damaged pen stroke was skipped." : "damaged pen strokes were skipped.");

  const placements = new Map<ItemKey, Placement>();
  let lost = 0;
  for (const [key, p] of Object.entries(f.placements)) {
    if (p === "always" || p === "hidden" || (typeof p === "string" && isStepId(p) && stepIds.has(p))) {
      placements.set(key, p);
    } else {
      lost++;
    }
  }
  note(lost, lost === 1 ? "item referred to a missing step; it is now new ink to place." : "items referred to missing steps; they are now new ink to place.");

  return {
    lesson: {
      id: f.id,
      title: f.title,
      createdAt: f.createdAt,
      updatedAt: f.updatedAt,
      source: f.source,
      settings: f.settings,
      steps,
      placements,
      overlay,
    },
    warnings,
  };
}
