/** Reveal animations: when each item of a step appears, and how it looks on the way. */
import type { Bounds } from "../core/geometry";
import { easeOutBack, easeOutCubic } from "../core/math";
import type { XItem } from "../format/types";
import type { RevealStyle } from "../lesson/model";
import type { Ctx, PaintEnv, Tint } from "./paint/env";
import { paintItem } from "./paint/item";
import { strokeLength } from "./paint/stroke";

export interface RevealPlan {
  /** Total length, ms. */
  readonly total: number;
  /** Per item (same order as given): start and end, ms from the start. */
  readonly start: Float64Array;
  readonly end: Float64Array;
}

const BASE_MS: Record<Exclude<RevealStyle, "write" | "instant">, number> = {
  fade: 500,
  rise: 600,
  pop: 450,
  wipe: 800,
  roll: 800,
};
/** "write": pen speed, document px per second at speed 1. */
const PEN_SPEED = 1400;
/** "write" never takes longer than this at speed 1, however much ink the step has. */
const WRITE_CAP_MS = 6000;

/**
 * Timing for revealing [items] (in z-order, which is writing order). "write" replays strokes one after another at
 * a steady pen speed; "rise" and "pop" cascade through the items; "fade", "wipe" and "roll" move as one.
 */
export function planReveal(items: readonly XItem[], style: RevealStyle, speed: number): RevealPlan {
  const n = items.length;
  const start = new Float64Array(n);
  const end = new Float64Array(n);
  const f = speed > 0 ? speed : 1;
  if (style === "instant" || n === 0) return { total: 0, start, end };
  if (style === "write") {
    const durs = items.map((it) => (it.kind === "stroke" ? Math.max(60, (strokeLength(it) / (PEN_SPEED * f)) * 1000) : 250 / f));
    const sum = durs.reduce((a, b) => a + b, 0);
    const k = sum > WRITE_CAP_MS / f ? WRITE_CAP_MS / f / sum : 1;
    let t = 0;
    for (let i = 0; i < n; i++) {
      start[i] = t;
      t += durs[i] * k;
      end[i] = t;
    }
    return { total: t, start, end };
  }
  const base = BASE_MS[style] / f;
  const cascade = style === "rise" || style === "pop";
  const gap = cascade ? Math.min(70 / f, (base * 1.2) / Math.max(1, n)) : 0;
  for (let i = 0; i < n; i++) {
    start[i] = i * gap;
    end[i] = i * gap + base;
  }
  return { total: base + gap * (n - 1), start, end };
}

/** Progress 0–1 of item [i] at [t] ms into [plan]. */
export function progressAt(plan: RevealPlan, i: number, t: number): number {
  const s = plan.start[i];
  const e = plan.end[i];
  if (t <= s) return 0;
  if (t >= e || e <= s) return 1;
  return (t - s) / (e - s);
}

/** Paint [it] [p] of the way into its reveal ([area]: the whole step's box, swept by "wipe" and "roll"). */
export function paintRevealing(
  ctx: Ctx,
  it: XItem,
  env: PaintEnv,
  style: RevealStyle,
  p: number,
  area: Bounds,
  tint: Tint = null,
): void {
  if (p <= 0) return;
  if (p >= 1 || style === "instant") {
    paintItem(ctx, it, env, tint);
    return;
  }
  const b = it.bounds;
  ctx.save();
  switch (style) {
    case "write":
      if (it.kind === "stroke") paintItem(ctx, it, env, tint, p);
      else {
        ctx.globalAlpha *= easeOutCubic(p);
        paintItem(ctx, it, env, tint);
      }
      break;
    case "wipe":
    case "roll": {
      // A sweep across the whole step: left to right (wipe) or top to bottom (roll).
      const e = easeOutCubic(p);
      const pad = 50;
      ctx.beginPath();
      if (style === "wipe") ctx.rect(area.minX - pad, area.minY - pad, (area.maxX - area.minX + 2 * pad) * e, area.maxY - area.minY + 2 * pad);
      else ctx.rect(area.minX - pad, area.minY - pad, area.maxX - area.minX + 2 * pad, (area.maxY - area.minY + 2 * pad) * e);
      ctx.clip();
      paintItem(ctx, it, env, tint);
      break;
    }
    case "rise": {
      const e = easeOutCubic(p);
      ctx.globalAlpha *= e;
      ctx.translate(0, (1 - e) * Math.min(60, (b.maxY - b.minY) * 0.6 + 20));
      paintItem(ctx, it, env, tint);
      break;
    }
    case "pop": {
      const s = 0.6 + 0.4 * easeOutBack(p);
      const cx = (b.minX + b.maxX) / 2;
      const cy = (b.minY + b.maxY) / 2;
      ctx.globalAlpha *= Math.min(1, p * 2.5);
      ctx.translate(cx, cy);
      ctx.scale(s, s);
      ctx.translate(-cx, -cy);
      paintItem(ctx, it, env, tint);
      break;
    }
    default:
      ctx.globalAlpha *= easeOutCubic(p);
      paintItem(ctx, it, env, tint);
  }
  ctx.restore();
}
