/** The picture on a lesson's library card: the finished lesson (or an .xnote's first page). */
import { emptyBounds, isEmptyBounds, unionInto } from "../../core/geometry";
import type { XDocument } from "../../format/types";
import { indexLesson, shownAt } from "../../lesson/derive";
import type { Lesson } from "../../lesson/model";
import { paperColor } from "../../render/palette";
import { paintStill } from "../../render/snapshot";
import { buildScene } from "../../scene/scene";
import { createStillCanvas, encodeCanvas, stillAssets } from "../still";

export const THUMB_WIDTH = 480;
export const THUMB_HEIGHT = 300;

export async function makeThumbnail(doc: XDocument, lesson: Lesson): Promise<Blob | null> {
  const surface = createStillCanvas(THUMB_WIDTH, THUMB_HEIGHT);
  if (!surface) return null;
  const scene = buildScene(doc, lesson.overlay, { paper: paperColor(doc, lesson.settings.paper), background: lesson.settings.background });
  const index = indexLesson(lesson, doc.items.map((it) => it.key));
  const alpha = new Uint8Array(scene.items.length);
  const shown = emptyBounds();
  for (let i = 0; i < alpha.length; i++) {
    if (shownAt(index.slots[i], lesson.steps.length, lesson.settings.unplaced)) {
      alpha[i] = 255;
      unionInto(shown, scene.items[i].bounds);
    }
  }
  const area = doc.pages?.length ? doc.pages[0].bounds : isEmptyBounds(shown) ? doc.bounds : shown;
  const assets = await stillAssets(doc, [area], THUMB_WIDTH * 2, 4000);
  try {
    paintStill(surface.ctx, THUMB_WIDTH, THUMB_HEIGHT, scene, assets, { area, margin: 14, alpha });
    return await encodeCanvas(surface.canvas, "image/jpeg", 0.85);
  } finally {
    assets.dispose();
  }
}
