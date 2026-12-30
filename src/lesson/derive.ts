/** Read-only views of a lesson that the canvas, step list and presenter need many times per frame. */
import { isStepId, type ItemKey, type Lesson, type StepId, type UnplacedInk } from "./model";

/** Slot of an item that is visible from the start. Step slots are 0, 1, 2… in reveal order. */
export const ALWAYS = -1;
/** Slot of an item erased in RevealNotes. */
export const HIDDEN = -2;
/** Slot of ink not in any step (shown from the start when presenting, unless the lesson keeps it back). */
export const UNPLACED = -3;

export interface LessonIndex {
  /** Document item keys in z-order, then RevealNotes ink in drawing order. Positions below refer to this list. */
  readonly keys: readonly ItemKey[];
  /** Number of document items at the start of [keys]. */
  readonly docCount: number;
  /** Slot per position: ALWAYS, HIDDEN, UNPLACED or a step's position. */
  readonly slots: Int32Array;
  readonly stepIndex: ReadonlyMap<StepId, number>;
  /** Positions per step, in z-order. */
  readonly byStep: readonly (readonly number[])[];
  readonly always: readonly number[];
  readonly hidden: readonly number[];
  readonly unplaced: readonly number[];
  /** Position of a key, or -1. */
  positionOf(key: ItemKey): number;
}

export function indexLesson(lesson: Lesson, docKeys: readonly ItemKey[]): LessonIndex {
  const keys = [...docKeys, ...lesson.overlay.map((o) => o.id)];
  const stepIndex = new Map(lesson.steps.map((s, i) => [s.id, i]));
  const slots = new Int32Array(keys.length);
  const byStep: number[][] = lesson.steps.map(() => []);
  const always: number[] = [];
  const hidden: number[] = [];
  const unplaced: number[] = [];
  let positions: Map<ItemKey, number> | null = null;
  for (let i = 0; i < keys.length; i++) {
    const p = lesson.placements.get(keys[i]);
    let slot = UNPLACED;
    if (p === "always") slot = ALWAYS;
    else if (p === "hidden") slot = HIDDEN;
    else if (isStepId(p)) slot = stepIndex.get(p) ?? UNPLACED;
    slots[i] = slot;
    if (slot >= 0) byStep[slot].push(i);
    else if (slot === ALWAYS) always.push(i);
    else if (slot === HIDDEN) hidden.push(i);
    else unplaced.push(i);
  }
  return {
    keys,
    docCount: docKeys.length,
    slots,
    stepIndex,
    byStep,
    always,
    hidden,
    unplaced,
    positionOf(key) {
      positions ??= new Map(keys.map((k, i) => [k, i]));
      return positions.get(key) ?? -1;
    },
  };
}

/**
 * Whether an item in [slot] is on screen once the first [revealed] steps have been shown (0 = none yet: what shows
 * from the start), with ink not in any step shown from the start or kept back as [unplaced] says.
 */
export const shownAt = (slot: number, revealed: number, unplaced: UnplacedInk): boolean =>
  slot === ALWAYS || (slot >= 0 && slot < revealed) || (slot === UNPLACED && unplaced === "show");

/** Positions shown before the first step: "from the start", and ink not in any step unless it is kept back. */
export const startPositions = (index: LessonIndex, unplaced: UnplacedInk): readonly number[] =>
  unplaced === "show" && index.unplaced.length ? [...index.always, ...index.unplaced] : index.always;
