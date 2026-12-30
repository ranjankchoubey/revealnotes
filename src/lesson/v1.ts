/**
 * Importing RevealNotes 1.x steps files ("lecture.xcanvas.reveal.json"). 1.x object ids are the same content keys
 * v2 uses, so most items match directly; items edited since are found again by the box 1.x saved with them.
 */
import * as z from "zod/mini";
import { newId } from "../core/id";
import { clamp } from "../core/math";
import { createLesson } from "./create";
import { matchItems, type MatchItem, type RebaseReport } from "./match";
import {
  DEFAULT_SETTINGS,
  MAX_SPEED,
  MIN_SPEED,
  REVEAL_STYLES,
  newStep,
  type ItemKey,
  type Lesson,
  type LessonSettings,
  type LessonSource,
  type Placement,
  type Step,
} from "./model";
import { LessonFileError } from "./schema";

const OLD_SPEEDS: Record<string, number> = { slow: 0.5, normal: 1, fast: 2 };

/** Missing or unreadable: left out. */
const maybe = <T extends z.ZodMiniType>(schema: T) => z.catch(z.optional(schema), undefined);

const V1Z = z.object({
  version: z.literal(1),
  document: z.catch(z.string(), ""),
  paper: maybe(z.enum(["light", "dark"])),
  animation: maybe(
    z.object({
      style: z.catch(z.enum(REVEAL_STYLES), DEFAULT_SETTINGS.style),
      speed: z.optional(z.union([z.number(), z.string()])),
    }),
  ),
  steps: maybe(z.record(z.string(), z.catch(z.object({ name: maybe(z.string()) }), {}))),
  objects: z.record(
    z.string(),
    z.object({
      stage: z.int().check(z.minimum(0)),
      box: maybe(z.tuple([z.number(), z.number(), z.number(), z.number()])),
    }),
  ),
});

/** True for a RevealNotes 1.x steps file (parsed JSON). */
export const isV1Reveal = (value: unknown): boolean =>
  !!value && typeof value === "object" && (value as { version?: unknown }).version === 1 && "objects" in value;

function speedOf(v: number | string | undefined): number {
  const n = typeof v === "number" ? v : v === undefined ? undefined : OLD_SPEEDS[v];
  return n !== undefined && Number.isFinite(n) ? clamp(n, MIN_SPEED, MAX_SPEED) : DEFAULT_SETTINGS.speed;
}

/**
 * A v2 lesson from a 1.x steps file and the document it belongs to ([items]: the document's keys and boxes in
 * z-order). Steps keep their names exactly; stage 0 becomes "always".
 */
export function lessonFromV1(
  value: unknown,
  source: LessonSource,
  items: readonly MatchItem[],
  opts: { now?: Date; title?: string } = {},
): { lesson: Lesson; report: RebaseReport } {
  const parsed = V1Z.safeParse(value);
  if (!parsed.success) throw new LessonFileError(`This RevealNotes 1 steps file is damaged.\n${z.prettifyError(parsed.error)}`);
  const v1 = parsed.data;

  const names = new Map<number, string>();
  for (const [k, s] of Object.entries(v1.steps ?? {})) {
    const n = Number(k);
    if (Number.isInteger(n) && n > 0 && s.name?.trim()) names.set(n, s.name.trim());
  }
  const stages = [...new Set([...Object.values(v1.objects).map((o) => o.stage), ...names.keys()])]
    .filter((s) => s > 0)
    .sort((a, b) => a - b);
  const stepOf = new Map<number, Step>(stages.map((s) => [s, newStep(newId("step"), names.get(s) ?? "")]));
  const placementOf = (stage: number): Placement => (stage === 0 ? "always" : stepOf.get(stage)!.id);

  const before: MatchItem[] = Object.entries(v1.objects).map(([key, o]) => ({
    key,
    bounds: o.box ? { minX: o.box[0], minY: o.box[1], maxX: o.box[2], maxY: o.box[3] } : null,
  }));
  const match = matchItems(before, items);

  const settings: LessonSettings = {
    paper: v1.paper ?? DEFAULT_SETTINGS.paper,
    background: DEFAULT_SETTINGS.background,
    style: v1.animation?.style ?? DEFAULT_SETTINGS.style,
    speed: speedOf(v1.animation?.speed),
    watermark: DEFAULT_SETTINGS.watermark,
    unplaced: DEFAULT_SETTINGS.unplaced,
    present: DEFAULT_SETTINGS.present,
  };
  const base = createLesson(source, [], { now: opts.now, title: opts.title, settings });
  const placements = new Map<ItemKey, Placement>();
  for (const key of match.same) placements.set(key, placementOf(v1.objects[key].stage));
  for (const [from, to] of match.moved) placements.set(to, placementOf(v1.objects[from].stage));

  const found = match.same.length + match.moved.size;
  const total = Math.min(before.length, items.length);
  return {
    lesson: { ...base, steps: [...stepOf.values()], placements },
    report: {
      kept: match.same.length,
      moved: match.moved.size,
      removed: match.removed.length,
      added: match.added,
      doubtful: total > 0 && found < total * 0.5,
    },
  };
}
