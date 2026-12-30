/**
 * A running presentation: how many steps are revealed, the reveal animation in progress, the camera moves that
 * keep new ink in view, peeled tape and the presenter's own temporary ink. Outside React; the screen subscribes.
 */
import { emptyBounds, inflate, isEmptyBounds, unionInto, type Bounds } from "../../core/geometry";
import type { XItem } from "../../format/types";
import { indexLesson, shownAt, startPositions, type LessonIndex } from "../../lesson/derive";
import type { Lesson, RevealStyle } from "../../lesson/model";
import { paintRevealing, planReveal, progressAt, type RevealPlan } from "../../render/reveal";
import { MARK_PEELED, type LiveLayer, type Looks } from "../../render/renderer";
import { showsWhole, type View } from "../../render/view";
import type { DocScene } from "../../scene/scene";
import type { Camera } from "../canvas/camera";

interface Reveal {
  step: number;
  items: XItem[];
  positions: number[];
  plan: RevealPlan;
  style: RevealStyle;
  area: Bounds;
  t0: number;
}

export interface ShowState {
  /** Steps revealed: 0 (only "from the start") … steps.length. */
  readonly revealed: number;
  readonly total: number;
  readonly animating: boolean;
  readonly looks: Looks;
  /** The presenter moved or zoomed the view themselves (refit brings it back). */
  readonly moved: boolean;
}

const CAMERA_MS = 650;

/**
 * "width": the page (or the lesson's ink, on a canvas) fills the screen's width and the camera scrolls down to each
 * step; "page": the camera frames what is shown, zooming out to fit a step when it must.
 */
export type FitMode = "width" | "page";

/** Fit width never zooms in further than this, nor out so far that writing is too small to read. */
const WIDTH_MAX_ZOOM = 3;
const WIDTH_MIN_ZOOM = 0.2;
/** Room kept beside a canvas's ink and above or below a step, CSS px. */
const SIDE_PX = 24;
const EDGE_PX = 32;

export class Show {
  readonly index: LessonIndex;
  private revealed: number;
  private reveal: Reveal | null = null;
  private peeled = new Set<number>();
  private looks: Looks;
  private state: ShowState;
  private readonly listeners = new Set<() => void>();
  private token = 0;
  private following = false;
  private hurry = false;
  private fitMode: FitMode = "width";
  /** The camera goes to each step as it appears. */
  private follow = true;
  /** The presenter's own animation choice for this session: style (null: as set) and speed. */
  private pace: { style: RevealStyle | null; speed: number } | null = null;
  /** Everything that ever shows (not hidden), for a canvas's width. */
  private readonly content: Bounds;
  /** What shows before the first step. */
  private readonly start: readonly number[];
  /** Camera moves under way that are the show's own, not the presenter looking around. */
  private own = 0;
  private gliding = false;
  private glideId = 0;
  private moved = false;

  constructor(
    readonly lesson: Lesson,
    readonly scene: DocScene,
    private readonly camera: Camera,
    start: number,
  ) {
    this.index = indexLesson(lesson, scene.keys.slice(0, scene.docCount));
    this.start = startPositions(this.index, lesson.settings.unplaced);
    this.revealed = Math.max(0, Math.min(lesson.steps.length, start));
    this.looks = this.computeLooks();
    this.state = this.snapshot();
    this.content = this.visibleBounds(lesson.steps.length);
    camera.subscribe(() => {
      if (this.own > 0 || (this.gliding && camera.animating)) return;
      this.setMoved(true);
    });
  }

  private setMoved(moved: boolean): void {
    if (moved === this.moved) return;
    this.moved = moved;
    this.emit();
  }

  /** Move the camera as the show (over [ms]; 0: at once), which puts back the presenter's own moving around. */
  private moveTo(target: View, ms: number): Promise<void> {
    const id = ++this.glideId;
    this.own++;
    let done = Promise.resolve();
    try {
      this.gliding = ms > 0;
      if (ms > 0) done = this.camera.animateTo(target, ms);
      else this.camera.set(target);
    } finally {
      this.own--;
    }
    this.setMoved(false);
    return done.finally(() => {
      if (id === this.glideId) this.gliding = false;
    });
  }

  /** Reveal every step with [style] (null: as set in the lesson) at [speed]. */
  setPace(style: RevealStyle | null, speed: number): void {
    this.pace = { style, speed };
  }

  /** Whether the camera goes to each step as it appears (off: it stays where the presenter puts it). */
  setFollow(on: boolean): void {
    this.follow = on;
  }

  get fit(): FitMode {
    return this.fitMode;
  }

  /** Switch between fit width and fit page, reframing what is on screen. */
  setFit(mode: FitMode, animate = true): void {
    if (mode === this.fitMode) return;
    this.fitMode = mode;
    const cam = this.camera;
    if (!cam.ready) return;
    const area = this.latestArea();
    const target = mode === "width" ? this.widthView(area, "area") : cam.fitted(this.openingView(), { maxZoom: 3, margin: 32 });
    if (!target) return;
    void this.moveTo(target, animate ? CAMERA_MS : 0);
  }

  /** The first view: from the top of the page (fit width), or what shows first and the next step (fit page). */
  frame(animate = false): void {
    const cam = this.camera;
    if (!cam.ready) return;
    const wide = this.fitMode === "width" ? this.widthView(this.openingView(), "page") : null;
    void this.moveTo(wide ?? cam.fitted(this.openingView(), { maxZoom: 3, margin: 32 }), animate ? CAMERA_MS : 0);
  }

  /**
   * Fit again: after the screen changed size (a tablet turned), or the presenter zoomed or moved around. Fit width
   * fills the width with the latest step in sight; fit page frames what is shown.
   */
  refit(animate = false): void {
    const cam = this.camera;
    if (!cam.ready || this.following) return;
    const wide = this.fitMode === "width" ? this.widthView(this.latestArea(), "area") : null;
    void this.moveTo(wide ?? cam.fitted(this.openingView(), { maxZoom: 3, margin: 32 }), animate ? CAMERA_MS : 0);
  }

  /** The ink of the last step shown, or what shows first. */
  private latestArea(): Bounds {
    const last = this.revealed > 0 ? this.boundsOf(this.stepPositions(this.revealed - 1)) : emptyBounds();
    return isEmptyBounds(last) ? this.openingView() : last;
  }

  /** The strip that fills the screen's width: the page at height [y], or the canvas's ink. */
  private column(y: number): Bounds | null {
    const pages = this.scene.doc.pages;
    if (pages?.length) return (pages.find((pg) => y <= pg.bounds.maxY) ?? pages[pages.length - 1]).bounds;
    return isEmptyBounds(this.content) ? null : this.content;
  }

  /**
   * Fit width with [area] in sight: the zoom that fills the screen's width with its column, scrolled so the area
   * shows: from the top of its page ("page"); with as much of what is above it as fits, the whole page when it
   * fits ("area"); or as little as needed from where the camera is ("keep"). An area taller than the screen shows
   * from its top. Null when that would make writing too small (a very wide canvas): the camera then frames the
   * step instead.
   */
  private widthView(area: Bounds, align: "page" | "area" | "keep"): View | null {
    const cam = this.camera;
    if (isEmptyBounds(area)) return null;
    const col = this.column((area.minY + area.maxY) / 2);
    if (!col) return null;
    const paged = !!this.scene.doc.pages?.length;
    const side = paged ? 0 : SIDE_PX;
    const zoom = Math.min(WIDTH_MAX_ZOOM, (cam.width - 2 * side) / Math.max(1, col.maxX - col.minX));
    if (zoom < WIDTH_MIN_ZOOM) return null;
    const x = (col.minX + col.maxX) / 2 - cam.width / (2 * zoom);
    const edge = EDGE_PX / zoom;
    const screenH = cam.height / zoom;
    const tall = area.maxY - area.minY + 2 * edge > screenH;
    if (align === "page") return { x, y: paged && !tall ? Math.min(area.minY - edge, col.minY) : area.minY - edge, zoom };
    const sameZoom = Math.abs(cam.view.zoom - zoom) / zoom < 0.01;
    if (tall) return { x, y: area.minY - edge, zoom };
    if (align === "area" || !sameZoom) {
      const above = paged ? col.minY : col.minY - edge;
      return { x, y: Math.min(area.minY - edge, Math.max(above, area.maxY + edge - screenH)), zoom };
    }
    let y = cam.view.y;
    if (area.maxY + edge > y + screenH) y = area.maxY + edge - screenH;
    if (area.minY - edge < y) y = area.minY - edge;
    return { x, y, zoom };
  }

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  readonly getState = (): ShowState => this.state;

  private snapshot(): ShowState {
    return { revealed: this.revealed, total: this.lesson.steps.length, animating: !!this.reveal, looks: this.looks, moved: this.moved };
  }

  private emit(): void {
    this.state = this.snapshot();
    for (const fn of this.listeners) fn();
  }

  private computeLooks(): Looks {
    const n = this.scene.items.length;
    const alpha = new Uint8Array(n);
    const glow = new Uint8Array(n);
    const mark = new Uint8Array(n);
    const { slots } = this.index;
    const unplaced = this.lesson.settings.unplaced;
    for (let i = 0; i < n; i++) if (shownAt(slots[i], this.revealed, unplaced)) alpha[i] = 255;
    if (this.reveal) for (const i of this.reveal.positions) alpha[i] = 0;
    for (const i of this.peeled) mark[i] |= MARK_PEELED;
    return { alpha, glow, mark };
  }

  private refresh(): void {
    this.looks = this.computeLooks();
    this.emit();
  }

  /** Items of step [s] (0-based), in z-order. */
  stepPositions(s: number): readonly number[] {
    return this.index.byStep[s] ?? [];
  }

  boundsOf(positions: Iterable<number>): Bounds {
    const b = emptyBounds();
    for (const i of positions) unionInto(b, this.scene.items[i].bounds);
    return b;
  }

  /** What is on screen once [revealed] steps are shown. */
  visibleBounds(revealed = this.revealed): Bounds {
    const b = this.boundsOf(this.start);
    for (let s = 0; s < revealed; s++) unionInto(b, this.boundsOf(this.stepPositions(s)));
    return b;
  }

  /** The first view: what is visible now plus the next step, or the page it is on. */
  openingView(): Bounds {
    const next = this.revealed < this.lesson.steps.length ? this.revealed : this.revealed - 1;
    const step = this.lesson.steps[Math.max(0, next)];
    if (step?.view && this.revealed === 0) return step.view;
    const b = this.visibleBounds();
    if (next >= 0) unionInto(b, this.boundsOf(this.stepPositions(next)));
    if (isEmptyBounds(b)) return this.scene.bounds;
    const pages = this.scene.doc.pages;
    if (pages?.length) {
      // On a notebook, show whole pages: the ones the ink is on.
      const out = emptyBounds();
      for (const pg of pages) if (pg.bounds.maxY >= b.minY && pg.bounds.minY <= b.maxY) unionInto(out, pg.bounds);
      if (!isEmptyBounds(out) && out.maxY - out.minY <= (pages[0].bounds.maxY - pages[0].bounds.minY) * 1.05) return out;
    }
    return b;
  }

  get done(): boolean {
    return this.revealed >= this.lesson.steps.length;
  }

  /**
   * Reveal the next step: the camera first glides to where it appears (when off screen), then it is drawn in.
   * Pressing again finishes what is under way: the glide jumps to its end and the step appears at once.
   */
  async next(): Promise<void> {
    if (this.reveal) {
      this.finish();
      return;
    }
    if (this.following) {
      this.hurry = true;
      this.camera.stop();
      return;
    }
    if (this.done) return;
    const s = this.revealed;
    const token = ++this.token;
    const step = this.lesson.steps[s];
    const positions = [...this.stepPositions(s)];
    const area = this.boundsOf(positions);
    const target = this.follow ? this.followTarget(step.view, area) : null;
    this.hurry = false;
    if (target) {
      this.following = true;
      await this.moveTo(target, CAMERA_MS);
      this.following = false;
      if (token !== this.token) return;
      if (this.hurry) void this.moveTo(target, 0);
    }
    this.revealed = s + 1;
    const style = this.pace?.style ?? step.style ?? this.lesson.settings.style;
    const items = positions.map((i) => this.scene.items[i]);
    const plan = planReveal(items, style, this.pace?.speed ?? this.lesson.settings.speed);
    if (plan.total > 0 && positions.length && !this.hurry) {
      this.reveal = { step: s, items, positions, plan, style, area, t0: performance.now() };
    }
    this.hurry = false;
    this.refresh();
  }

  /** Back one step, instantly. */
  prev(): void {
    this.token++;
    this.camera.stop();
    if (this.reveal) {
      this.reveal = null;
      this.revealed = Math.max(0, this.revealed - 1);
    } else if (this.revealed > 0) {
      this.revealed--;
    } else return;
    const view = this.lesson.steps[this.revealed - 1]?.view;
    if (view && this.follow && this.camera.ready) void this.moveTo(this.camera.fitted(view, { margin: 0, maxZoom: 16 }), CAMERA_MS);
    this.refresh();
  }

  goTo(revealed: number): void {
    this.token++;
    this.camera.stop();
    this.following = false;
    this.reveal = null;
    this.revealed = Math.max(0, Math.min(this.lesson.steps.length, revealed));
    this.refresh();
  }

  /** Back to the start: nothing revealed yet, and the first view. */
  restart(): void {
    this.goTo(0);
    this.frame(true);
  }

  /** Finish the animation in progress. */
  finish(): void {
    if (!this.reveal) return;
    this.reveal = null;
    this.refresh();
  }

  togglePeel(i: number): void {
    if (this.peeled.has(i)) this.peeled.delete(i);
    else this.peeled.add(i);
    this.refresh();
  }

  /** Item positions that are tape and on screen (peelable). */
  isTape(i: number): boolean {
    return this.scene.items[i]?.kind === "tape" && this.looks.alpha[i] > 0;
  }

  /** Where the camera should go for a step: its saved view, or just enough to bring its ink into sight. */
  private followTarget(view: Bounds | null, area: Bounds): View | null {
    const cam = this.camera;
    if (!cam.ready) return null;
    if (view) return cam.fitted(view, { margin: 0, maxZoom: 16 });
    if (isEmptyBounds(area) || showsWhole(cam.view, cam.width, cam.height, inflate(area, 4), 16)) return null;
    if (this.fitMode === "width") {
      const wide = this.widthView(area, "keep");
      if (wide) return wide;
    }
    return cam.fitted(area, { maxZoom: cam.view.zoom, margin: 48 });
  }

  /** Draws the step being revealed; true while it runs. */
  readonly live: LiveLayer = (ctx, frame, env) => {
    const r = this.reveal;
    if (!r) return false;
    const t = frame.now - r.t0;
    for (let k = 0; k < r.items.length; k++) {
      const p = progressAt(r.plan, k, t);
      if (p > 0) paintRevealing(ctx, r.items[k], env, r.style, p, r.area);
    }
    if (t >= r.plan.total) {
      queueMicrotask(() => {
        if (this.reveal === r) this.finish();
      });
      return false;
    }
    return true;
  };
}
