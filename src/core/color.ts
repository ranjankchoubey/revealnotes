/** RGBA with 0–255 channels, the way XNotes stores colours. */
export type Rgba = [number, number, number, number];

/** CSS colour string; [alpha] (0–1) overrides the colour's own alpha. */
export const cssColor = (c: Rgba, alpha = c[3] / 255): string => `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;

/** Move each channel toward white by [t] (0–1). */
export const lighten = (c: Rgba, t: number): Rgba => [
  c[0] + (255 - c[0]) * t,
  c[1] + (255 - c[1]) * t,
  c[2] + (255 - c[2]) * t,
  c[3],
];

/** Move each channel toward [to] (0 = black, 255 = white) by [t], truncating like Android's Color math. */
export const mixToward = (c: Rgba, to: number, t: number): Rgba => [
  Math.trunc(c[0] + (to - c[0]) * t),
  Math.trunc(c[1] + (to - c[1]) * t),
  Math.trunc(c[2] + (to - c[2]) * t),
  c[3],
];

/** Perceived lightness 0–255 (Rec. 601 luma). */
export const luma = (c: Rgba): number => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];

export function hexToRgba(hex: string): Rgba | null {
  const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, m[2] ? parseInt(m[2], 16) : 255];
}
