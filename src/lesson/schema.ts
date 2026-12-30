/**
 * The lesson file format (lesson.json inside a .revealnotes bundle, and the record kept in the browser library).
 * Reading is strict about structure and forgiving about details: a bad field falls back to its default and is
 * reported, so one odd value never loses a teacher's lesson.
 */
import * as z from "zod/mini";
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
  UNPLACED_INK,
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

// zod's small build ("mini"): the same checks in a fraction of the code, which matters in exported pages.
// z.number() takes finite numbers only.
const BoundsZ = z.object({ minX: z.number(), minY: z.number(), maxX: z.number(), maxY: z.number() });

/** A string of at most [max] characters. */
const text = (max: number) => z.string().check(z.maxLength(max));
/** [schema], with values that fail it replaced by [fallback]; then changed by [fix]. */
const mended = <T extends z.ZodMiniType>(schema: T, fallback: z.output<T>, fix?: (v: z.output<T>) => z.output<T>) =>
  fix ? z.pipe(z.catch(schema, fallback), z.transform(fix)) : z.catch(schema, fallback);

const StepZ = z.object({
  id: z.pipe(z.string().check(z.regex(/^step_[\w-]{1,64}$/)), z.transform((v) => v as StepId)),
  title: mended(text(500), ""),
  notes: mended(text(50_000), ""),
  style: mended(z.nullable(z.enum(REVEAL_STYLES)), null),
  view: mended(z.nullable(BoundsZ), null),
});

const OverlayZ = z.object({
  id: z.string().check(z.regex(/^ink_[\w-]{1,64}$/)),
  page: mended(z.nullable(z.int().check(z.minimum(0))), null),
  raw: z.record(z.string(), z.unknown()).check(z.refine((r) => r.kind === "stroke", "not a stroke")),
});

const hex = (fallback: string) => mended(z.string().check(z.regex(/^#[0-9a-f]{6}$/i)), fallback, (v) => v.toLowerCase());

const PresentZ = z.object({
  fit: mended(z.enum(FITS), DEFAULT_PRESENT.fit),
  follow: mended(z.boolean(), DEFAULT_PRESENT.follow),
  laserColor: hex(DEFAULT_PRESENT.laserColor),
  laserSeconds: mended(z.number(), DEFAULT_PRESENT.laserSeconds, (v) => clamp(v, MIN_LASER_SECONDS, MAX_LASER_SECONDS)),
  penColor: hex(DEFAULT_PRESENT.penColor),
  highlighterColor: hex(DEFAULT_PRESENT.highlighterColor),
});

const SettingsZ = z.object({
  paper: mended(z.enum(PAPERS), DEFAULT_SETTINGS.paper),
  background: mended(z.enum(BACKGROUNDS), DEFAULT_SETTINGS.background),
  style: mended(z.enum(REVEAL_STYLES), DEFAULT_SETTINGS.style),
  speed: mended(z.number(), DEFAULT_SETTINGS.speed, (v) => clamp(v, MIN_SPEED, MAX_SPEED)),
  watermark: mended(z.string(), DEFAULT_SETTINGS.watermark, (v) => v.trim().slice(0, MAX_WATERMARK)),
  unplaced: mended(z.enum(UNPLACED_INK), DEFAULT_SETTINGS.unplaced),
  present: mended(PresentZ, DEFAULT_PRESENT),
});

const iso = z.iso.datetime({ offset: true });

const LessonFileZ = z.object({
  format: z.literal(LESSON_FORMAT),
  schema: z.literal(LESSON_SCHEMA),
  id: z.catch(z.string().check(z.regex(/^lesson_[\w-]{1,64}$/)), () => newId("lesson")),
  title: mended(text(500), "Untitled lesson"),
  createdAt: z.catch(iso, () => new Date().toISOString()),
  updatedAt: z.catch(iso, () => new Date().toISOString()),
  source: z.object({
    name: text(1000),
    format: z.enum(["xcanvas", "xnote"]),
    signature: text(200),
    itemCount: z.int().check(z.minimum(0)),
  }),
  settings: mended(SettingsZ, DEFAULT_SETTINGS),
  steps: z.array(z.unknown()).check(z.maxLength(5_000)),
  placements: z.record(z.string(), z.unknown()),
  overlay: mended(z.array(z.unknown()), []),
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
