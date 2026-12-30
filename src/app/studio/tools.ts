/**
 * Studio pointer tools: select (click or lasso), pen and highlighter (RevealNotes ink on top of the notes) and the
 * eraser (removes RevealNotes ink, hides document ink). Each is a PointerTool for CanvasView.
 */
import { cssColor } from "../../core/color";
import { boundsOf, inflate, isEmptyBounds, pointsBounds, type Point } from "../../core/geometry";
import { decodeStroke, newStrokeRaw } from "../../format/decode";
import type { XItem } from "../../format/types";
import type { ItemKey } from "../../lesson/model";
import { paintItem } from "../../render/paint/item";
import { ACCENT } from "../../render/palette";
import type { LiveLayer, Looks } from "../../render/renderer";
import type { PointerTool, ToolContext } from "../canvas/CanvasView";
import { badgeAt, type StepBadge } from "./badges";
import type { StudioSession } from "./session";

/** Screen px within which a click hits an item; a stylus and above all a finger are less precise than a mouse. */
const HIT_PX = 6;
const hitPx = (e: PointerEvent): number => (e.pointerType === "touch" ? 16 : e.pointerType === "pen" ? 9 : HIT_PX);
/** A drag shorter than this (screen px) is a click. */
const CLICK_PX = 5;
/** Items fainter than this are context, not targets. */
const TARGET_ALPHA = 100;

const ACCENT_LINE = cssColor(ACCENT, 0.95);
const ACCENT_FILL = cssColor(ACCENT, 0.08);

export interface ToolDeps {
  session: StudioSession;
  /** The looks on screen now. */
  looks: { get(): Looks };
  /** Step numbers on screen now. */
  badges: { get(): readonly StepBadge[] };
}

const isTarget = (looks: Looks) => (i: number) => looks.alpha[i] >= TARGET_ALPHA;

// ---- select -------------------------------------------------------------------------------------------------------

export function selectTool({ session, looks, badges }: ToolDeps): PointerTool {
  let ring: Point[] = [];
  let path = 0;
  let mode: "replace" | "add" | "remove" = "replace";
  let hover = -1;
  let lastClick = { t: 0, x: 0, y: 0, key: "" };

  const live: LiveLayer = (ctx, frame) => {
    const z = frame.view.zoom;
    if (ring.length > 2 && path * z >= CLICK_PX) {
      ctx.beginPath();
      ctx.moveTo(ring[0].x, ring[0].y);
      for (const p of ring) ctx.lineTo(p.x, p.y);
      ctx.closePath();
      ctx.fillStyle = ACCENT_FILL;
      ctx.fill();
      ctx.lineWidth = 1.5 / z;
      ctx.setLineDash([6 / z, 4 / z]);
      ctx.lineDashOffset = -(frame.now / 40) / z;
      ctx.strokeStyle = ACCENT_LINE;
      ctx.stroke();
      ctx.setLineDash([]);
      return true;
    }
    if (hover >= 0 && ring.length === 0) {
      const it = session.getState().scene.items[hover];
      if (it && !isEmptyBounds(it.bounds)) {
        const b = inflate(it.bounds, 4 / z);
        ctx.lineWidth = 1 / z;
        ctx.strokeStyle = ACCENT_LINE;
        ctx.beginPath();
        ctx.roundRect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY, 4 / z);
        ctx.stroke();
      }
    }
    return false;
  };

  return {
    cursor: "default",
    live,
    down(e, p, ctx) {
      mode = e.shiftKey ? "add" : e.altKey ? "remove" : "replace";
      ring = [p];
      path = 0;
      hover = -1;
      ctx.requestFrame();
      return true;
    },
    move(_e, p, ctx) {
      const last = ring[ring.length - 1];
      const d = Math.hypot(p.x - last.x, p.y - last.y);
      if (d * ctx.camera.view.zoom < 2) return;
      path += d;
      ring.push(p);
      ctx.requestFrame();
    },
    up(e, p, ctx) {
      const { scene } = session.getState();
      const lk = looks.get();
      const zoom = ctx.camera.view.zoom;
      const dragged = path * zoom >= CLICK_PX && ring.length > 2;
      const points = ring;
      ring = [];
      ctx.requestFrame();
      // On a touch screen (finger or stylus) there is no Shift key: a step is built up loop by loop and tap by tap,
      // a tap on a stroke adds or removes it, and a miss keeps the selection (the selection bar's ✕ clears it).
      const touch = e.pointerType !== "mouse";
      if (dragged) {
        const keys = scene.inRing(points, isTarget(lk)).map((i) => scene.keys[i]);
        if (keys.length) session.select(keys, touch && mode === "replace" ? "add" : mode);
        else if (mode === "replace" && !touch) session.clearSelection();
        return;
      }
      // A step number: focus its step.
      const v = ctx.camera.view;
      const badge = badgeAt(badges.get(), v, (p.x - v.x) * zoom, (p.y - v.y) * zoom, e.pointerType === "mouse" ? 2 : 10);
      const stepId = badge ? session.getState().lesson.steps[badge.step]?.id : undefined;
      if (stepId) {
        session.setFocus({ kind: "step", id: stepId });
        return;
      }
      const i = scene.pick(p.x, p.y, hitPx(e) / zoom, isTarget(lk));
      if (i < 0) {
        if (mode === "replace" && !touch) session.clearSelection();
        return;
      }
      const key = scene.keys[i];
      const now = e.timeStamp;
      const again = now - lastClick.t < 400 && Math.hypot(e.clientX - lastClick.x, e.clientY - lastClick.y) < 8 && lastClick.key === key;
      lastClick = { t: now, x: e.clientX, y: e.clientY, key };
      if (again) {
        // Double click: the item's whole step (or group).
        session.select(groupOf(session, i), mode === "remove" ? "remove" : mode === "add" || touch ? "add" : "replace");
        return;
      }
      session.select([key], mode === "remove" ? "remove" : mode === "add" || touch ? "toggle" : "replace");
    },
    cancel(ctx) {
      ring = [];
      ctx.requestFrame();
    },
    hover(e, p, ctx) {
      const prev = hover;
      if (!p || e.pointerType === "touch") hover = -1;
      else {
        const { scene } = session.getState();
        hover = scene.pick(p.x, p.y, HIT_PX / ctx.camera.view.zoom, isTarget(looks.get()));
      }
      if (hover !== prev) ctx.requestFrame();
    },
  };
}

/** Keys that share item [i]'s placement (its step, always, hidden or new). */
function groupOf(session: StudioSession, i: number): ItemKey[] {
  const { index } = session.getState();
  const slot = index.slots[i];
  const out: ItemKey[] = [];
  for (let j = 0; j < index.keys.length; j++) if (index.slots[j] === slot) out.push(index.keys[j]);
  return out;
}

// ---- pen and highlighter ------------------------------------------------------------------------------------------

interface Sample {
  x: number;
  y: number;
  p: number;
  t: number;
}

export function inkTool({ session }: ToolDeps, kind: "pen" | "highlighter"): PointerTool {
  let samples: Sample[] = [];
  let t0 = 0;
  let preview: XItem | null = null;
  let previewCount = 0;

  const style = () => session.getState().ink[kind];

  const rawFor = (pts: Sample[], dx: number, dy: number) =>
    newStrokeRaw({
      tool: kind,
      rgba: style().color,
      baseWidth: style().width,
      samples: pts.map((s): [number, number, number] => [s.x - dx, s.y - dy, s.p]),
    });

  const live: LiveLayer = (ctx, frame, env) => {
    if (!samples.length) return false;
    if (previewCount !== samples.length) {
      previewCount = samples.length;
      preview = decodeStroke(rawFor(samples, 0, 0), { key: "ink_preview", index: -1, sourceIndex: -1, page: null });
    }
    if (preview) {
      ctx.save();
      paintItem(ctx, preview, { ...env, scale: frame.scale });
      ctx.restore();
    }
    return false;
  };

  const sample = (e: PointerEvent, p: Point): Sample => ({
    x: p.x,
    y: p.y,
    // Mice and fingers report 0.5 (or 0); give them an even line.
    p: e.pointerType === "pen" && e.pressure > 0 ? e.pressure : 0.5,
    t: Math.max(0, Math.round(e.timeStamp - t0)),
  });

  return {
    cursor: "crosshair",
    live,
    down(e, p, ctx) {
      t0 = e.timeStamp;
      samples = [sample(e, p)];
      previewCount = 0;
      ctx.requestFrame();
      return true;
    },
    move(e, p, ctx) {
      const last = samples[samples.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) * ctx.camera.view.zoom < 0.75) return;
      samples.push(sample(e, p));
      ctx.requestFrame();
    },
    up(e, p, ctx) {
      if (samples.length) samples.push(sample(e, p));
      const pts = samples;
      samples = [];
      preview = null;
      ctx.requestFrame();
      const { doc } = session.getState();
      const box = pointsBounds(pts);
      let page: number | null = null;
      let dx = 0;
      let dy = 0;
      if (doc.pages?.length) {
        // The page under the stroke's middle (the nearest one when drawn between pages).
        const cy = (box.minY + box.maxY) / 2;
        let best = 0;
        let bestD = Infinity;
        doc.pages.forEach((pg, i) => {
          const d = cy < pg.bounds.minY ? pg.bounds.minY - cy : cy > pg.bounds.maxY ? cy - pg.bounds.maxY : 0;
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        });
        page = best;
        dx = doc.pages[best].bounds.minX;
        dy = doc.pages[best].bounds.minY;
      }
      session.addInk(rawFor(pts, dx, dy), page);
    },
    cancel(ctx) {
      samples = [];
      preview = null;
      ctx.requestFrame();
    },
  };
}

// ---- eraser -------------------------------------------------------------------------------------------------------

const ERASER_PX = 10;

export function eraserTool({ session, looks }: ToolDeps): PointerTool {
  let at: Point | null = null;
  let group = "";
  let n = 0;
  let last: Point | null = null;

  const live: LiveLayer = (ctx, frame) => {
    if (!at) return false;
    const z = frame.view.zoom;
    ctx.beginPath();
    ctx.arc(at.x, at.y, ERASER_PX / z, 0, Math.PI * 2);
    ctx.lineWidth = 1.5 / z;
    ctx.strokeStyle = "rgba(120,120,130,0.9)";
    ctx.fillStyle = "rgba(255,255,255,0.25)";
    ctx.fill();
    ctx.stroke();
    return false;
  };

  const rub = (p: Point, ctx: ToolContext) => {
    const { scene } = session.getState();
    const lk = looks.get();
    const r = ERASER_PX / ctx.camera.view.zoom;
    // Sample along the drag so a fast swipe does not skip thin strokes.
    const from = last ?? p;
    const steps = Math.max(1, Math.ceil(Math.hypot(p.x - from.x, p.y - from.y) / r));
    const keys = new Set<ItemKey>();
    for (let s = 1; s <= steps; s++) {
      const x = from.x + ((p.x - from.x) * s) / steps;
      const y = from.y + ((p.y - from.y) * s) / steps;
      for (const i of scene.query(boundsOf(x - r, y - r, x + r, y + r))) {
        if (lk.alpha[i] < TARGET_ALPHA || keys.has(scene.keys[i])) continue;
        if (scene.pick(x, y, r, (j) => j === i) === i) keys.add(scene.keys[i]);
      }
    }
    last = p;
    if (keys.size) session.erase(keys, group);
  };

  return {
    cursor: "none",
    live,
    down(_e, p, ctx) {
      group = `erase-${++n}`;
      last = null;
      at = p;
      rub(p, ctx);
      ctx.requestFrame();
      return true;
    },
    move(_e, p, ctx) {
      at = p;
      rub(p, ctx);
      ctx.requestFrame();
    },
    up(_e, _p, ctx) {
      last = null;
      ctx.requestFrame();
    },
    cancel(ctx) {
      last = null;
      ctx.requestFrame();
    },
    hover(_e, p, ctx) {
      at = p;
      ctx.requestFrame();
    },
  };
}
