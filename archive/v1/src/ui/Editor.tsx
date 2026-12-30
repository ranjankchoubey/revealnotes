import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createStrokeItem, unionInto, type Bounds, type CanvasDoc, type CanvasItem, type Rgba } from "../format/xcanvas";
import { fitView, type PaperMode, type View } from "../render/draw";
import { boxRing, hitBadge, pickAt, ringInside, ringMembers, type CanvasBadge } from "../render/hit";
import { compactStages, insertStepWithItems, usedStages, type Animation, type Steps } from "../lesson/reveal";
import { clusterCanvasItems, sortClusters, type SequenceDirection } from "../lesson/clustering";
import { objectIds } from "../lesson/ids";
import { tracePath } from "../render/laser";
import { CanvasView, ZOOM_STEP, zoomAt } from "./CanvasView";
import { Icon, IconButton } from "./icons";
import { setSettings, useSettings } from "./settings";
import { SettingsPanel } from "./SettingsPanel";
import { AutoAssignModal } from "./AutoAssignModal";

const STEP_COLORS: Rgba[] = [
  [255, 99, 132, 255], [54, 214, 140, 255], [77, 163, 255, 255], [255, 177, 66, 255], [180, 120, 255, 255],
  [64, 224, 208, 255], [255, 110, 220, 255], [200, 230, 80, 255], [255, 140, 90, 255], [140, 200, 255, 255],
];
const ALWAYS: Rgba = [200, 200, 210, 255];
export const stepColor = (s: number): Rgba => (s === 0 ? ALWAYS : STEP_COLORS[(s - 1) % STEP_COLORS.length]);
const css = (c: Rgba) => `rgb(${c[0]},${c[1]},${c[2]})`;

export type SaveState = "saved" | "unsaved" | "saving";
export type EditTool = "select" | "pen" | "highlighter" | "eraser";

export const PEN_COLORS: { name: string; rgba: Rgba; hex: string }[] = [
  { name: "Black (Base)", rgba: [27, 27, 31, 255], hex: "#1b1b1f" },
  { name: "Red (Step)", rgba: [229, 53, 59, 255], hex: "#e5353b" },
  { name: "Blue (Step)", rgba: [30, 102, 245, 255], hex: "#1e66f5" },
  { name: "Green (Step)", rgba: [22, 163, 74, 255], hex: "#16a34a" },
  { name: "Orange (Step)", rgba: [255, 140, 0, 255], hex: "#ff8c00" },
];

interface Props {
  doc: CanvasDoc;
  ids: string[];
  steps: Steps;
  paper: PaperMode;
  notice: string | null;
  saveState: SaveState;
  canUndo: boolean;
  onDoc?: (doc: CanvasDoc, ids: string[], nextSteps?: Steps, record?: boolean) => void;
  onSteps: (next: Steps, record: boolean) => void;
  onUndo: () => void;
  onPaper: (p: PaperMode) => void;
  onSave: () => void;
  onExport: () => void;
  onExportPdf?: () => void;
  onLoadSteps: () => void;
  onPresent: () => void;
  onClose: () => void;
  onDismissNotice: () => void;
  /** IDs new or changed since the steps were saved, outlined until assigned. */
  fresh: Set<string>;
  onSeen: (ids: string[]) => void;
  animation: Animation;
  onAnimation: (a: Animation) => void;
}

export function Editor(p: Props) {
  const { doc, ids } = p;
  const { stages, names } = p.steps;
  const idOf = useMemo(() => new Map(doc.items.map((it, i) => [it, ids[i]])), [doc, ids]);
  const stageOf = useCallback((it: CanvasItem) => stages.get(idOf.get(it)!) ?? 0, [stages, idOf]);
  const [view, setView] = useState<View | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [active, setActive] = useState(1);
  const [hover, setHover] = useState<CanvasItem | null>(null);
  const [box, setBox] = useState<Bounds | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [zoomLocked, setZoomLocked] = useState(false);
  const [noticeHidden, setNoticeHidden] = useState(false);
  useEffect(() => {
    setNoticeHidden(false);
    const t = setTimeout(() => setNoticeHidden(true), 7000);
    return () => clearTimeout(t);
  }, [p.notice, doc]);
  const settings = useSettings();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [autoAssignOpen, setAutoAssignOpen] = useState(false);
  const [tool, setTool] = useState<EditTool>("select");
  const [penColorIdx, setPenColorIdx] = useState(0);
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const [, setOverlayTick] = useState(0);
  const currentStroke = useRef<{
    tool: "pen" | "highlighter";
    rgba: Rgba;
    samples: [number, number, number][];
  } | null>(null);
  const erasing = useRef(false);
  const [lasso, setLasso] = useState<[number, number][] | null>(null);
  const [seqOpen, setSeqOpen] = useState(false);
  const [hoverBadge, setHoverBadge] = useState<number | null>(null);
  const [badgePopover, setBadgePopover] = useState<{ step: number; screenX: number; screenY: number } | null>(null);
  // A box/lasso selection waiting to be added to the active step; taps add or remove strokes.
  const [pending, setPending] = useState<{ ring: [number, number][]; items: Set<CanvasItem> } | null>(null);
  useEffect(() => { setPending(null); setSeqOpen(false); }, [doc]);
  useEffect(() => setSeqOpen(false), [pending]);
  const clusters = useMemo(
    () => (pending && pending.items.size > 0 ? clusterCanvasItems([...pending.items]) : []),
    [pending],
  );
  const members = useCallback(
    (ring: [number, number][], mode: "touch" | "inside") => new Set(mode === "inside" ? ringInside(doc.items, ring) : ringMembers(doc.items, ring)),
    [doc],
  );
  // Once a stylus is used (auto mode), the pen selects and a finger pans, like XNotes.
  const fingerPans = settings.stylus === "always" || (settings.stylus === "auto" && settings.stylusSeen);
  const drag = useRef<{
    x: number;
    y: number;
    moved: boolean;
    hit: CanvasItem | null;
    ring: [number, number][];
    badgeHit?: CanvasBadge | null;
  } | null>(null);

  const steps = useMemo(() => {
    const s = new Set(usedStages(stages));
    if (active > 0) s.add(active);
    return [...s].sort((a, b) => a - b);
  }, [stages, active]);
  const counts = useMemo(() => {
    const m = new Map<number, number>();
    for (const s of stages.values()) m.set(s, (m.get(s) ?? 0) + 1);
    return m;
  }, [stages]);
  const assignedAny = usedStages(stages).length > 0;

  const fit = useCallback(() => size.w > 0 && setView(fitView(doc.bounds, size.w, size.h, 16)), [doc, size]);
  const [fitOpen, setFitOpen] = useState(false);

  /** What the fit modes fit: the page in view for a notebook, else the whole canvas. */
  const fitTarget = useCallback((): Bounds => {
    const pages = doc.pages;
    if (!pages || !view || size.h === 0) return doc.bounds;
    const cy = view.scrollY + size.h / (2 * view.zoom);
    return (pages.find((pg) => cy < pg.bounds.maxY + 24) ?? pages[pages.length - 1]).bounds;
  }, [doc, view, size]);

  // XNotes' fit modes: whole page/canvas, its width, its height, or actual size.
  const fitMode = (mode: "screen" | "width" | "height" | "actual") => {
    if (size.w === 0 || zoomLocked) return;
    const t = fitTarget();
    const M = 16;
    const tw = Math.max(1, t.maxX - t.minX);
    const th = Math.max(1, t.maxY - t.minY);
    const cur = view ?? fitView(t, size.w, size.h, M);
    const cx = cur.scrollX + size.w / (2 * cur.zoom);
    const cy = cur.scrollY + size.h / (2 * cur.zoom);
    userMoved.current = mode !== "screen" || !!doc.pages;
    setFitOpen(false);
    if (mode === "screen") return setView(fitView(t, size.w, size.h, M));
    if (mode === "actual") return setView({ zoom: 1, scrollX: cx - size.w / 2, scrollY: cy - size.h / 2 });
    if (mode === "width") {
      const zoom = (size.w - 2 * M) / tw;
      const inside = cy > t.minY && cy < t.maxY;
      return setView({
        zoom,
        scrollX: t.minX - M / zoom,
        scrollY: inside && !doc.pages ? cy - size.h / (2 * zoom) : t.minY - M / zoom,
      });
    }
    const zoom = (size.h - 2 * M) / th;
    return setView({ zoom, scrollX: (t.minX + t.maxX) / 2 - size.w / (2 * zoom), scrollY: t.minY - M / zoom });
  };
  const snapZooms = useMemo(() => {
    if (size.w === 0) return [];
    const t = fitTarget();
    return [(size.w - 32) / Math.max(1, t.maxX - t.minX), fitView(t, size.w, size.h, 16).zoom];
  }, [fitTarget, size]);

  const badges = useMemo<CanvasBadge[]>(() => {
    if (!settings.badges) return [];
    const byStage = new Map<number, CanvasItem[]>();
    for (const it of doc.items) {
      const s = stageOf(it);
      if (s > 0) byStage.set(s, [...(byStage.get(s) ?? []), it]);
    }
    // One number per cluster of the step's strokes (bounds within GAP, about a word gap plus a line), at its top-left.
    const GAP = 120;
    const out: CanvasBadge[] = [];
    for (const [s, items] of byStage) {
      const parent = items.map((_, i) => i);
      const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
      // Sort indexed items by minX to prune the inner loop to nearby items only.
      const indexed = items.map((it, idx) => ({ idx, b: it.bounds }));
      indexed.sort((p, q) => p.b.minX - q.b.minX);
      for (let i = 0; i < indexed.length; i++) {
        const a = indexed[i].b;
        const limitX = a.maxX + GAP;
        const idxA = indexed[i].idx;
        for (let j = i + 1; j < indexed.length; j++) {
          const b = indexed[j].b;
          if (b.minX > limitX) break;
          if (a.minX - GAP <= b.maxX && a.minY - GAP <= b.maxY && b.minY - GAP <= a.maxY) {
            const rootA = find(idxA);
            const rootB = find(indexed[j].idx);
            if (rootA !== rootB) parent[rootA] = rootB;
          }
        }
      }
      const corner = new Map<number, [number, number]>();
      items.forEach((it, i) => {
        const r = find(i);
        const c = corner.get(r);
        corner.set(r, c ? [Math.min(c[0], it.bounds.minX), Math.min(c[1], it.bounds.minY)] : [it.bounds.minX, it.bounds.minY]);
      });
      for (const [x, y] of corner.values()) {
        out.push({ x, y, label: String(s), color: stepColor(s), step: s });
      }
    }
    return out;
  }, [doc, stageOf, settings.badges]);
  // Keep the whole canvas fitted as the window resizes, until the user pans or zooms.
  const userMoved = useRef(false);
  useEffect(() => {
    if ((!view || !userMoved.current) && size.w > 0) fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size, fit]);

  const commit = useCallback(
    (stagesNext: Map<string, number>, namesNext: Map<number, string>, keep: number, record: boolean) => {
      const c = compactStages({ stages: stagesNext, names: namesNext }, keep);
      if (record || c.steps.stages !== stages || c.steps.names !== names) p.onSteps(c.steps, record);
      setActive(c.keep);
    },
    [stages, names, p],
  );
  const choose = useCallback((s: number) => commit(stages, names, s, false), [commit, stages, names]);
  const newStep = useCallback(() => {
    const nextS = (usedStages(stages).at(-1) ?? 0) + 1;
    choose(nextS);
    if (penColorIdx === 0) setPenColorIdx(1);
  }, [choose, stages, penColorIdx]);
  // Linear order for ‹ ›: Always, Step 1, Step 2, …
  const order = useMemo(() => [0, ...steps], [steps]);
  const pos = order.indexOf(active);
  const step = useCallback((d: number) => {
    const i = pos + d;
    if (i >= 0 && i < order.length) choose(order[i]);
  }, [pos, order, choose]);

  const clearStep = (s: number) => {
    const next = new Map(stages);
    for (const [id, v] of next) if (v === s) next.set(id, 0);
    commit(next, names, active === s ? 0 : active, true);
  };

  const rename = (s: number, name: string) => {
    const next = new Map(names);
    if (name.trim()) next.set(s, name);
    else next.delete(s);
    p.onSteps({ stages, names: next }, false);
  };

  const handleApplyAutoAssign = useCallback((stagesNext: Map<string, number>, namesNext: Map<number, string>, stepCount: number) => {
    commit(stagesNext, namesNext, stepCount > 0 ? 1 : 0, true);
    p.onSeen(ids);
  }, [commit, p, ids]);

  const eraseAt = useCallback((x: number, y: number, scale: number) => {
    const hit = pickAt(doc, x, y, 14 * scale);
    if (!hit) return;
    const hitIdx = doc.items.indexOf(hit);
    if (hitIdx < 0) return;
    const nextItems = doc.items.filter((_, i) => i !== hitIdx);
    const nextDoc: CanvasDoc = { ...doc, items: nextItems };
    const nextIds = objectIds(nextDoc);
    const nextStages = new Map(stages);
    const hitId = idOf.get(hit);
    if (hitId) nextStages.delete(hitId);
    if (p.onDoc) {
      p.onDoc(nextDoc, nextIds, { stages: nextStages, names }, true);
    }
    commit(nextStages, names, active, false);
  }, [doc, stages, names, active, idOf, p, commit]);

  const apply = (items: CanvasItem[], toggle: boolean) => {
    if (items.length === 0) return;
    const next = new Map(stages);
    // Tapping a stroke that is already in the active step takes it back out.
    const turnOff = toggle && active !== 0 && items.every((it) => stageOf(it) === active);
    for (const it of items) next.set(idOf.get(it)!, turnOff ? 0 : active);
    commit(next, names, active, true);
    p.onSeen(items.map((it) => idOf.get(it)!));
  };

  const confirmPending = () => {
    if (pending) apply([...pending.items], false);
    setPending(null);
  };
  const splitPendingToNewStep = useCallback(() => {
    if (!pending || pending.items.size === 0) return;
    const targetIds = [...pending.items].map((it) => idOf.get(it)!);
    const res = insertStepWithItems({ stages, names }, active, targetIds);
    commit(res.steps.stages, res.steps.names, res.newStep, true);
    p.onSeen(targetIds);
    setPending(null);
    setSeqOpen(false);
  }, [pending, idOf, stages, names, active, commit, p]);

  const sequencePending = useCallback(
    (dir: SequenceDirection = "lr") => {
      if (!pending || pending.items.size === 0) return;
      const sorted = sortClusters(clusterCanvasItems([...pending.items]), dir);
      if (sorted.length === 0) return;

      if (sorted.length === 1) {
        splitPendingToNewStep();
        return;
      }

      const startStep = active > 0 ? active + 1 : 1;
      const numNewSteps = sorted.length;
      const nextStages = new Map(stages);
      const nextNames = new Map(names);

      for (const [id, s] of stages) {
        if (s >= startStep) nextStages.set(id, s + numNewSteps);
      }
      for (const [s, name] of names) {
        if (s >= startStep) nextNames.set(s + numNewSteps, name);
      }

      const prevName = active > 0 ? names.get(active) : null;
      const basePrefix = prevName ? prevName.replace(/\s+\(Part\s+\d+\)$/i, "") : null;

      sorted.forEach((cluster, idx) => {
        const stepNum = startStep + idx;
        const stepTitle = basePrefix ? `${basePrefix} (Part ${idx + 2})` : `Step ${stepNum}`;
        nextNames.set(stepNum, stepTitle);
        for (const it of cluster.items) {
          nextStages.set(idOf.get(it)!, stepNum);
        }
      });

      const lastStep = startStep + numNewSteps - 1;
      commit(nextStages, nextNames, lastStep, true);
      p.onSeen([...pending.items].map((it) => idOf.get(it)!));
      setPending(null);
      setSeqOpen(false);
    },
    [pending, stages, active, names, commit, p, idOf, splitPendingToNewStep],
  );
  const setSelectMode = (mode: "touch" | "inside") => {
    setSettings({ selectMode: mode });
    setPending((s) => s && { ring: s.ring, items: members(s.ring, mode) });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) {
        if (e.key === "Enter" || e.key === "Escape") e.target.blur();
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === "s") { e.preventDefault(); p.onSave(); }
      else if (mod && k === "z") { e.preventDefault(); p.onUndo(); }
      else if (mod) return;
      else if (pending && e.key === "Enter") { e.preventDefault(); confirmPending(); }
      else if (pending && (k === "x" || (clusters.length <= 1 && (k === "s" || k === "n")))) { e.preventDefault(); splitPendingToNewStep(); }
      else if (pending && clusters.length > 1 && (k === "s" || k === "l")) { e.preventDefault(); sequencePending("lr"); }
      else if (pending && clusters.length > 1 && k === "d") { e.preventDefault(); sequencePending("chrono"); }
      else if (pending && clusters.length > 1 && k === "t") { e.preventDefault(); sequencePending("tb"); }
      else if (pending && k === "escape") { setPending(null); setSeqOpen(false); }
      else if (k === "b") { setTool("pen"); setColorPickerOpen(false); }
      else if (k === "e") setTool("eraser");
      else if (k === "v") setTool("select");
      else if (/^[0-9]$/.test(e.key)) { const s = Number(e.key); if (s === 0 || steps.includes(s)) choose(s); }
      else if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
      else if (k === "escape") setListOpen(false);
      else if (k === "n" || e.key === "+") newStep();
      else if (k === "p") p.onPresent();
      else if (k === "f") { userMoved.current = false; fit(); }
      else if (k === "w") fitMode("width");
      else if (k === "h") fitMode("height");
      else if (k === "l") setZoomLocked((z) => !z);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [p, steps, choose, newStep, fit, step, fitMode, pending, confirmPending, clusters, sequencePending, tool]);

  const rect = (a: { x: number; y: number }, b: { x: number; y: number }): Bounds => ({
    minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y),
  });

  const zoomBy = (factor: number) => {
    if (!view || zoomLocked) return;
    userMoved.current = true;
    setView(zoomAt(view, size.w / 2, size.h / 2, factor));
  };
  const saveIcon = p.saveState === "saved" ? "check" : "save";
  const saveLabel = p.saveState === "saving" ? "Saving…" : p.saveState === "saved" ? "Saved" : "Save";

  const stepsGroup = (
    <div className="steps-container">
      <button
        className={"chip always-chip" + (active === 0 ? " active" : "")}
        style={{ "--c": css(ALWAYS) } as React.CSSProperties}
        onClick={() => choose(0)}
        title="Visible from the start (key 0)"
      >
        Always <small>{counts.get(0) ?? 0}</small>
      </button>

      <div className="step-nav">
        <IconButton icon="prev" onClick={() => step(-1)} disabled={pos <= 0} title="Previous step (←)" />

        <div className="current-step-wrap">
          <button
            className={"chip current" + (active > 0 ? " active" : "")}
            style={{ "--c": css(stepColor(active)) } as React.CSSProperties}
            onClick={() => setListOpen((o) => !o)}
            title="All steps: rename, clear"
          >
            {active > 0 ? (
              <>
                <i />
                <span className="label">{names.get(active) || `Step ${active}`}</span>
                <small>{active}/{steps.length}</small>
              </>
            ) : (
              <>Steps <small>{steps.length}</small></>
            )}
            <Icon name="chevronDown" />
          </button>

          {listOpen && (
            <div className="steplist">
              <div className="steplist-header">
                <span>All Steps ({steps.length})</span>
                <IconButton icon="close" onClick={() => setListOpen(false)} title="Close" />
              </div>
              {steps.map((s) => (
                <div key={s} className={"row" + (s === active ? " active" : "")} style={{ "--c": css(stepColor(s)) } as React.CSSProperties}>
                  <button className="dot" onClick={() => { choose(s); setListOpen(false); }} title={`Go to step ${s}`}>
                    <i /> {s}
                  </button>
                  <input
                    value={names.get(s) ?? ""}
                    placeholder={`Step ${s} name`}
                    onFocus={() => choose(s)}
                    onChange={(e) => rename(s, e.target.value)}
                  />
                  <small>{counts.get(s) ?? 0}</small>
                  {(counts.get(s) ?? 0) > 0 && (
                    <IconButton icon="trash" onClick={() => clearStep(s)} title="Move this step's strokes back to Always" />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <IconButton icon="next" onClick={() => step(1)} disabled={pos >= order.length - 1} title="Next step (→)" />
      </div>

      <IconButton icon="plus" onClick={newStep} title="New step at the end (N)" />

      <div className="step-bar-divider" />

      <button
        className="auto-assign-btn"
        onClick={() => setAutoAssignOpen(true)}
        title="Smart Auto-Assign presentation steps"
      >
        <Icon name="sparkle" />
        <span>Auto-Assign</span>
      </button>
    </div>
  );

  return (
    <div className="editor">
      <header className="bar top-bar">
        <div className="bar-left">
          <IconButton icon="back" onClick={p.onClose} title="Open another file" />
          <span className="title" title={doc.fileName}>{doc.fileName.replace(/\.(xcanvas|xnote)$/i, "")}</span>
        </div>

        <div className="tool-strip">
          <IconButton
            icon={settings.selectTool}
            active={tool === "select"}
            onClick={() => {
              if (tool === "select") {
                setSettings({ selectTool: settings.selectTool === "lasso" ? "box" : "lasso" });
              } else {
                setTool("select");
                setColorPickerOpen(false);
              }
            }}
            title={tool === "select" ? (settings.selectTool === "lasso" ? "Lasso select (tap for box)" : "Box select (tap for lasso)") : "Select tool (V)"}
          />
          <div className="pen-btn-wrap">
            <button
              className={"ib pen-tool-btn" + (tool === "pen" ? " on" : "")}
              onClick={() => {
                if (tool === "pen") setColorPickerOpen((o) => !o);
                else { setTool("pen"); setColorPickerOpen(false); }
              }}
              title="Pen tool (B): draw directly into active step. Tap again to choose color."
            >
              <Icon name="pen" />
              <span className="pen-color-pip" style={{ background: PEN_COLORS[penColorIdx].hex }} />
            </button>
            {colorPickerOpen && (
              <div className="menu color-palette">
                <div className="color-palette-title">Pen Color</div>
                <div className="color-palette-grid">
                  {PEN_COLORS.map((c, i) => (
                    <button
                      key={c.name}
                      className={"color-chip" + (i === penColorIdx ? " active" : "")}
                      onClick={() => { setPenColorIdx(i); setColorPickerOpen(false); }}
                      title={c.name}
                    >
                      <span className="color-circle" style={{ background: c.hex }} />
                      <span className="color-name">{c.name.split(" ")[0]}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <IconButton
            icon="highlighter"
            active={tool === "highlighter"}
            onClick={() => { setTool("highlighter"); setColorPickerOpen(false); }}
            title="Highlighter tool"
          />
          <IconButton
            icon="eraser"
            active={tool === "eraser"}
            onClick={() => { setTool("eraser"); setColorPickerOpen(false); }}
            title="Eraser tool (E): tap or drag to erase ink"
          />
        </div>

        <div className="bar-right">
          <div className="fitwrap">
            <button className="pct-pill" onClick={() => setFitOpen((o) => !o)} title="Zoom & Fit (W: width, H: height, F: screen, L: lock)">
              <span>{view ? Math.round(view.zoom * 100) : 100}%</span>
              <Icon name="chevronDown" />
            </button>
            {fitOpen && (
              <div className="menu zoom-menu">
                <button onClick={() => { zoomBy(ZOOM_STEP); setFitOpen(false); }}>
                  Zoom in <kbd>+</kbd>
                </button>
                <button onClick={() => { zoomBy(1 / ZOOM_STEP); setFitOpen(false); }}>
                  Zoom out <kbd>-</kbd>
                </button>
                <hr className="menu-divider" />
                <button onClick={() => fitMode("width")}>Fit width <kbd>W</kbd></button>
                <button onClick={() => fitMode("height")}>Fit height <kbd>H</kbd></button>
                <button onClick={() => fitMode("screen")}>Fit screen <kbd>F</kbd></button>
                <button onClick={() => fitMode("actual")}>100%</button>
                <hr className="menu-divider" />
                <button onClick={() => { setZoomLocked((z) => !z); setFitOpen(false); }}>
                  {zoomLocked ? "Unlock zoom" : "Lock zoom"} <kbd>L</kbd>
                </button>
              </div>
            )}
          </div>
          <IconButton icon="undo" onClick={p.onUndo} disabled={!p.canUndo} title="Undo (⌘/Ctrl+Z)" />
          <IconButton icon={saveIcon} label={saveLabel} className={p.saveState === "unsaved" ? "attn" : ""} onClick={p.onSave} title="Save steps (⌘/Ctrl+S)" />
          <IconButton icon="gear" active={settingsOpen} onClick={() => setSettingsOpen((o) => !o)} title="Settings, export, load steps" />
          <IconButton icon="play" label="Present" className="primary present-btn" onClick={p.onPresent} title="Present (P)" />
        </div>
      </header>
      {settingsOpen && (
        <SettingsPanel
          scope="edit"
          onClose={() => setSettingsOpen(false)}
          paper={p.paper}
          onPaper={p.onPaper}
          onLoadSteps={() => { setSettingsOpen(false); p.onLoadSteps(); }}
          onExport={() => { setSettingsOpen(false); p.onExport(); }}
          onExportPdf={p.onExportPdf ? () => { setSettingsOpen(false); p.onExportPdf!(); } : undefined}
          animation={p.animation}
          onAnimation={p.onAnimation}
        />
      )}
      {autoAssignOpen && (
        <AutoAssignModal
          doc={doc}
          ids={ids}
          isOpen={autoAssignOpen}
          onClose={() => setAutoAssignOpen(false)}
          onApply={handleApplyAutoAssign}
        />
      )}

      <div className="stage">
        <CanvasView
          doc={doc}
          view={view}
          zoomLocked={zoomLocked}
          fingerPans={fingerPans}
          snapZooms={snapZooms}
          onView={(v) => {
            userMoved.current = true;
            setView(v);
            if (badgePopover) setBadgePopover(null);
          }}
          onSize={(w, h) => setSize({ w, h })}
          cursor={tool === "pen" || tool === "highlighter" ? "crosshair" : tool === "eraser" ? "cell" : (hoverBadge !== null ? "pointer" : (hover ? "pointer" : "crosshair"))}
          onDown={(c) => {
            setListOpen(false);
            setSettingsOpen(false);
            setColorPickerOpen(false);
            setAutoAssignOpen(false);
            setBadgePopover(null);
            if (c.event.pointerType === "pen" && !settings.stylusSeen) setSettings({ stylusSeen: true });
            if (tool === "pen" || tool === "highlighter") {
              const rgba = tool === "pen" ? PEN_COLORS[penColorIdx].rgba : ([255, 212, 0, 255] as Rgba);
              const pVal = c.event.pressure > 0 ? c.event.pressure : 0.5;
              currentStroke.current = { tool, rgba, samples: [[c.x, c.y, pVal]] };
              setOverlayTick((t) => t + 1);
              return;
            }
            if (tool === "eraser") {
              erasing.current = true;
              eraseAt(c.x, c.y, c.scale);
              return;
            }
            const badgeHit = (tool === "select" && view) ? hitBadge(badges, view, c.x, c.y, 26) : null;
            drag.current = { x: c.x, y: c.y, moved: false, hit: pickAt(doc, c.x, c.y, 5 * c.scale), ring: [[c.x, c.y]], badgeHit };
          }}
          onMove={(c) => {
            if (tool === "pen" || tool === "highlighter") {
              const s = currentStroke.current;
              if (!s) return;
              for (const [x, y] of c.samples) {
                const [lx, ly] = s.samples[s.samples.length - 1];
                if (Math.hypot(x - lx, y - ly) / c.scale >= 0.75) {
                  const pVal = c.event.pressure > 0 ? c.event.pressure : 0.5;
                  s.samples.push([x, y, pVal]);
                }
              }
              setOverlayTick((t) => t + 1);
              return;
            }
            if (tool === "eraser" && erasing.current) {
              for (const [x, y] of c.samples) eraseAt(x, y, c.scale);
              return;
            }
            const d = drag.current;
            if (!d) {
              if (tool === "select" && view) {
                const hitB = hitBadge(badges, view, c.x, c.y, 22);
                if (hitB) {
                  setHoverBadge(hitB.step);
                  setHover(null);
                  return;
                } else if (hoverBadge !== null) {
                  setHoverBadge(null);
                }
              }
              setHover(pickAt(doc, c.x, c.y, 5 * c.scale));
              return;
            }
            if (!d.moved && Math.hypot(c.x - d.x, c.y - d.y) / c.scale < 4) return;
            d.moved = true;
            setHover(null);
            if (settings.selectTool === "box") {
              setBox(rect(d, c));
              return;
            }
            const [lx, ly] = d.ring[d.ring.length - 1];
            // Decimate by on-screen spacing like XNotes (LASSO_MIN_STEP_PX = 3).
            if (Math.hypot(c.x - lx, c.y - ly) / c.scale >= 3) {
              d.ring.push([c.x, c.y]);
              setLasso([...d.ring]);
            }
          }}
          onUp={(c) => {
            if (tool === "pen" || tool === "highlighter") {
              const s = currentStroke.current;
              currentStroke.current = null;
              setOverlayTick((t) => t + 1);
              if (!s || s.samples.length < 1) return;
              if (s.samples.length === 1) {
                s.samples.push([s.samples[0][0] + 0.1, s.samples[0][1] + 0.1, s.samples[0][2]]);
              }
              const newStroke = createStrokeItem({
                tool: s.tool,
                rgba: s.rgba,
                baseWidth: s.tool === "highlighter" ? 18 : 3.5,
                samples: s.samples,
                index: doc.items.length,
              });
              const nextItems = [...doc.items, newStroke];
              const nextBounds = { ...doc.bounds };
              unionInto(nextBounds, newStroke.bounds);
              const nextDoc: CanvasDoc = { ...doc, items: nextItems, bounds: nextBounds };
              const nextIds = objectIds(nextDoc);
              const newId = nextIds[nextIds.length - 1];
              const nextStages = new Map(stages);
              nextStages.set(newId, active);
              if (p.onDoc) {
                p.onDoc(nextDoc, nextIds, { stages: nextStages, names }, true);
              }
              commit(nextStages, names, active, false);
              return;
            }
            if (tool === "eraser") {
              erasing.current = false;
              return;
            }
            const d = drag.current;
            drag.current = null;
            setBox(null);
            setLasso(null);
            if (!d) return;
            if (d.moved) {
              const ring = settings.selectTool === "box" ? boxRing(rect(d, c)) : [...d.ring, [c.x, c.y] as [number, number]];
              if (ring.length >= 3) setPending({ ring, items: members(ring, settings.selectMode) });
            } else if (d.badgeHit) {
              const b = d.badgeHit;
              if (pending && pending.items.size > 0) {
                // Assign selected strokes directly to the tapped badge's step
                const next = new Map(stages);
                for (const it of pending.items) next.set(idOf.get(it)!, b.step);
                commit(next, names, b.step, true);
                p.onSeen([...pending.items].map((it) => idOf.get(it)!));
                setPending(null);
              } else {
                choose(b.step);
                if (view) {
                  const sx = (b.x - view.scrollX) * view.zoom - 8;
                  const sy = (b.y - view.scrollY) * view.zoom - 8;
                  setBadgePopover((prev) => (prev?.step === b.step ? null : { step: b.step, screenX: sx, screenY: sy }));
                }
              }
            } else if (d.hit && pending) {
              const items = new Set(pending.items);
              if (!items.delete(d.hit)) items.add(d.hit);
              setPending({ ring: pending.ring, items });
            } else if (d.hit) apply([d.hit], true);
          }}
          onCancel={() => {
            currentStroke.current = null;
            erasing.current = false;
            setOverlayTick((t) => t + 1);
            drag.current = null;
            setBox(null);
            setLasso(null);
          }}
          onLeave={() => { setHover(null); setHoverBadge(null); }}
          options={{
            paper: p.paper,
            halo: (it) => {
              const s = stageOf(it);
              if (s === 0) return undefined;
              // Current step glows; others stay faint so long lectures with repeating colours stay readable.
              const [r, g, b] = stepColor(s);
              return [r, g, b, s === active ? 160 : 40];
            },
            hover,
            marquee: box,
            lasso: lasso ?? pending?.ring ?? null,
            selected: pending ? (it) => pending.items.has(it) : undefined,
            flagged: p.fresh.size ? (it) => p.fresh.has(idOf.get(it)!) : undefined,
            accent: stepColor(active),
            badges,
            activeStep: active,
            hoverBadgeStep: hoverBadge ?? undefined,
            overlay: (ctx) => {
              const s = currentStroke.current;
              if (s && s.samples.length > 0) {
                ctx.save();
                ctx.lineCap = ctx.lineJoin = "round";
                ctx.globalAlpha = s.tool === "highlighter" ? 0.35 : (s.rgba[3] / 255);
                ctx.strokeStyle = `rgb(${s.rgba[0]},${s.rgba[1]},${s.rgba[2]})`;
                ctx.lineWidth = s.tool === "highlighter" ? 18 : 3.5;
                ctx.beginPath();
                tracePath(ctx, s.samples.map(([x, y]) => [x, y]));
                ctx.stroke();
                ctx.restore();
              }
            },
          }}
        />
        {!noticeHidden && (p.notice || doc.warnings.length > 0) && (
          <div className="notice" onClick={() => { setNoticeHidden(true); p.onDismissNotice(); }} title="Click to dismiss">
            {p.notice && <div>{p.notice}</div>}
            {doc.warnings.map((w) => <div key={w} className="muted">{w}</div>)}
          </div>
        )}
        {badgePopover && (
          <div
            className="badge-popover"
            style={{
              left: `${Math.min(Math.max(12, badgePopover.screenX - 85), Math.max(12, size.w - 180))}px`,
              top: `${badgePopover.screenY > 80 ? badgePopover.screenY - 72 : badgePopover.screenY + 24}px`,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="badge-popover-header">
              <span className="badge-popover-pip" style={{ background: css(stepColor(badgePopover.step)) }} />
              <span className="badge-popover-title">{names.get(badgePopover.step) || `Step ${badgePopover.step}`}</span>
              <small className="badge-popover-count">{counts.get(badgePopover.step) ?? 0}</small>
            </div>
            <div className="badge-popover-actions">
              <button
                type="button"
                className="badge-action-btn"
                onClick={() => {
                  setListOpen(true);
                  setBadgePopover(null);
                }}
                title="Rename step"
              >
                <Icon name="pen" />
                <span>Rename</span>
              </button>
              {(counts.get(badgePopover.step) ?? 0) > 0 && (
                <button
                  type="button"
                  className="badge-action-btn danger"
                  onClick={() => {
                    clearStep(badgePopover.step);
                    setBadgePopover(null);
                  }}
                  title="Move step's strokes back to Always"
                >
                  <Icon name="trash" />
                  <span>Clear</span>
                </button>
              )}
            </div>
          </div>
        )}
        {pending && (
          <div className="selbar" onPointerDown={(e) => e.stopPropagation()}>
            <span className="seg">
              <button className={settings.selectMode === "touch" ? "on" : ""} onClick={() => setSelectMode("touch")} title="Strokes the boundary touches or surrounds">
                Touching
              </button>
              <button className={settings.selectMode === "inside" ? "on" : ""} onClick={() => setSelectMode("inside")} title="Only strokes wholly inside the boundary">
                Inside
              </button>
            </span>
            <span className="count">{pending.items.size} selected</span>
            <span className="muted tip-text">tap strokes to add or remove</span>
            <button onClick={() => setPending(null)} title="Cancel (Esc)">Cancel</button>
            <button
              className="split-step-btn"
              onClick={splitPendingToNewStep}
              disabled={pending.items.size === 0}
              title={`Split selected strokes into a new step right after ${active > 0 ? (names.get(active) || `Step ${active}`) : "Always"} (X)`}
            >
              <Icon name="plus" />
              <span>Split as Step</span>
            </button>
            {clusters.length > 1 && (
              <div className="seqwrap">
                <button
                  className="seqbtn"
                  onClick={() => sequencePending("lr")}
                  title={`Cluster into ${clusters.length} steps from left to right (S)`}
                >
                  Sequence ({clusters.length} steps: L → R)
                </button>
                <button
                  className="seqopt"
                  onClick={() => setSeqOpen((o) => !o)}
                  title="More directions (Order Drawn, Top to Bottom)"
                >
                  ▾
                </button>
                {seqOpen && (
                  <div className="menu seqmenu">
                    <button onClick={() => sequencePending("lr")}>
                      Left → Right <kbd>L</kbd>
                    </button>
                    <button onClick={() => sequencePending("chrono")}>
                      Order Drawn <kbd>D</kbd>
                    </button>
                    <button onClick={() => sequencePending("tb")}>
                      Top → Bottom <kbd>T</kbd>
                    </button>
                  </div>
                )}
              </div>
            )}
            <button className="primary" onClick={confirmPending} disabled={pending.items.size === 0} title="Add to the step (Enter)">
              Add to {active > 0 ? names.get(active) || `Step ${active}` : "Always"}
            </button>
          </div>
        )}
        {!assignedAny && !pending && (
          <div className="hint">
            Pick a step, then tap strokes or draw a loop around them.{" "}
            <button className="link" onClick={p.onLoadSteps}>Have a .reveal.json? Load it</button>
          </div>
        )}
      </div>

      <footer className="bar bottom-bar">{stepsGroup}</footer>
    </div>
  );
}
