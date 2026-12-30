import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { isEmptyBounds } from "../../core/geometry";
import { stepLabel } from "../../lesson/model";
import { showsWhole, zoomAround } from "../../render/view";
import type { Camera } from "../canvas/camera";
import { CanvasView } from "../canvas/CanvasView";
import { Button, IconButton } from "../ui/Button";
import { Menu, type MenuEntry } from "../ui/Menu";
import { Latest, plural, touchFirst } from "../util";
import { boundsOfKeys, type StudioCommands } from "./commands";
import { clearSuggested, peekSuggested } from "./fresh";
import { badgeLayer, stepBadges } from "./badges";
import { studioLooks } from "./looks";
import styles from "./Studio.module.css";
import { eraserTool, inkTool, selectTool } from "./tools";
import { useSession, useStudio } from "./useStudio";

export function CanvasArea({ camera, commands, onAuto }: { camera: Camera; commands: StudioCommands; onAuto: () => void }) {
  const session = useSession();
  const scene = useStudio((s) => s.scene);
  const index = useStudio((s) => s.index);
  const selection = useStudio((s) => s.selection);
  const focus = useStudio((s) => s.focus);
  const colorBySteps = useStudio((s) => s.colorBySteps);
  const showHidden = useStudio((s) => s.showHidden);
  const draft = useStudio((s) => s.draft);
  const tool = useStudio((s) => s.tool);
  const lesson = useStudio((s) => s.lesson);

  const looks = useMemo(
    () => studioLooks({ index, selection, focus, colorBySteps, showHidden, draft }),
    [index, selection, focus, colorBySteps, showHidden, draft],
  );
  const [latestLooks] = useState(() => new Latest(looks));
  useLayoutEffect(() => latestLooks.set(looks), [latestLooks, looks]);

  const stepNumbers = useStudio((s) => s.stepNumbers);
  const badges = useMemo(() => (stepNumbers && !draft ? stepBadges(index, scene) : []), [stepNumbers, draft, index, scene]);
  const focusIndex = focus?.kind === "step" ? (index.stepIndex.get(focus.id) ?? -1) : -1;
  const [latestBadges] = useState(() => new Latest({ badges, focused: focusIndex }));
  useLayoutEffect(() => latestBadges.set({ badges, focused: focusIndex }), [latestBadges, badges, focusIndex]);
  const numbers = useMemo(() => badgeLayer(() => latestBadges.get()), [latestBadges]);

  const tools = useMemo(() => {
    const deps = { session, looks: latestLooks, badges: { get: () => latestBadges.get().badges } };
    return { select: selectTool(deps), pen: inkTool(deps, "pen"), highlighter: inkTool(deps, "highlighter"), eraser: eraserTool(deps) };
  }, [session, latestLooks, latestBadges]);

  // First view: the whole canvas, or the first page of a notebook. When the width changes a lot (a tablet turned,
  // a window resized), the same width of the notes stays on screen.
  const lastWidth = useRef(0);
  const onResize = useCallback(
    (width: number, height: number) => {
      if (!camera.ready) return;
      const before = lastWidth.current;
      lastWidth.current = width;
      if (!before) {
        const first = scene.doc.pages?.[0]?.bounds;
        void camera.fit(first ?? scene.bounds, { maxZoom: 2 });
      } else if (Math.abs(width - before) / before > 0.15) {
        camera.set(zoomAround(camera.view, width / 2, height / 2, width / before));
      }
    },
    [camera, scene],
  );
  const [touch] = useState(touchFirst);

  // Bring the focused step into view when it is off screen (pan, and zoom out only if it does not fit).
  useEffect(() => {
    if (!focus || !camera.ready) return;
    const b = boundsOfKeys(session, session.keysOf(focus));
    if (isEmptyBounds(b) || showsWhole(camera.view, camera.width, camera.height, b, 24)) return;
    void camera.fit(b, { animate: 380, maxZoom: camera.view.zoom, margin: 56 });
  }, [focus, camera, session]);

  // Just imported with suggested steps: say so once, with the way out.
  const [suggested, setSuggested] = useState(() => peekSuggested(lesson.id));
  useEffect(() => clearSuggested(), []);
  // The "not in a step" note, once put away, comes back only when more ink is left out.
  const [quietAt, setQuietAt] = useState(0);
  const unplaced = index.unplaced.length;

  return (
    <section className={styles.canvasArea} aria-label="Canvas">
      <CanvasView
        className={styles.canvas}
        scene={scene}
        looks={looks}
        camera={camera}
        tool={tool === "hand" ? null : tools[tool]}
        panMode={tool === "hand"}
        live={numbers}
        onResize={onResize}
        label={`${lesson.title}: notes canvas`}
      />

      <div className={styles.banners}>
        {suggested !== null && !draft && (
          <div className={styles.banner} role="status">
            <span>
              <strong>{plural(suggested, "step")} suggested</strong> from the order you wrote in. Change them freely.
            </span>
            <Button size="s" variant="ghost" onClick={onAuto}>
              Other suggestions
            </Button>
            <Button
              size="s"
              variant="secondary"
              onClick={() => {
                session.clearSteps();
                setSuggested(null);
              }}
            >
              Start from scratch
            </Button>
            <IconButton icon="close" label="Dismiss" size="s" tooltip={false} onClick={() => setSuggested(null)} />
          </div>
        )}
        {unplaced > quietAt && !draft && (
          <div className={`${styles.banner} ${styles.bannerWarn}`} role="status">
            <span>
              <strong>{plural(unplaced, "stroke")}</strong> {unplaced === 1 ? "isn’t" : "aren’t"} in a step
              {lesson.settings.unplaced === "show" ? " (shown from the start)" : " (hidden when presenting)"}
              {selection.size ? "" : touch ? " — select some, then tap Make step" : " — select some, then press Enter"}
            </span>
            <Button size="s" variant="ghost" onClick={() => session.selectUnplaced()}>
              Select all
            </Button>
            <Button size="s" variant="secondary" onClick={() => session.placeRestAsStep()}>
              Make them the last step
            </Button>
            <IconButton icon="close" label="Dismiss" size="s" tooltip={false} onClick={() => setQuietAt(unplaced)} />
          </div>
        )}
      </div>

      <div className={styles.bottomDock}>
        {selection.size > 0 && <SelectionBar />}
        <div className={styles.dockRow}>
          <StepNav focusIndex={focusIndex} onPresent={commands.present} onStep={commands.stepFocus} />
          <ZoomControls camera={camera} commands={commands} />
        </div>
      </div>
    </section>
  );
}

function SelectionBar() {
  const session = useSession();
  const selection = useStudio((s) => s.selection);
  const lesson = useStudio((s) => s.lesson);
  const focus = useStudio((s) => s.focus);
  const index = useStudio((s) => s.index);
  const fi = focus?.kind === "step" ? (index.stepIndex.get(focus.id) ?? -1) : -1;
  const focused = fi >= 0 ? lesson.steps[fi] : null;

  const entries: MenuEntry[] = [
    { label: "From the start", icon: "eye", shortcut: "0", onSelect: () => session.placeSelection("always") },
    { kind: "separator" },
    ...lesson.steps.map(
      (s, i): MenuEntry => ({
        label: `${i + 1}. ${stepLabel(s, i)}`,
        hint: i < 9 ? String(i + 1) : undefined,
        onSelect: () => session.placeSelection(s.id),
      }),
    ),
    ...(lesson.steps.length ? [{ kind: "separator" } as const] : []),
    { label: "Hidden", icon: "eyeOff", onSelect: () => session.placeSelection("hidden") },
  ];

  return (
    <div className={styles.selectionBar} role="toolbar" aria-label="Selection">
      <span className={styles.selCount}>{plural(selection.size, "item")}</span>
      <Button size="s" variant="primary" icon="plus" onClick={() => session.newStepFromSelection()} title="Make the selection the next step (Enter)">
        Make step
      </Button>
      {focused && (
        <Button size="s" icon="check" onClick={() => session.placeSelection(focused.id)} title={`Move to ${stepLabel(focused, fi)}`}>
          Add to {fi + 1}
        </Button>
      )}
      <Menu label="Move selection to" entries={entries} placement="top">
        {(props) => (
          <Button size="s" icon="steps" {...props}>
            Move to…
          </Button>
        )}
      </Menu>
      <IconButton icon="eyeOff" label="Hide" shortcut="Delete" size="s" tooltip="top" onClick={() => session.eraseSelection()} />
      <IconButton icon="close" label="Deselect" shortcut="Escape" size="s" tooltip="top" onClick={() => session.clearSelection()} />
    </div>
  );
}

function StepNav({ focusIndex, onStep, onPresent }: { focusIndex: number; onStep: (d: 1 | -1) => void; onPresent: () => void }) {
  const session = useSession();
  const lesson = useStudio((s) => s.lesson);
  const n = lesson.steps.length;
  if (!n) return null;
  const step = focusIndex >= 0 ? lesson.steps[focusIndex] : null;
  return (
    <div className={styles.stepNav} role="group" aria-label="Walk through steps">
      <IconButton icon="chevronLeft" label="Previous step" shortcut="ArrowLeft" size="s" tooltip="top" onClick={() => onStep(-1)} />
      <button type="button" className={styles.stepNavLabel} onClick={() => session.setFocus(null)} title={step ? "Show the whole lesson" : undefined}>
        {step ? (
          <>
            <span className={styles.stepNavNum}>
              {focusIndex + 1}/{n}
            </span>{" "}
            {stepLabel(step, focusIndex)}
          </>
        ) : (
          <>Whole lesson · {plural(n, "step")}</>
        )}
      </button>
      <IconButton icon="chevronRight" label="Next step" shortcut="ArrowRight" size="s" tooltip="top" onClick={() => onStep(1)} />
      <IconButton icon="play" label={step ? "Present from this step" : "Present"} size="s" tooltip="top" onClick={onPresent} />
    </div>
  );
}

function ZoomControls({ camera, commands }: { camera: Camera; commands: StudioCommands }) {
  const zoom = useSyncExternalStore(
    (cb) => camera.subscribe(cb),
    () => Math.round(camera.view.zoom * 100),
  );
  return (
    <div className={styles.zoom} role="group" aria-label="Zoom">
      <IconButton icon="fitWidth" label="Fit width" shortcut="W" size="s" tooltip="top" onClick={commands.fitWidth} />
      <IconButton className={styles.zoomStep} icon="minus" label="Zoom out" shortcut="Mod+-" size="s" tooltip="top" onClick={commands.zoomOut} />
      <button type="button" className={styles.zoomValue} onClick={commands.fitAll} title="Fit lesson (Shift+F)">
        {zoom}%
      </button>
      <IconButton className={styles.zoomStep} icon="plus" label="Zoom in" shortcut="Mod+=" size="s" tooltip="top" onClick={commands.zoomIn} />
    </div>
  );
}
