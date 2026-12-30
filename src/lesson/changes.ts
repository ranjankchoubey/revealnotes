/**
 * The only way a lesson changes. An edit is a list of small changes; applying it also yields the changes that undo
 * it, so history stores what changed rather than whole copies of the lesson (a lesson can place 100k items).
 */
import type { ItemKey, Lesson, LessonSettings, OverlayInk, Placement, Step } from "./model";

export type Change =
  /** Set (or with null, clear) the placement of each key, in order. */
  | { readonly kind: "place"; readonly entries: readonly (readonly [ItemKey, Placement | null])[] }
  | { readonly kind: "steps"; readonly steps: readonly Step[] }
  | { readonly kind: "overlay"; readonly overlay: readonly OverlayInk[] }
  | { readonly kind: "settings"; readonly settings: LessonSettings }
  | { readonly kind: "title"; readonly title: string };

export interface Edit {
  /** What the user did, for the undo button's tooltip: "Move 3 items to Intro". */
  readonly label: string;
  readonly changes: readonly Change[];
}

/** Apply [changes] in order. Returns the new lesson and the changes that restore the old one. */
export function applyChanges(lesson: Lesson, changes: readonly Change[]): { lesson: Lesson; inverse: Change[] } {
  let next = lesson;
  let placements: Map<ItemKey, Placement> | null = null; // copied once per call, on the first placement change
  const inverse: Change[] = [];
  for (const change of changes) {
    switch (change.kind) {
      case "place": {
        placements ??= new Map(next.placements);
        const undo: [ItemKey, Placement | null][] = [];
        for (const [key, to] of change.entries) {
          const from = placements.get(key) ?? null;
          if (from === to) continue;
          undo.push([key, from]);
          if (to === null) placements.delete(key);
          else placements.set(key, to);
        }
        if (undo.length) inverse.push({ kind: "place", entries: undo.reverse() });
        break;
      }
      case "steps":
        if (change.steps !== next.steps) {
          inverse.push({ kind: "steps", steps: next.steps });
          next = { ...next, steps: change.steps };
        }
        break;
      case "overlay":
        if (change.overlay !== next.overlay) {
          inverse.push({ kind: "overlay", overlay: next.overlay });
          next = { ...next, overlay: change.overlay };
        }
        break;
      case "settings":
        if (change.settings !== next.settings) {
          inverse.push({ kind: "settings", settings: next.settings });
          next = { ...next, settings: change.settings };
        }
        break;
      case "title":
        if (change.title !== next.title) {
          inverse.push({ kind: "title", title: next.title });
          next = { ...next, title: change.title };
        }
        break;
    }
  }
  if (placements && inverse.some((c) => c.kind === "place")) next = { ...next, placements };
  return { lesson: next, inverse: inverse.reverse() };
}
