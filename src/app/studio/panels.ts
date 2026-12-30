/**
 * The studio's side panels: the steps on the left, the settings on the right. On a wide screen each sits beside the
 * notes or is put away, as the teacher last left it on this device; a screen narrower than ROOMY_PX starts with both
 * put away, so the notes get the room. On a narrow screen (a tablet held upright, a phone) they slide over the notes
 * instead, one at a time, and start closed.
 */
export type Panel = "steps" | "settings";
export type Panels = Readonly<Record<Panel, boolean>>;

const KEY = "revealnotes.panels";
/** Where the panels slide over the notes; Studio.module.css switches at the same width. */
export const OVERLAY_QUERY = "(max-width: 920px)";
/** Narrower than this, the panels start put away. */
const ROOMY_PX = 1280;

export function savedPanels(): Panels {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Record<Panel, unknown>> | null;
    if (v && typeof v.steps === "boolean" && typeof v.settings === "boolean") return { steps: v.steps, settings: v.settings };
  } catch {
    // Storage blocked or damaged: start as a new device would.
  }
  const roomy = typeof window !== "undefined" && window.innerWidth >= ROOMY_PX;
  return { steps: roomy, settings: roomy };
}

export function savePanels(panels: Panels): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(panels));
  } catch {
    // Storage blocked: the choice lasts for this visit.
  }
}
