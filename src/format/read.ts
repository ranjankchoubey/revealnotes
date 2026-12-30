/**
 * Typed readers for untrusted manifest JSON. They mirror the forgiving coercions XNotes' own reader applies
 * (format/CanvasCodec.kt "streaming value helpers", after org.json's opt* methods): a number may arrive as a
 * numeric string, an int is truncated toward zero, and a malformed value reads as absent rather than failing.
 */
import type { Rgba } from "../core/color";
import type { Point } from "../core/geometry";

/** A plain JSON object. */
export type JsonObject = Readonly<Record<string, unknown>>;

/** [v] as an object (not an array), else null. */
export const obj = (v: unknown): JsonObject | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as JsonObject) : null;

/** [v] as an array, else null. */
export const arr = (v: unknown): readonly unknown[] | null => (Array.isArray(v) ? (v as unknown[]) : null);

/** [v] as a string (CanvasCodec.stringOrNull), else null. */
export const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** Kotlin's String.toDoubleOrNull for the strings JSON numbers are written as: null unless the whole text is one. */
function parseNumber(s: string): number | null {
  const t = s.trim();
  if (!/^[+-]?(NaN|Infinity|(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?)$/.test(t)) return null;
  return Number(t);
}

/** A JSON number or a numeric string (CanvasCodec.doubleOrNull), possibly non-finite; else null. */
export function num(v: unknown): number | null {
  if (typeof v === "number") return v;
  if (typeof v === "string") return parseNumber(v);
  return null;
}

/** [num], or [fallback] when absent (CanvasCodec.doubleOr). */
export const numOr = (v: unknown, fallback: number): number => num(v) ?? fallback;

/** A finite [num], else null. */
export function finite(v: unknown): number | null {
  const n = num(v);
  return n !== null && Number.isFinite(n) ? n : null;
}

/** A finite [num], else [fallback]. */
export const finiteOr = (v: unknown, fallback: number): number => finite(v) ?? fallback;

/** Kotlin's Double.toInt(): toward zero, saturating at the 32-bit range; NaN is 0. */
export function toInt(d: number): number {
  if (Number.isNaN(d)) return 0;
  if (d >= 2147483647) return 2147483647;
  if (d <= -2147483648) return -2147483648;
  return Math.trunc(d);
}

/** A JSON number or numeric string as a Kotlin Int (CanvasCodec.intOrNull): truncated toward zero; else null. */
export function int(v: unknown): number | null {
  const n = num(v);
  return n === null ? null : toInt(n);
}

/** [int], or [fallback] when absent (CanvasCodec.intOr). */
export const intOr = (v: unknown, fallback: number): number => int(v) ?? fallback;

/** A boolean, or the strings "true"/"false" in any case (CanvasCodec.boolOrNull); else null. */
export function bool(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    const s = v.toLowerCase();
    if (s === "true") return true;
    if (s === "false") return false;
  }
  return null;
}

/** [bool], or [fallback] when absent (CanvasCodec.boolOr). */
export const boolOr = (v: unknown, fallback: boolean): boolean => bool(v) ?? fallback;

/**
 * A colour (CanvasCodec.rgbaOrNull + Rgba.fromList): at least three channels, each an int clamped to 0..255, alpha 255
 * when left out.
 */
export function rgba(v: unknown): Rgba | null {
  const a = arr(v);
  if (!a || a.length < 3) return null;
  const ch = (i: number) => Math.min(255, Math.max(0, intOr(a[i], 0)));
  return [ch(0), ch(1), ch(2), a.length > 3 ? ch(3) : 255];
}

/** A point [x, y] (CanvasCodec.ptOrNull): at least two entries, an unreadable coordinate reading as 0; else null. */
export function point(v: unknown): Point | null {
  const a = arr(v);
  if (!a || a.length < 2) return null;
  return { x: numOr(a[0], 0), y: numOr(a[1], 0) };
}

/** Every readable point of a list (CanvasCodec.pointsOrNull): null unless at least two are. */
export function points(v: unknown): Point[] | null {
  const a = arr(v);
  if (!a) return null;
  const out: Point[] = [];
  for (const q of a) {
    const p = point(q);
    if (p) out.push(p);
  }
  return out.length >= 2 ? out : null;
}

/** A rect [x, y, w, h] (CanvasCodec.rectOrNull): at least four entries, an unreadable one reading as 0; else null. */
export function rect(v: unknown): [number, number, number, number] | null {
  const a = arr(v);
  if (!a || a.length < 4) return null;
  return [numOr(a[0], 0), numOr(a[1], 0), numOr(a[2], 0), numOr(a[3], 0)];
}

/** The finite numbers of a list, the rest left out (CanvasCodec.doublesOrNull); null when it is not a list. */
export function doubles(v: unknown): number[] | null {
  const a = arr(v);
  if (!a) return null;
  const out: number[] = [];
  for (const x of a) {
    const n = finite(x);
    if (n !== null) out.push(n);
  }
  return out;
}
