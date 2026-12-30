/**
 * Stable item identity. XNotes stores no ids, so each item is known by a fingerprint of its own JSON. The keys are
 * byte-for-byte the object ids RevealNotes 1.x wrote (lesson/ids.ts objectIds), so 1.x lessons map straight across.
 */
import { cyrb53Hex } from "../core/hash";
import type { DocFormat } from "./types";

/** Top-level fields that change without the drawn item changing: lasso group, lock, glue id and audio sync. */
const VOLATILE: ReadonlySet<string> = new Set(["group", "locked", "id", "rec", "rec_ms"]);

/** A JSON scalar: what JSON.stringify writes inside a list exactly as the canonical form does. */
const isScalar = (v: unknown): boolean =>
  v === null || typeof v === "number" || typeof v === "string" || typeof v === "boolean";

/** A leaf as RevealNotes 1.x wrote it: JSON text, "undefined" where JSON has none (inside a list: nothing). */
function leafText(v: unknown, inList: boolean): string {
  const s = JSON.stringify(v) as string | undefined;
  if (s !== undefined) return s;
  return inList ? "" : "undefined";
}

interface Task {
  v: unknown;
  top: boolean;
  inList: boolean;
}

/**
 * [raw] as canonical JSON: object keys sorted, the volatile top-level fields left out (RevealNotes 1.x
 * `canonical(v, true)`). Iterative, so deeply nested input cannot overflow the stack.
 */
export function canonicalJson(raw: unknown): string {
  const out: string[] = [];
  // Work is popped from the end: literal text to write, or a value still to expand.
  const stack: (string | Task)[] = [{ v: raw, top: true, inList: false }];
  while (stack.length) {
    const t = stack.pop() as string | Task;
    if (typeof t === "string") {
      out.push(t);
      continue;
    }
    const v = t.v;
    if (Array.isArray(v)) {
      const list = v as readonly unknown[];
      if (list.every(isScalar)) {
        out.push(JSON.stringify(list));
        continue;
      }
      stack.push("]");
      for (let i = list.length - 1; i >= 0; i--) {
        stack.push({ v: list[i], top: false, inList: true });
        if (i > 0) stack.push(",");
      }
      stack.push("[");
    } else if (v && typeof v === "object") {
      const o = v as Readonly<Record<string, unknown>>;
      const keys = Object.keys(o)
        .filter((k) => !(t.top && VOLATILE.has(k)))
        .sort();
      stack.push("}");
      for (let i = keys.length - 1; i >= 0; i--) {
        stack.push({ v: o[keys[i]], top: false, inList: false });
        stack.push((i > 0 ? "," : "") + JSON.stringify(keys[i]) + ":");
      }
      stack.push("{");
    } else {
      out.push(leafText(v, t.inList));
    }
  }
  return out.join("");
}

/**
 * Each item's key, in order: `${kind}_${14 hex digits}` of its canonical JSON and (on a page) `@page${n}`, with
 * `-2`, `-3`… for exact duplicates in z-order. Reordering keeps keys; editing or moving an item changes its key.
 */
export function itemKeys(items: readonly { raw: Readonly<Record<string, unknown>>; page: number | null }[]): string[] {
  const seen = new Map<string, number>();
  return items.map((it) => {
    const kind = typeof it.raw.kind === "string" ? it.raw.kind : "item";
    const where = it.page === null ? "" : `@page${it.page}`;
    const base = `${kind}_${cyrb53Hex(canonicalJson(it.raw) + where)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  });
}

/** Fingerprint of a drawing: its format and every item key in z-order (views, groups and locks do not count). */
export const documentSignature = (format: DocFormat, keys: readonly string[]): string =>
  cyrb53Hex(format + "\n" + keys.join("\n"));
