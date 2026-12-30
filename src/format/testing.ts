/** Small builders shared by tests that need XNotes files made in memory. Not used by the app. */
import { strToU8, zipSync } from "fflate";
import { decodeDocument } from "./decode";
import type { DecodeOptions, XDocument } from "./types";

/** The bytes of an XNotes file whose manifest.json is [manifest], with any [extra] archive entries beside it. */
export const zipNote = (manifest: unknown, extra: Record<string, Uint8Array> = {}): Uint8Array =>
  zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)), ...extra });

/** A canvas at 150 dpi holding the raw [items], decoded; [extra] adds archive entries such as pictures. */
export function canvasOf(
  items: readonly unknown[],
  extra: Record<string, Uint8Array> = {},
  options?: DecodeOptions,
): XDocument {
  const manifest = { format: "xcanvas", version: 1, dpi: 150, items };
  return decodeDocument("test.xcanvas", zipNote(manifest, extra), options);
}
