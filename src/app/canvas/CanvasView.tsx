/**
 * A document on a canvas, with navigation: trackpad/wheel scrolling and pinch or Ctrl/⌘+wheel zoom, two-finger
 * pan and pinch on touch screens, middle-button or Space+drag panning. Everything else a pointer does goes to the
 * current [tool] (select, draw, erase, laser…). Once a stylus is used, fingers only navigate (stylus.ts), so a
 * resting palm never draws; touches while the stylus is down are ignored.
 */
import { use, useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import type { Point } from "../../core/geometry";
import { AssetStore } from "../../render/assets";
import { Renderer, type LiveLayer, type Looks } from "../../render/renderer";
import { toDoc } from "../../render/view";
import type { DocScene } from "../../scene/scene";
import type { Camera } from "./camera";
import styles from "./CanvasView.module.css";
import { PageSourceContext } from "./pages";
import { fingersNavigate, noteStylus } from "./stylus";

export interface ToolContext {
  readonly camera: Camera;
  /** Redraw the live layer next frame. */
  requestFrame(): void;
}

/** A pointer tool. Coordinates are document px. */
export interface PointerTool {
  readonly cursor: string;
  /** Return false to ignore this pointer (it then does nothing). */
  down(e: PointerEvent, p: Point, ctx: ToolContext): boolean;
  move(e: PointerEvent, p: Point, ctx: ToolContext): void;
  up(e: PointerEvent, p: Point, ctx: ToolContext): void;
  cancel(ctx: ToolContext): void;
  /** Pointer moving with no button down (mouse/pen hover). */
  hover?(e: PointerEvent, p: Point | null, ctx: ToolContext): void;
  /** Drawn over the document every frame while set. */
  readonly live?: LiveLayer;
  /** Fingers always come to the tool, even after a stylus was used (it tells them apart itself). */
  readonly takesTouch?: boolean;
  /** The right mouse button comes to the tool too (otherwise only the left one does). */
  readonly takesRightClick?: boolean;
}

interface Props {
  scene: DocScene;
  looks: Looks;
  camera: Camera;
  tool: PointerTool | null;
  /** Dragging pans (hand tool). */
  panMode?: boolean;
  /** Extra layer drawn over the document (reveal animations, laser). */
  live?: LiveLayer | null;
  /** Called once the canvas has a size, and on later size changes. */
  onResize?: (width: number, height: number) => void;
  /** The cursor, when it is not the tool's own (set from state the tool reads later). */
  cursor?: string;
  label: string;
  className?: string;
  style?: CSSProperties;
}

type Gesture =
  | { kind: "tool"; id: number }
  | { kind: "pan"; id: number; x: number; y: number }
  | { kind: "pinch"; ids: [number, number]; dist: number; cx: number; cy: number }
  | null;

const WHEEL_LINE = 16;

export function CanvasView({ scene, looks, camera, tool, panMode = false, live = null, onResize, cursor: cursorProp, label, className, style }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<Renderer | null>(null);
  const assetsRef = useRef<AssetStore | null>(null);
  const toolRef = useRef(tool);
  const liveRef = useRef(live);
  const panModeRef = useRef(panMode);
  const onResizeRef = useRef(onResize);
  const sceneRef = useRef({ scene, looks });

  useLayoutEffect(() => {
    toolRef.current = tool;
    liveRef.current = live;
    panModeRef.current = panMode;
    onResizeRef.current = onResize;
    sceneRef.current = { scene, looks };
    rendererRef.current?.requestFrame();
  });

  const doc = scene.doc;
  const openPages = use(PageSourceContext);

  // Renderer and pictures: one per document.
  useLayoutEffect(() => {
    const canvas = canvasRef.current!;
    const assets = new AssetStore(doc, (area) => rendererRef.current?.invalidate(area), openPages);
    const renderer = new Renderer(canvas, assets);
    assetsRef.current = assets;
    rendererRef.current = renderer;
    renderer.setView(camera.view);
    const unwatch = camera.subscribe((v) => renderer.setView(v));
    // Content being revealed first, then the tool's marks (lasso, laser, pen) on top.
    const layer: LiveLayer = (ctx, frame, env) => {
      let again = false;
      const l = liveRef.current;
      if (l) again = l(ctx, frame, env) || again;
      const t = toolRef.current?.live;
      if (t) again = t(ctx, frame, env) || again;
      return again;
    };
    renderer.setLiveLayer(layer);
    renderer.setScene(sceneRef.current.scene, sceneRef.current.looks);
    return () => {
      unwatch();
      renderer.dispose();
      assets.dispose();
      rendererRef.current = null;
      assetsRef.current = null;
    };
  }, [doc, camera, openPages]);

  useLayoutEffect(() => {
    rendererRef.current?.setScene(scene, looks);
  }, [scene, looks]);

  // Size and pixel density.
  useLayoutEffect(() => {
    const host = hostRef.current!;
    let mq: MediaQueryList | null = null;
    const measure = () => {
      const r = host.getBoundingClientRect();
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      camera.resize(r.width, r.height);
      rendererRef.current?.resize(r.width, r.height, dpr);
      onResizeRef.current?.(r.width, r.height);
    };
    const watchDpr = () => {
      mq?.removeEventListener("change", onDpr);
      mq = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      mq.addEventListener("change", onDpr);
    };
    const onDpr = () => {
      measure();
      watchDpr();
    };
    const ro = new ResizeObserver(measure);
    ro.observe(host);
    measure();
    watchDpr();
    return () => {
      ro.disconnect();
      mq?.removeEventListener("change", onDpr);
    };
  }, [camera]);

  // Input.
  useEffect(() => {
    const canvas = canvasRef.current!;
    const pointers = new Map<number, { x: number; y: number; type: string }>();
    let gesture: Gesture = null;
    let space = false;
    let penDown = false;
    let wheelTimer = 0;
    const ctx: ToolContext = { camera, requestFrame: () => rendererRef.current?.requestFrame() };

    const local = (e: { clientX: number; clientY: number }) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const docPoint = (e: PointerEvent): Point => {
      const l = local(e);
      return toDoc(camera.view, l.x, l.y);
    };
    const interacting = (on: boolean) => rendererRef.current?.setInteracting(on);

    const cancelTool = () => {
      if (gesture?.kind === "tool") toolRef.current?.cancel(ctx);
    };

    const startPinch = () => {
      const ids = [...pointers.keys()].slice(-2) as [number, number];
      const a = pointers.get(ids[0])!;
      const b = pointers.get(ids[1])!;
      gesture = { kind: "pinch", ids, dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      camera.stop();
      interacting(true);
    };

    /** The stylus wins: a finger or palm already on the glass is let go (its tap, drag or pinch ends unfinished). */
    const dropTouches = () => {
      if (!gesture) return;
      const ids = gesture.kind === "pinch" ? gesture.ids : [gesture.id];
      if (!ids.every((id) => pointers.get(id)?.type === "touch")) return;
      if (gesture.kind === "tool") toolRef.current?.cancel(ctx);
      else if (gesture.kind === "pinch") interacting(false);
      else delete canvas.dataset.panning;
      for (const id of ids) pointers.delete(id);
      gesture = null;
    };

    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "pen") {
        noteStylus();
        penDown = true;
        dropTouches();
      } else if (e.pointerType === "touch" && penDown) {
        // A palm resting while the stylus writes.
        return;
      }
      const l = local(e);
      pointers.set(e.pointerId, { ...l, type: e.pointerType });
      canvas.setPointerCapture(e.pointerId);

      if (e.pointerType === "touch" && pointers.size >= 2) {
        cancelTool();
        startPinch();
        return;
      }
      if (gesture) return;
      e.preventDefault();
      const navigateOnly = e.pointerType === "touch" && fingersNavigate() && !toolRef.current?.takesTouch;
      if (e.button === 1 || space || panModeRef.current || navigateOnly || (e.button === 0 && !toolRef.current)) {
        gesture = { kind: "pan", id: e.pointerId, ...l };
        camera.stop();
        canvas.dataset.panning = "true";
        return;
      }
      if (e.pointerType === "mouse" && e.button !== 0 && !(e.button === 2 && toolRef.current?.takesRightClick)) return;
      const t = toolRef.current;
      if (t && t.down(e, docPoint(e), ctx)) gesture = { kind: "tool", id: e.pointerId };
    };

    const onMove = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      const l = local(e);
      if (!p) {
        toolRef.current?.hover?.(e, docPoint(e), ctx);
        return;
      }
      p.x = l.x;
      p.y = l.y;
      if (!gesture) return;
      if (gesture.kind === "pan" && gesture.id === e.pointerId) {
        camera.panBy(l.x - gesture.x, l.y - gesture.y);
        gesture.x = l.x;
        gesture.y = l.y;
      } else if (gesture.kind === "pinch") {
        const a = pointers.get(gesture.ids[0]);
        const b = pointers.get(gesture.ids[1]);
        if (!a || !b) return;
        const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        const cx = (a.x + b.x) / 2;
        const cy = (a.y + b.y) / 2;
        camera.panBy(cx - gesture.cx, cy - gesture.cy);
        camera.zoomAt(cx, cy, dist / gesture.dist);
        gesture.dist = dist;
        gesture.cx = cx;
        gesture.cy = cy;
      } else if (gesture.kind === "tool" && gesture.id === e.pointerId) {
        // Coalesced events give the full resolution of a fast pen stroke.
        const events = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
        for (const ce of events.length ? events : [e]) toolRef.current?.move(ce, docPoint(ce), ctx);
      }
    };

    const onUp = (e: PointerEvent) => {
      if (e.pointerType === "pen") penDown = false;
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      if (!gesture) return;
      if (gesture.kind === "tool" && gesture.id === e.pointerId) {
        if (e.type === "pointercancel") toolRef.current?.cancel(ctx);
        else toolRef.current?.up(e, docPoint(e), ctx);
        gesture = null;
      } else if (gesture.kind === "pan" && gesture.id === e.pointerId) {
        gesture = null;
        delete canvas.dataset.panning;
      } else if (gesture.kind === "pinch" && gesture.ids.includes(e.pointerId)) {
        interacting(false);
        // The finger left on the glass keeps panning.
        const rest = [...pointers.entries()].find(([, v]) => v.type === "touch");
        gesture = rest ? { kind: "pan", id: rest[0], x: rest[1].x, y: rest[1].y } : null;
      }
    };

    const onLeave = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) toolRef.current?.hover?.(e, null, ctx);
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      camera.stop();
      const scale = e.deltaMode === 1 ? WHEEL_LINE : e.deltaMode === 2 ? camera.height : 1;
      const dx = e.deltaX * scale;
      const dy = e.deltaY * scale;
      if (e.ctrlKey || e.metaKey) {
        const l = local(e);
        camera.zoomAt(l.x, l.y, Math.exp(-dy * 0.0075));
        interacting(true);
        clearTimeout(wheelTimer);
        wheelTimer = window.setTimeout(() => interacting(false), 160);
      } else if (e.shiftKey && !dx) {
        camera.panBy(-dy, 0);
      } else {
        camera.panBy(-dx, -dy);
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(target.tagName))) return;
      const down = e.type === "keydown";
      if (down) e.preventDefault();
      if (space !== down) {
        space = down;
        canvas.dataset.space = down ? "true" : "";
      }
    };

    // Safari's own pinch gesture events would zoom the page.
    const stopGesture = (e: Event) => e.preventDefault();

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("gesturestart", stopGesture);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    return () => {
      cancelTool();
      clearTimeout(wheelTimer);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("gesturestart", stopGesture);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
    };
  }, [camera]);

  const cursor = panMode ? "grab" : (cursorProp ?? tool?.cursor ?? "default");
  return (
    <div ref={hostRef} className={[styles.host, className].filter(Boolean).join(" ")} style={style}>
      <canvas ref={canvasRef} className={styles.canvas} style={{ cursor }} role="img" aria-label={label} />
    </div>
  );
}
