/**
 * Step numbers on the Studio canvas: a small numbered disc at the top-left of each patch of a step's ink, so the
 * order of the steps reads straight off the page. A step written in several places gets a number at each.
 * Drawn at a constant size on screen; tapping one focuses its step.
 */
import { cssColor, luma } from "../../core/color";
import type { LessonIndex } from "../../lesson/derive";
import { stepColor } from "../../render/palette";
import type { LiveLayer } from "../../render/renderer";
import type { View } from "../../render/view";
import type { DocScene } from "../../scene/scene";

export interface StepBadge {
  /** Document point the disc sits at (top-left of the patch of ink). */
  readonly x: number;
  readonly y: number;
  /** Step position (0-based). */
  readonly step: number;
}

/** Ink of a step closer than this (document px, about a word gap plus a line) is one patch. */
const GAP = 120;
/** Disc radius, CSS px; the disc sits this far up and left of the ink's corner. */
const RADIUS = 9;
const OFFSET = 9;

/** One badge per patch of each step's ink. */
export function stepBadges(index: LessonIndex, scene: DocScene): StepBadge[] {
  const out: StepBadge[] = [];
  index.byStep.forEach((positions, step) => {
    const boxes = positions.map((i) => scene.items[i].bounds).filter((b) => b.minX <= b.maxX && b.minY <= b.maxY);
    if (!boxes.length) return;
    const parent = boxes.map((_, i) => i);
    const find = (i: number): number => {
      while (parent[i] !== i) i = parent[i] = parent[parent[i]];
      return i;
    };
    // Sorted by left edge, each box only meets boxes that start before its right edge plus the gap.
    const order = boxes.map((_, i) => i).sort((a, b) => boxes[a].minX - boxes[b].minX);
    for (let a = 0; a < order.length; a++) {
      const A = boxes[order[a]];
      for (let b = a + 1; b < order.length; b++) {
        const B = boxes[order[b]];
        if (B.minX > A.maxX + GAP) break;
        if (B.minY <= A.maxY + GAP && A.minY <= B.maxY + GAP) {
          const ra = find(order[a]);
          const rb = find(order[b]);
          if (ra !== rb) parent[ra] = rb;
        }
      }
    }
    const corners = new Map<number, { x: number; y: number }>();
    boxes.forEach((b, i) => {
      const r = find(i);
      const c = corners.get(r);
      corners.set(r, c ? { x: Math.min(c.x, b.minX), y: Math.min(c.y, b.minY) } : { x: b.minX, y: b.minY });
    });
    for (const c of corners.values()) out.push({ x: c.x, y: c.y, step });
  });
  return out;
}

/** Screen position (CSS px) of a badge's centre. */
const centre = (b: StepBadge, v: View) => ({ x: (b.x - v.x) * v.zoom - OFFSET, y: (b.y - v.y) * v.zoom - OFFSET });

/** The badge under a screen point (CSS px), with [slop] extra px for a finger. */
export function badgeAt(badges: readonly StepBadge[], v: View, sx: number, sy: number, slop: number): StepBadge | null {
  let best: StepBadge | null = null;
  let bestD = Infinity;
  for (const b of badges) {
    const c = centre(b, v);
    const d = Math.hypot(c.x - sx, c.y - sy);
    if (d <= RADIUS + slop && d < bestD) {
      best = b;
      bestD = d;
    }
  }
  return best;
}

/** A live layer drawing [badges]; the [focused] step's are a little larger. */
export function badgeLayer(get: () => { badges: readonly StepBadge[]; focused: number }): LiveLayer {
  return (ctx, frame) => {
    const { badges, focused } = get();
    if (!badges.length) return false;
    const v = frame.view;
    ctx.save();
    ctx.setTransform(frame.dpr, 0, 0, frame.dpr, 0, 0);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // The focused step's on top.
    const sorted = focused >= 0 ? [...badges].sort((a, b) => +(a.step === focused) - +(b.step === focused)) : badges;
    for (const b of sorted) {
      const { x, y } = centre(b, v);
      if (x < -20 || y < -20 || x > frame.width + 20 || y > frame.height + 20) continue;
      const label = String(b.step + 1);
      const on = b.step === focused;
      const r = (label.length > 1 ? RADIUS + 2 : RADIUS) + (on ? 2 : 0);
      const color = stepColor(b.step);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = cssColor(color, 1);
      ctx.shadowColor = "rgba(0,0,0,0.25)";
      ctx.shadowBlur = 3 * frame.dpr;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = on ? 2 : 1.5;
      ctx.strokeStyle = "rgba(255,255,255,0.95)";
      ctx.stroke();
      ctx.fillStyle = luma(color) > 150 ? "#1b1b1f" : "#ffffff";
      ctx.font = `${on ? 700 : 650} ${on ? 12 : 11}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
      ctx.fillText(label, x, y + 0.5);
    }
    ctx.restore();
    return false;
  };
}
