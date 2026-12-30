/**
 * Presenter input. One pointer tool routes each pointer by what it is:
 * - a stylus draws: the laser, or the pen or highlighter when one is picked;
 * - a finger taps through the steps (tap: next, tap near the left edge: back), drags to look around, and a long
 *   press hides or shows the controls. Before any stylus is used, a finger draws too when a drawing tool is picked;
 * - a mouse does what the picked tool does (click: next, right click or Shift: back).
 * With the laser, a quick tap still goes on (pointing is a stroke or a hold), so a stylus or a finger holding the
 * laser never has to put it away to move on. With the pen or highlighter a tap is a dot: it writes.
 * The laser and the ink are never saved.
 */
import type { Point } from "../../core/geometry";
import {
  LASER_FADE_MS,
  addPoint,
  paintInk,
  paintLaserDot,
  paintLasers,
  type InkLine,
  type LaserLine,
} from "../../render/paint/annotations";
import type { LiveLayer } from "../../render/renderer";
import type { PointerTool, ToolContext } from "../canvas/CanvasView";
import { fingersNavigate, noteStylus } from "../canvas/stylus";
import type { Show } from "./show";

export type PresentMode = "advance" | "laser" | "pen" | "highlighter";

export interface InkColors {
  laser: string;
  pen: string;
  highlighter: string;
}

export const LASER_COLORS = ["#ff3b3b", "#2ee66b", "#2e9bff", "#ffd400", "#ff3bd8"];
export const PEN_COLORS = ["#e5353b", "#1e66f5", "#1b1b1f", "#16a34a", "#ffffff"];
export const HIGHLIGHTER_COLORS = ["#ffd400", "#7cfc00", "#00e5ff", "#ff6ec7"];
export const DEFAULT_COLORS: InkColors = { laser: LASER_COLORS[0], pen: PEN_COLORS[0], highlighter: HIGHLIGHTER_COLORS[0] };

/** Movement (CSS px) under which a press is a tap. */
const TAP_PX = 8;
/** A laser press shorter than this (ms) that did not move is a tap; held longer, it points. */
const TAP_MS = 350;
/** A finger held this long without moving: a long press. */
const LONG_PRESS_MS = 600;
/** Share of the screen's width, from the left, where a tap goes back. */
const BACK_ZONE = 0.2;
/** Touches this soon after the stylus (ms), or this large (CSS px), are a palm. */
const PALM_MS = 400;
const PALM_PX = 48;
/** Ink widths, CSS px at the zoom it is drawn at. */
const PEN_PX = 3.5;
const HIGHLIGHTER_PX = 18;
/** Points closer than this (CSS px) are dropped. */
const MIN_GAP_PX = 0.75;
/** The mouse's laser dot fades this long after the mouse stops. */
const DOT_MS = 1400;

export interface PresenterInputOptions {
  show: Show;
  onStep(dir: 1 | -1): void;
  mode(): PresentMode;
  colors(): InkColors;
  /** How long a laser line stays after the pointer lifts, ms. */
  laserHoldMs(): number;
  /** A long press with a finger. */
  onLongPress(): void;
  /** Ink was added, undone or cleared. */
  onInkChange(): void;
}

export interface PresenterInput extends PointerTool {
  /** Remove the last pen or highlighter line; false when there is none. */
  undo(): boolean;
  clear(): void;
  readonly inkCount: number;
}

type Use = PresentMode;

interface Press {
  use: Use;
  at: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  moved: boolean;
  longTimer: number;
  long: boolean;
}

export function presenterInput(o: PresenterInputOptions): PresenterInput {
  const presses = new Map<number, Press>();
  const lasers: LaserLine[] = [];
  const ink: InkLine[] = [];
  const drawing = new Map<number, LaserLine | InkLine>();
  let dot: { x: number; y: number; t: number; color: string } | null = null;
  let penAt = -Infinity;

  /** What a pointer does when it goes down. */
  const route = (e: PointerEvent): Use | null => {
    const mode = o.mode();
    if (e.pointerType === "pen") {
      noteStylus();
      return mode === "advance" ? "laser" : mode;
    }
    if (e.pointerType === "touch") {
      const palm = performance.now() - penAt < PALM_MS || Math.max(e.width, e.height) > PALM_PX;
      if (palm) return null;
      return fingersNavigate() ? "advance" : mode;
    }
    return mode;
  };

  const zoomOf = (ctx: ToolContext) => ctx.camera.view.zoom;

  /** A tap: peel a tape, or go on (back: near the left edge, or a right or Shift click). */
  const tap = (e: PointerEvent, p: Point, ctx: ToolContext) => {
    const tape = o.show.scene.pick(p.x, p.y, 4 / zoomOf(ctx), (i) => o.show.isTape(i));
    if (tape >= 0) {
      o.show.togglePeel(tape);
      return;
    }
    const v = ctx.camera.view;
    const sx = (p.x - v.x) * v.zoom;
    const back = e.pointerType === "mouse" ? e.button === 2 || e.shiftKey : sx < ctx.camera.width * BACK_ZONE;
    o.onStep(back ? -1 : 1);
  };

  const live: LiveLayer = (ctx, frame) => {
    const now = frame.now;
    const z = frame.view.zoom;
    paintInk(ctx, ink);
    for (const line of drawing.values()) if ("kind" in line) paintInk(ctx, [line]);
    const hold = o.laserHoldMs();
    for (let i = lasers.length - 1; i >= 0; i--) {
      const l = lasers[i];
      if (l.liftedAt !== null && now - l.liftedAt > hold + LASER_FADE_MS) lasers.splice(i, 1);
    }
    let again = paintLasers(ctx, lasers, now, hold, z, frame.dpr);
    if (dot) {
      const age = now - dot.t;
      const fade = age < DOT_MS - 400 ? 1 : Math.max(0, (DOT_MS - age) / 400);
      paintLaserDot(ctx, dot.x, dot.y, dot.color, fade, z, frame.dpr);
      if (fade > 0) again = true;
      else dot = null;
    }
    return again;
  };

  const startDrawing = (id: number, use: Use, p: Point, ctx: ToolContext) => {
    const colors = o.colors();
    if (use === "laser") {
      const line: LaserLine = { pts: [p.x, p.y], color: colors.laser, liftedAt: null };
      lasers.push(line);
      drawing.set(id, line);
    } else if (use === "pen" || use === "highlighter") {
      const px = use === "pen" ? PEN_PX : HIGHLIGHTER_PX;
      drawing.set(id, { kind: use, pts: [p.x, p.y], color: colors[use], width: px / zoomOf(ctx) });
    }
    ctx.requestFrame();
  };

  const tool: PresenterInput = {
    takesTouch: true,
    takesRightClick: true,
    get cursor() {
      const mode = o.mode();
      return mode === "laser" ? "none" : mode === "advance" ? "default" : "crosshair";
    },
    live,
    get inkCount() {
      return ink.length;
    },
    down(e, p, ctx) {
      const use = route(e);
      if (!use) return false;
      if (e.pointerType === "pen") penAt = performance.now();
      const press: Press = {
        use,
        at: performance.now(),
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        moved: false,
        longTimer: 0,
        long: false,
      };
      if (use === "advance" && e.pointerType === "touch") {
        press.longTimer = window.setTimeout(() => {
          if (press.moved) return;
          press.long = true;
          o.onLongPress();
        }, LONG_PRESS_MS);
      }
      presses.set(e.pointerId, press);
      if (use !== "advance") {
        // The line shows where the pointer is now; the mouse's dot comes back when it moves again.
        if (use === "laser") dot = null;
        startDrawing(e.pointerId, use, p, ctx);
      }
      return true;
    },
    move(e, p, ctx) {
      const press = presses.get(e.pointerId);
      if (!press) return;
      if (e.pointerType === "pen") penAt = performance.now();
      if (!press.moved && Math.hypot(e.clientX - press.startX, e.clientY - press.startY) > TAP_PX) {
        press.moved = true;
        clearTimeout(press.longTimer);
      }
      if (press.use === "advance") {
        if (press.moved && !press.long) ctx.camera.panBy(e.clientX - press.lastX, e.clientY - press.lastY);
        press.lastX = e.clientX;
        press.lastY = e.clientY;
        return;
      }
      const line = drawing.get(e.pointerId);
      if (line && addPoint(line.pts, p.x, p.y, MIN_GAP_PX / zoomOf(ctx))) ctx.requestFrame();
    },
    up(e, p, ctx) {
      const press = presses.get(e.pointerId);
      presses.delete(e.pointerId);
      if (!press) return;
      clearTimeout(press.longTimer);
      if (e.pointerType === "pen") penAt = performance.now();
      if (press.use === "advance") {
        if (!press.moved && !press.long) tap(e, p, ctx);
        return;
      }
      const line = drawing.get(e.pointerId);
      drawing.delete(e.pointerId);
      if (!line) return;
      if (press.use === "laser" && !press.moved && performance.now() - press.at < TAP_MS) {
        // A quick tap with the laser goes on; its dot goes with it.
        lasers.splice(lasers.indexOf(line as LaserLine), 1);
        ctx.requestFrame();
        tap(e, p, ctx);
        return;
      }
      addPoint(line.pts, p.x, p.y, MIN_GAP_PX / zoomOf(ctx));
      if ("kind" in line) {
        ink.push(line);
        o.onInkChange();
      } else {
        line.liftedAt = performance.now();
      }
      ctx.requestFrame();
    },
    cancel(ctx) {
      for (const press of presses.values()) clearTimeout(press.longTimer);
      presses.clear();
      for (const line of drawing.values()) if (!("kind" in line)) line.liftedAt = performance.now();
      drawing.clear();
      ctx.requestFrame();
    },
    hover(e, p, ctx) {
      // A stylus near the glass shows nothing: the laser appears only where it touches, so writing leaves no dot
      // where the stylus came down or lifted off. A mouse, which cannot touch, shows the laser dot as it moves
      // (with the laser picked; the cursor is hidden then).
      if (e.pointerType === "pen") {
        penAt = performance.now();
        return;
      }
      if (e.pointerType !== "mouse" || o.mode() !== "laser" || !p) return;
      dot = { x: p.x, y: p.y, t: performance.now(), color: o.colors().laser };
      ctx.requestFrame();
    },
    undo() {
      if (!ink.length) return false;
      ink.pop();
      o.onInkChange();
      return true;
    },
    clear() {
      if (!ink.length) return;
      ink.length = 0;
      o.onInkChange();
    },
  };
  return tool;
}
