import { luma, type Rgba } from "../core/color";
import type { XDocument } from "../format/types";

// XNotes takes its paper from the device's Material theme (not stored in the file); these match its defaults.
export const LIGHT_PAPER: Rgba = [255, 255, 255, 255];
export const DARK_PAPER: Rgba = [26, 27, 33, 255];

/**
 * Light or dark, for "auto": a document that stores its paper colour uses it; otherwise mostly light ink means
 * it was written on dark paper.
 */
export function inferPaper(doc: Pick<XDocument, "background" | "items">): "light" | "dark" {
  const stored = doc.background.paperColor;
  if (stored) return luma(stored) < 128 ? "dark" : "light";
  let light = 0;
  let dark = 0;
  for (const it of doc.items) {
    const c =
      it.kind === "stroke" && it.tool !== "highlighter"
        ? it.color
        : it.kind === "shape"
          ? it.stroke
          : it.kind === "text"
            ? it.color
            : null;
    if (!c) continue;
    if (luma(c) > 160) light++;
    else if (luma(c) < 96) dark++;
  }
  return light > dark ? "dark" : "light";
}

/** "auto" follows the document. (Same values as a lesson's paper setting.) */
export type PaperChoice = "auto" | "light" | "dark";

/** The paper colour to draw on. */
export function paperColor(doc: Pick<XDocument, "background" | "items">, paper: PaperChoice): Rgba {
  if (paper === "auto") return doc.background.paperColor ?? (inferPaper(doc) === "dark" ? DARK_PAPER : LIGHT_PAPER);
  return paper === "dark" ? DARK_PAPER : LIGHT_PAPER;
}

export const isDarkPaper = (c: Rgba): boolean => luma(c) < 128;

/**
 * Step colours: the neon glow around a step's ink in the Studio (the ink keeps its own colours). Vivid on light and
 * dark paper, neighbours far apart, and none near the selection's blue or the orange of ink not in a step.
 */
export const STEP_COLORS: readonly Rgba[] = [
  [168, 85, 247, 255],
  [16, 185, 129, 255],
  [236, 72, 153, 255],
  [234, 179, 8, 255],
  [20, 184, 166, 255],
  [239, 68, 68, 255],
  [132, 204, 22, 255],
];

export const stepColor = (index: number): Rgba => {
  const n = STEP_COLORS.length;
  return STEP_COLORS[((index % n) + n) % n];
};

/** Selection glow: blue, never a step colour. */
export const ACCENT: Rgba = [47, 124, 246, 255];
/** Hatched band around ink that is not in any step yet. */
export const NEW_INK: Rgba = [255, 120, 0, 255];
