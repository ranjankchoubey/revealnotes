import type { Rgba } from "../../core/color";
import type { TapeItem } from "../../format/types";

/** Any 2D context: on-screen, offscreen (tiles, thumbnails, exports). */
export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** What painters need from outside the document. */
export interface PaintEnv {
  /** Device pixels per document pixel under the current transform (detail level, hairline widths). */
  readonly scale: number;
  /** Decoded picture of an image asset, or null while it loads (the item is skipped). */
  image(asset: string): CanvasImageSource | null;
  /** A page of the note's PDF, at least [pxWide] device px wide, turned [turn] quarter turns; null while it renders. */
  pdfPage(page: number, turn: number, pxWide: number): CanvasImageSource | null;
  /** Tapes peeled back in the presenter: only their dashed edge is drawn. */
  peeled(item: TapeItem): boolean;
}

/** Draw an item in one colour instead of its own (Studio's colour-by-step view). Null = own colours. */
export type Tint = Rgba | null;

/** Device px per document px of [ctx]'s current transform. */
export function deviceScale(ctx: Ctx): number {
  const t = ctx.getTransform();
  return Math.hypot(t.a, t.b) || 1;
}

/** Canvas shadowBlur matching an Android BlurMaskFilter radius (sigma = 0.57735 r + 0.5). Shadows ignore transforms. */
export const blurFor = (ctx: Ctx, radius: number): number => 2 * (0.57735 * radius * deviceScale(ctx) + 0.5);

export const NO_ASSETS: Pick<PaintEnv, "image" | "pdfPage" | "peeled"> = {
  image: () => null,
  pdfPage: () => null,
  peeled: () => false,
};
