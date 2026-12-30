/** How the studio canvas shows each item: what the focus, selection and view options mean visually. */
import { ALWAYS, HIDDEN, UNPLACED, type LessonIndex } from "../../lesson/derive";
import type { ItemKey } from "../../lesson/model";
import { MARK_NEW, MARK_SELECTED, MARK_STRONG, type Looks } from "../../render/renderer";
import type { Focus } from "./session";

/** Opacity of items outside the focus: visible for orientation, clearly not part of it. */
export const GHOST = 38;
/** Opacity of hidden items when "Show hidden" is on. */
export const HIDDEN_ALPHA = 52;

export interface LooksInput {
  readonly index: LessonIndex;
  readonly selection: ReadonlySet<ItemKey>;
  readonly focus: Focus;
  readonly colorBySteps: boolean;
  readonly showHidden: boolean;
  readonly draft: ReadonlyMap<ItemKey, number> | null;
}

/**
 * Step membership shows as a neon glow around the ink, never by recolouring it (notes are often colourful):
 * - No focus: the finished lesson; with "colour by step", every step's ink glows faintly in its colour.
 * - A step: what the audience sees at that step. Its own ink glows strongly in its colour, earlier steps are as
 *   they are (glowing faintly with "colour by step"), later steps are ghosted.
 * - Always / New / Hidden: that group at full strength, everything else ghosted.
 * - A draft (suggested steps): every suggested step glows strongly in its own colour.
 * Ink not in any step is never ghosted and gets a hatched orange band, so none is missed while building steps by
 * hand. Selected items glow blue on top of everything and are never fainter than a little transparent.
 */
export function studioLooks({ index, selection, focus, colorBySteps, showHidden, draft }: LooksInput): Looks {
  const n = index.keys.length;
  const alpha = new Uint8Array(n);
  const glow = new Uint8Array(n);
  const mark = new Uint8Array(n);
  const fs = focus?.kind === "step" ? (index.stepIndex.get(focus.id) ?? -1) : -1;
  const hiddenAlpha = showHidden ? HIDDEN_ALPHA : 0;

  for (let i = 0; i < n; i++) {
    const slot = index.slots[i];
    let a = slot === HIDDEN ? hiddenAlpha : 255;
    let g = slot >= 0 && colorBySteps ? slot + 1 : 0;
    let m = slot === UNPLACED ? MARK_NEW : 0;

    if (draft) {
      const d = draft.get(index.keys[i]);
      if (d !== undefined) {
        a = 255;
        g = d + 1;
        m = MARK_STRONG;
      } else {
        if (a) a = slot === ALWAYS ? 255 : GHOST;
        g = 0;
        m = 0;
      }
    } else if (focus) {
      switch (focus.kind) {
        case "step":
          if (slot === fs) {
            g = slot + 1;
            m |= MARK_STRONG;
          } else if (a && slot > fs) a = GHOST;
          break;
        case "always":
          if (a && slot !== ALWAYS && slot !== UNPLACED) a = GHOST;
          break;
        case "hidden":
          a = slot === HIDDEN ? 255 : GHOST;
          break;
        case "new":
          if (a && slot !== UNPLACED) a = GHOST;
          break;
      }
    }
    alpha[i] = a;
    glow[i] = g;
    mark[i] = m;
  }

  for (const key of selection) {
    const i = index.positionOf(key);
    if (i < 0) continue;
    mark[i] |= MARK_SELECTED;
    if (alpha[i] < 190) alpha[i] = 190;
  }
  return { alpha, glow, mark };
}

/** Whether an item at position [i] can be picked on the canvas (drawn clearly enough to aim at). */
export const pickable = (looks: Looks, i: number): boolean => looks.alpha[i] > 0;
