/**
 * The camera over a canvas: pan, zoom and fitted views, with smooth transitions. Lives outside React (it changes
 * every frame during gestures); components that show the zoom subscribe to it.
 */
import { isEmptyBounds, type Bounds } from "../../core/geometry";
import { clamp } from "../../core/math";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  fitBounds,
  lerpView,
  panBy,
  sameView,
  visibleBounds,
  zoomAround,
  type Insets,
  type View,
} from "../../render/view";

const easeInOut = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

const reducedMotion = (): boolean =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export class Camera {
  private current: View = { x: 0, y: 0, zoom: 1 };
  private w = 0;
  private h = 0;
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private anim = 0;
  private settle: (() => void) | null = null;
  private readonly listeners = new Set<(v: View) => void>();

  get view(): View {
    return this.current;
  }

  get width(): number {
    return this.w;
  }

  get height(): number {
    return this.h;
  }

  get ready(): boolean {
    return this.w > 0 && this.h > 0;
  }

  subscribe(fn: (v: View) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** CSS size of the canvas; keeps the centre in place. */
  resize(width: number, height: number): void {
    if (width === this.w && height === this.h) return;
    const v = this.current;
    const first = !this.ready;
    const cx = v.x + this.w / 2 / v.zoom;
    const cy = v.y + this.h / 2 / v.zoom;
    this.w = width;
    this.h = height;
    if (!first) this.set({ x: cx - width / 2 / v.zoom, y: cy - height / 2 / v.zoom, zoom: v.zoom });
  }

  /** Space covered by floating panels; fitted views keep clear of it. */
  setInsets(insets: Insets): void {
    this.insets = insets;
  }

  set(view: View): void {
    this.stop();
    this.apply(view);
  }

  private apply(view: View): void {
    const v = { x: view.x, y: view.y, zoom: clamp(view.zoom, MIN_ZOOM, MAX_ZOOM) };
    if (sameView(v, this.current)) return;
    this.current = v;
    for (const fn of this.listeners) fn(v);
  }

  /** Stop a glide where it is (its promise resolves). */
  stop(): void {
    if (this.anim) cancelAnimationFrame(this.anim);
    this.anim = 0;
    const settle = this.settle;
    this.settle = null;
    settle?.();
  }

  get animating(): boolean {
    return this.anim !== 0;
  }

  /** Glide to [target] over [ms] (instant with reduced motion). Resolves when it arrives or is interrupted. */
  animateTo(target: View, ms = 420): Promise<void> {
    this.stop();
    if (ms <= 0 || reducedMotion() || !this.ready) {
      this.apply(target);
      return Promise.resolve();
    }
    const from = this.current;
    const t0 = performance.now();
    return new Promise((resolve) => {
      this.settle = resolve;
      const tick = (now: number) => {
        const t = Math.min(1, (now - t0) / ms);
        this.apply(lerpView(from, target, easeInOut(t), this.w, this.h));
        if (t < 1) this.anim = requestAnimationFrame(tick);
        else {
          this.anim = 0;
          this.settle = null;
          resolve();
        }
      };
      this.anim = requestAnimationFrame(tick);
    });
  }

  /** The view that shows [b] whole. */
  fitted(b: Bounds, opts: { margin?: number; maxZoom?: number } = {}): View {
    return fitBounds(b, this.w, this.h, { insets: this.insets, margin: opts.margin ?? 40, maxZoom: opts.maxZoom ?? 4 });
  }

  fit(b: Bounds, opts: { animate?: number; margin?: number; maxZoom?: number } = {}): Promise<void> {
    if (isEmptyBounds(b) || !this.ready) return Promise.resolve();
    const v = this.fitted(b, opts);
    return opts.animate ? this.animateTo(v, opts.animate) : (this.set(v), Promise.resolve());
  }

  zoomAt(sx: number, sy: number, factor: number): void {
    this.set(zoomAround(this.current, sx, sy, factor));
  }

  /** Zoom by [factor] around the centre, smoothly. */
  zoomBy(factor: number): void {
    void this.animateTo(zoomAround(this.current, this.w / 2, this.h / 2, factor), 180);
  }

  panBy(dx: number, dy: number): void {
    this.set(panBy(this.current, dx, dy));
  }

  visible(): Bounds {
    return visibleBounds(this.current, this.w, this.h);
  }
}
