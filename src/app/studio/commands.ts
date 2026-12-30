/** Studio actions shared by buttons, menus and keyboard shortcuts. */
import { emptyBounds, isEmptyBounds, unionInto, type Bounds } from "../../core/geometry";
import type { ItemKey } from "../../lesson/model";
import type { View } from "../../render/view";
import type { DocScene } from "../../scene/scene";
import type { Camera } from "../canvas/camera";
import { navigate } from "../router";
import type { StudioSession } from "./session";

export interface StudioCommands {
  readonly undo: () => void;
  readonly redo: () => void;
  readonly fitAll: () => void;
  /** Fit the selection, else the focused part. */
  readonly fitFocus: () => void;
  /** Fill the screen's width with the page in the middle of the screen (or with all the ink, on a canvas). */
  readonly fitWidth: () => void;
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
  readonly present: () => void;
  /** Focus the next (+1) or previous (−1) step. */
  readonly stepFocus: (delta: 1 | -1) => void;
  readonly selectAll: () => void;
}

export function boundsOfKeys(session: StudioSession, keys: Iterable<ItemKey>): Bounds {
  const { scene, index } = session.getState();
  const b = emptyBounds();
  for (const k of keys) {
    const i = index.positionOf(k);
    if (i >= 0) unionInto(b, scene.items[i].bounds);
  }
  return b;
}

/** Room kept beside a canvas's ink when it fills the width, CSS px. */
const SIDE_PX = 24;

/**
 * The view that fills the screen's width with a page or, on a canvas, with all the ink: the page in the middle of
 * the screen, its middle kept where it was ("middle"), or the first page from its top ("first"). Null before the
 * canvas has a size, or with nothing to fit.
 */
export function widthView(camera: Camera, scene: DocScene, at: "middle" | "first"): View | null {
  if (!camera.ready) return null;
  const v = camera.view;
  const cy = v.y + camera.height / (2 * v.zoom);
  const pages = scene.doc.pages;
  const col = pages?.length
    ? at === "first"
      ? pages[0].bounds
      : (pages.find((p) => cy <= p.bounds.maxY) ?? pages[pages.length - 1]).bounds
    : scene.bounds;
  if (isEmptyBounds(col)) return null;
  const side = pages?.length ? 0 : SIDE_PX;
  const zoom = Math.min(8, (camera.width - 2 * side) / Math.max(1, col.maxX - col.minX));
  const x = (col.minX + col.maxX) / 2 - camera.width / (2 * zoom);
  const y = at === "first" ? col.minY - side / zoom : cy - camera.height / (2 * zoom);
  return { x, y, zoom };
}

export function makeCommands(session: StudioSession, camera: Camera, report: (message: string) => void): StudioCommands {
  const st = () => session.getState();
  const fitAll = () => void camera.fit(st().scene.bounds, { animate: 320 });
  return {
    undo: () => {
      session.undo();
    },
    redo: () => {
      session.redo();
    },
    fitAll,
    fitWidth: () => {
      const v = widthView(camera, st().scene, "middle");
      if (v) void camera.animateTo(v, 320);
    },
    fitFocus: () => {
      const { selection, focus } = st();
      const keys = selection.size ? selection : focus ? session.keysOf(focus) : [];
      const b = boundsOfKeys(session, keys);
      if (isEmptyBounds(b)) fitAll();
      else void camera.fit(b, { animate: 320, maxZoom: 3 });
    },
    zoomIn: () => {
      camera.zoomBy(1.25);
    },
    zoomOut: () => {
      camera.zoomBy(0.8);
    },
    present: () => {
      const { lesson, focus, index } = st();
      if (!lesson.steps.length) {
        report("Make at least one step to present: select some ink and make it a step, or use Suggest steps.");
        return;
      }
      const at = focus?.kind === "step" ? (index.stepIndex.get(focus.id) ?? null) : null;
      void session.flush().finally(() => navigate({ page: "present", id: lesson.id, step: at }));
    },
    stepFocus: (delta) => {
      const { lesson, focus, index } = st();
      if (!lesson.steps.length) return;
      const cur = focus?.kind === "step" ? (index.stepIndex.get(focus.id) ?? -1) : -1;
      const next = cur < 0 ? (delta > 0 ? 0 : lesson.steps.length - 1) : cur + delta;
      if (next < 0 || next >= lesson.steps.length) {
        session.setFocus(null);
        return;
      }
      session.setFocus({ kind: "step", id: lesson.steps[next].id });
    },
    selectAll: () => {
      const { focus, index } = st();
      session.select(focus ? session.keysOf(focus) : index.keys);
    },
  };
}
