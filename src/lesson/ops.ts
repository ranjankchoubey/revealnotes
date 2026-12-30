/**
 * Lesson edits. Each function only describes an edit (see changes.ts); nothing here mutates a lesson.
 * Functions return null when the edit would change nothing, so callers never record empty undo steps.
 */
import { newId } from "../core/id";
import { clamp } from "../core/math";
import type { Change, Edit } from "./changes";
import {
  MAX_LASER_SECONDS,
  MAX_SPEED,
  MAX_WATERMARK,
  MIN_LASER_SECONDS,
  MIN_SPEED,
  isStepId,
  newStep,
  stepLabel,
  type ItemKey,
  type Lesson,
  type LessonSettings,
  type PresentSettings,
  type OverlayInk,
  type Placement,
  type Step,
  type StepId,
} from "./model";

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** Position of a step in reveal order, or -1. */
export const stepPosition = (lesson: Lesson, id: StepId): number => lesson.steps.findIndex((s) => s.id === id);

/** How a placement reads in the interface: "Always", "Hidden", or the step's label. */
export function placementLabel(lesson: Lesson, p: Placement | null): string {
  if (p === null) return "New";
  if (p === "always") return "Always";
  if (p === "hidden") return "Hidden";
  const i = stepPosition(lesson, p);
  return i < 0 ? "Missing step" : stepLabel(lesson.steps[i], i);
}

const quoted = (lesson: Lesson, id: StepId): string => `“${placementLabel(lesson, id)}”`;

function requireStep(lesson: Lesson, id: StepId): number {
  const i = stepPosition(lesson, id);
  if (i < 0) throw new Error(`The lesson has no step ${id}.`);
  return i;
}

/** Put every key in [to]: a step, "always" or "hidden" (null clears the placement: the item counts as new). */
export function place(lesson: Lesson, keys: Iterable<ItemKey>, to: Placement | null): Edit | null {
  if (isStepId(to)) requireStep(lesson, to);
  const entries: [ItemKey, Placement | null][] = [];
  const seen = new Set<ItemKey>();
  for (const key of keys) {
    if (seen.has(key)) continue;
    seen.add(key);
    if ((lesson.placements.get(key) ?? null) !== to) entries.push([key, to]);
  }
  if (!entries.length) return null;
  const what = plural(entries.length, "item");
  const label =
    to === null
      ? `Mark ${what} as new`
      : to === "always"
        ? `Show ${what} from the start`
        : to === "hidden"
          ? `Hide ${what}`
          : `Move ${what} to ${quoted(lesson, to)}`;
  return { label, changes: [{ kind: "place", entries }] };
}

/** A new step at [at] (default: last), optionally taking [keys] from wherever they are now. */
export function addStep(
  lesson: Lesson,
  opts: { at?: number; title?: string; keys?: Iterable<ItemKey>; id?: StepId } = {},
): { edit: Edit; stepId: StepId } {
  const id = opts.id ?? newId("step");
  if (stepPosition(lesson, id) >= 0) throw new Error(`Step ${id} already exists.`);
  const at = clamp(Math.trunc(opts.at ?? lesson.steps.length), 0, lesson.steps.length);
  const steps = [...lesson.steps.slice(0, at), newStep(id, opts.title ?? ""), ...lesson.steps.slice(at)];
  const changes: Change[] = [{ kind: "steps", steps }];
  const entries = [...new Set(opts.keys ?? [])].map((k): [ItemKey, Placement] => [k, id]);
  if (entries.length) changes.push({ kind: "place", entries });
  const label = entries.length ? `New step from ${plural(entries.length, "item")}` : "Add step";
  return { edit: { label, changes }, stepId: id };
}

type StepPatch = Partial<Pick<Step, "title" | "notes" | "style" | "view">>;

/** Change a step's title, speaker notes, animation or camera view. */
export function updateStep(lesson: Lesson, id: StepId, patch: StepPatch): Edit | null {
  const i = requireStep(lesson, id);
  const old = lesson.steps[i];
  const step: Step = { ...old, ...patch };
  const changed = (Object.keys(patch) as (keyof StepPatch)[]).filter((k) => step[k] !== old[k]);
  if (!changed.length) return null;
  const steps = lesson.steps.map((s, j) => (j === i ? step : s));
  const field = changed.length > 1 ? "step" : { title: "title", notes: "notes", style: "animation", view: "view" }[changed[0]];
  const label = changed.length === 1 && changed[0] === "title" ? "Rename step" : `Change ${field} of ${quoted(lesson, id)}`;
  return { label, changes: [{ kind: "steps", steps }] };
}

/** Move a step to position [to] in reveal order. */
export function moveStep(lesson: Lesson, id: StepId, to: number): Edit | null {
  const from = requireStep(lesson, id);
  const target = clamp(Math.trunc(to), 0, lesson.steps.length - 1);
  if (target === from) return null;
  const steps = [...lesson.steps];
  const [step] = steps.splice(from, 1);
  steps.splice(target, 0, step);
  return { label: `Reorder ${quoted(lesson, id)}`, changes: [{ kind: "steps", steps }] };
}

/** What happens to the items of a deleted step. */
export type DeleteMode = "merge" | "unplace" | "always" | "hidden";

/**
 * Delete a step. "merge" moves its items into the step before it (the one after, when it is the first; "always"
 * when it is the only step), so nothing that was going to be revealed silently disappears. "unplace" returns them
 * to "not in any step", to be placed again by hand.
 */
export function deleteStep(lesson: Lesson, id: StepId, mode: DeleteMode = "merge"): Edit {
  const i = requireStep(lesson, id);
  const neighbour = lesson.steps[i - 1] ?? lesson.steps[i + 1];
  const to: Placement | null = mode === "merge" ? (neighbour?.id ?? "always") : mode === "unplace" ? null : mode;
  const entries: [ItemKey, Placement | null][] = [];
  for (const [key, p] of lesson.placements) if (p === id) entries.push([key, to]);
  const changes: Change[] = [];
  if (entries.length) changes.push({ kind: "place", entries });
  changes.push({ kind: "steps", steps: lesson.steps.filter((s) => s.id !== id) });
  return { label: `Delete ${quoted(lesson, id)}`, changes };
}

/** Merge steps into the earliest of them. Its title stays; speaker notes are joined. */
export function mergeSteps(lesson: Lesson, ids: Iterable<StepId>): Edit | null {
  const order = [...new Set(ids)].map((id) => requireStep(lesson, id)).sort((a, b) => a - b);
  if (order.length < 2) return null;
  const target = lesson.steps[order[0]];
  const merged = new Set(order.slice(1).map((i) => lesson.steps[i].id));
  const entries: [ItemKey, Placement][] = [];
  for (const [key, p] of lesson.placements) if (isStepId(p) && merged.has(p)) entries.push([key, target.id]);
  const parts = order.map((i) => lesson.steps[i]);
  const title = target.title.trim() ? target.title : (parts.find((s) => s.title.trim())?.title ?? "");
  const notes = parts
    .map((s) => s.notes.trim())
    .filter(Boolean)
    .join("\n\n");
  const steps = lesson.steps
    .filter((s) => !merged.has(s.id))
    .map((s) => (s.id === target.id ? { ...s, title, notes } : s));
  const changes: Change[] = [];
  if (entries.length) changes.push({ kind: "place", entries });
  changes.push({ kind: "steps", steps });
  return { label: `Merge ${plural(order.length, "step")}`, changes };
}

/**
 * Start the sequence over: no steps, and everything that was in a step or shown from the start is "not in any step"
 * again, to be placed by hand. Hidden items stay hidden.
 */
export function clearSteps(lesson: Lesson): Edit | null {
  const entries: [ItemKey, null][] = [];
  for (const [key, p] of lesson.placements) if (p !== "hidden") entries.push([key, null]);
  if (!entries.length && !lesson.steps.length) return null;
  const changes: Change[] = [];
  if (entries.length) changes.push({ kind: "place", entries });
  if (lesson.steps.length) changes.push({ kind: "steps", steps: [] });
  return { label: "Clear all steps", changes };
}

/**
 * Split step [id] into consecutive steps: [groups][0] stays the step itself (id, title, animation) and each later
 * group becomes a new step right after it, in order. Keys outside the step are ignored; the step's keys that no
 * later group takes stay in the first part.
 */
export function divideStep(lesson: Lesson, id: StepId, groups: readonly (readonly ItemKey[])[]): Edit | null {
  const at = requireStep(lesson, id);
  const mine = new Set<ItemKey>();
  for (const [key, p] of lesson.placements) if (p === id) mine.add(key);
  const taken = new Set<ItemKey>();
  const later: ItemKey[][] = [];
  for (const g of groups.slice(1)) {
    const part = g.filter((k) => mine.has(k) && !taken.has(k));
    for (const k of part) taken.add(k);
    if (part.length) later.push(part);
  }
  // Nothing left for the first part: the first later group stays in the step instead.
  if (taken.size === mine.size) later.shift();
  if (!later.length) return null;
  const fresh = later.map(() => newStep(newId("step")));
  const steps = [...lesson.steps.slice(0, at + 1), ...fresh, ...lesson.steps.slice(at + 1)];
  const entries: [ItemKey, Placement][] = [];
  later.forEach((g, i) => {
    for (const key of g) entries.push([key, fresh[i].id]);
  });
  return {
    label: `Split ${quoted(lesson, id)} into ${later.length + 1}`,
    changes: [
      { kind: "steps", steps },
      { kind: "place", entries },
    ],
  };
}

/** Add ink drawn in RevealNotes, placed in [to]. */
export function addInk(lesson: Lesson, ink: readonly OverlayInk[], to: Placement): Edit | null {
  if (!ink.length) return null;
  if (isStepId(to)) requireStep(lesson, to);
  const known = new Set(lesson.overlay.map((o) => o.id));
  const fresh = ink.filter((o) => !known.has(o.id));
  if (!fresh.length) return null;
  return {
    label: fresh.length === 1 ? "Draw" : `Draw ${plural(fresh.length, "stroke")}`,
    changes: [
      { kind: "overlay", overlay: [...lesson.overlay, ...fresh] },
      { kind: "place", entries: fresh.map((o): [ItemKey, Placement] => [o.id, to]) },
    ],
  };
}

/**
 * Erase: RevealNotes ink is removed; document items are hidden (the document itself is never changed, so they can
 * be shown again from the Hidden list).
 */
export function erase(lesson: Lesson, keys: Iterable<ItemKey>): Edit | null {
  const ink = new Set(lesson.overlay.map((o) => o.id));
  const gone = new Set<ItemKey>();
  const entries: [ItemKey, Placement | null][] = [];
  for (const key of new Set(keys)) {
    if (ink.has(key)) {
      gone.add(key);
      entries.push([key, null]);
    } else if (lesson.placements.get(key) !== "hidden") {
      entries.push([key, "hidden"]);
    }
  }
  if (!entries.length) return null;
  const changes: Change[] = [];
  if (gone.size) changes.push({ kind: "overlay", overlay: lesson.overlay.filter((o) => !gone.has(o.id)) });
  changes.push({ kind: "place", entries });
  return { label: `Erase ${plural(entries.length, "item")}`, changes };
}

/** Change the paper or the default animation. A speed outside 0.25–4 is clamped; a non-number is ignored. */
export function updateSettings(lesson: Lesson, patch: Partial<LessonSettings>): Edit | null {
  const s = lesson.settings;
  const merged = { ...s, ...patch };
  const p = merged.present;
  const present: PresentSettings = {
    ...p,
    laserSeconds: Number.isFinite(p.laserSeconds) ? clamp(p.laserSeconds, MIN_LASER_SECONDS, MAX_LASER_SECONDS) : s.present.laserSeconds,
  };
  const samePresent = (Object.keys(present) as (keyof PresentSettings)[]).every((k) => present[k] === s.present[k]);
  const settings: LessonSettings = {
    ...merged,
    speed: Number.isFinite(merged.speed) ? clamp(merged.speed, MIN_SPEED, MAX_SPEED) : s.speed,
    watermark: merged.watermark.slice(0, MAX_WATERMARK),
    present: samePresent ? s.present : present,
  };
  if (
    settings.paper === s.paper &&
    settings.background === s.background &&
    settings.style === s.style &&
    settings.speed === s.speed &&
    settings.watermark === s.watermark &&
    settings.unplaced === s.unplaced &&
    samePresent
  ) {
    return null;
  }
  const label =
    settings.paper !== s.paper
      ? "Change paper"
      : settings.background !== s.background
        ? "Change background"
        : settings.watermark !== s.watermark
          ? "Change corner text"
          : settings.unplaced !== s.unplaced
            ? settings.unplaced === "show"
              ? "Show ink not in a step"
              : "Hide ink not in a step"
            : !samePresent
            ? "Change presenting options"
            : "Change animation";
  return { label, changes: [{ kind: "settings", settings }] };
}

export function renameLesson(lesson: Lesson, title: string): Edit | null {
  if (title === lesson.title) return null;
  return { label: "Rename lesson", changes: [{ kind: "title", title }] };
}

/** New steps at the end, one per non-empty group, each taking its keys from wherever they are now. */
export function appendSteps(lesson: Lesson, groups: readonly (readonly ItemKey[])[]): Edit | null {
  const taken = new Set<ItemKey>();
  const parts = groups
    .map((g) => g.filter((k) => !taken.has(k) && (taken.add(k), true)))
    .filter((g) => g.length);
  if (!parts.length) return null;
  const fresh = parts.map(() => newStep(newId("step")));
  const entries: [ItemKey, Placement][] = [];
  parts.forEach((g, i) => {
    for (const key of g) entries.push([key, fresh[i].id]);
  });
  return {
    label: `Add ${plural(fresh.length, "step")}`,
    changes: [
      { kind: "steps", steps: [...lesson.steps, ...fresh] },
      { kind: "place", entries },
    ],
  };
}

/**
 * Replace the whole reveal order with [groups] (automatic steps): one new step per group, in order. Items of the
 * old steps that no group takes go to the step [home] picks (a group index), else they become "always".
 */
export function replaceSteps(
  lesson: Lesson,
  groups: readonly (readonly ItemKey[])[],
  opts: { label?: string; home?: (key: ItemKey) => number | null } = {},
): Edit {
  const steps = groups.map(() => newStep(newId("step")));
  const taken = new Set<ItemKey>();
  const entries: [ItemKey, Placement][] = [];
  groups.forEach((keys, i) => {
    for (const key of keys) {
      if (taken.has(key)) continue;
      taken.add(key);
      entries.push([key, steps[i].id]);
    }
  });
  for (const [key, p] of lesson.placements) {
    if (taken.has(key) || !isStepId(p)) continue;
    const g = opts.home?.(key) ?? null;
    entries.push([key, g !== null && g >= 0 && g < steps.length ? steps[g].id : "always"]);
  }
  return {
    label: opts.label ?? `Make ${plural(steps.length, "step")}`,
    changes: [
      { kind: "steps", steps },
      { kind: "place", entries },
    ],
  };
}
