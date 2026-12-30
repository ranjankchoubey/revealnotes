/**
 * The presentation screen: the lesson revealed step by step. Made for a tablet first: a tap goes on (near the left
 * edge: back), the stylus points with the laser or writes with the pen or highlighter, a finger drags to look
 * around, and a long press hides or shows the controls. A keyboard or presentation clicker works too (arrows,
 * Page Up/Down, B), and a mouse (click: next, right click: back).
 * Writing never gets in the way of going on: with a stylus, a finger tap still goes on while the pen is out, and the
 * toolbar's arrows put the pen or highlighter away as they move, so the next tap goes on again.
 * How it looks and moves (animation, paper, fit, colours) starts as the lesson's own presenting options, which an
 * exported page carries, and can be changed for this presentation in the options panel. Nothing here is saved.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { XDocument } from "../../format/types";
import type { Lesson, PresentSettings } from "../../lesson/model";
import { paperColor } from "../../render/palette";
import { buildScene, withLook } from "../../scene/scene";
import { Camera } from "../canvas/camera";
import { CanvasView } from "../canvas/CanvasView";
import { fingersNavigate, setFingerMode, stylusSeen, useFingersNavigate } from "../canvas/stylus";
import { Button, IconButton, cx } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Segmented } from "../ui/controls";
import { Kbd } from "../ui/Kbd";
import { TooltipGroup } from "../ui/Tooltip";
import { Latest, touchFirst, useFullscreen } from "../util";
import styles from "./Presenter.module.css";
import { OptionRow, PresentOptions, Swatches, type PresentChoices } from "./PresentOptions";
import { Show } from "./show";
import { HIGHLIGHTER_COLORS, LASER_COLORS, PEN_COLORS, presenterInput, type InkColors, type PresentMode } from "./tools";

/** The controls hide when a mouse rests this long (never after touch or a stylus). */
const HUD_IDLE_MS = 2600;
const HINT_MS = 6000;
const NOTICE_MS = 2600;
const TIP_MS = 4200;

const NEXT_KEYS = ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter", "n", "N"];
const BACK_KEYS = ["ArrowLeft", "ArrowUp", "PageUp", "Backspace"];

type Drawing = Exclude<PresentMode, "advance">;

const PALETTES: Record<Drawing, readonly string[]> = { laser: LASER_COLORS, pen: PEN_COLORS, highlighter: HIGHLIGHTER_COLORS };
const COLOR_SETTING = { laser: "laserColor", pen: "penColor", highlighter: "highlighterColor" } as const;
const COLOR_LABELS: Record<Drawing, string> = { laser: "Laser colour", pen: "Pen colour", highlighter: "Highlighter colour" };
const DRAWING: { mode: Drawing; label: string; key: string }[] = [
  { mode: "laser", label: "Laser pointer", key: "P" },
  { mode: "pen", label: "Pen (not saved)", key: "D" },
  { mode: "highlighter", label: "Highlighter (not saved)", key: "M" },
];

/** The lesson's own presenting options; steps keep the animation set for each. */
const choicesOf = (lesson: Lesson): PresentChoices => ({
  style: null,
  speed: lesson.settings.speed,
  paper: lesson.settings.paper,
  background: lesson.settings.background,
  present: lesson.settings.present,
});

const colorsOf = (p: PresentSettings): InkColors => ({ laser: p.laserColor, pen: p.penColor, highlighter: p.highlighterColor });

function useWakeLock(on: boolean): void {
  useEffect(() => {
    if (!on || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let alive = true;
    const acquire = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock.request("screen").then(
        (l) => {
          if (alive) lock = l;
          else void l.release();
        },
        () => {},
      );
    };
    acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", acquire);
      void lock?.release();
    };
  }, [on]);
}

export interface PresenterProps {
  lesson: Lesson;
  doc: XDocument;
  /** Steps already shown at the start. */
  startStep: number;
  /** Leaves the presentation (Escape, ✕); none in an exported page. */
  onExit?: () => void;
  /** Text kept in a corner, e.g. the teacher's name; empty = none. */
  watermark?: string;
}

/** What the canvas's pointer tool reads when a pointer does something (outside React). */
interface Current {
  mode: PresentMode;
  colors: InkColors;
  holdMs: number;
  onStep: (dir: 1 | -1) => void;
  onLongPress: () => void;
}

export function Presenter({ lesson, doc, startStep, onExit, watermark = "" }: PresenterProps) {
  const [camera] = useState(() => new Camera());
  const [prefs, setPrefs] = useState(() => choicesOf(lesson));
  const baseScene = useMemo(
    () =>
      buildScene(doc, lesson.overlay, {
        paper: paperColor(doc, lesson.settings.paper),
        background: lesson.settings.background,
        seamless: true,
      }),
    [doc, lesson],
  );
  const scene = useMemo(
    () => withLook(baseScene, { paper: paperColor(doc, prefs.paper), background: prefs.background, seamless: true }),
    [baseScene, doc, prefs.paper, prefs.background],
  );
  const [show] = useState(() => {
    const s = new Show(lesson, baseScene, camera, startStep);
    s.setFit(lesson.settings.present.fit, false);
    s.setFollow(lesson.settings.present.follow);
    return s;
  });
  const state = useSyncExternalStore(show.subscribe, show.getState);
  const [mode, setMode] = useState<PresentMode>("advance");
  const [black, setBlack] = useState(false);
  const [touch] = useState(touchFirst);
  const [hudVisible, setHudVisible] = useState(true);
  /** Every control hidden until H or a long press, whatever the pointer does: for recording. */
  const [clean, setClean] = useState(false);
  const [hint, setHint] = useState(true);
  /** A short message above the controls (how to bring them back, how to go on while writing). */
  const [notice, setNotice] = useState({ text: "", on: false });
  const tipped = useRef(false);
  const [panel, setPanel] = useState(false);
  const [inkCount, setInkCount] = useState(0);
  const [full, toggleFull] = useFullscreen();
  const hudTimer = useRef(0);
  const noticeTimer = useRef(0);
  const overHud = useRef(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  useWakeLock(true);

  const colors = useMemo(() => colorsOf(prefs.present), [prefs.present]);
  const total = lesson.steps.length;

  const [current] = useState(
    () =>
      new Latest<Current>({
        mode: "advance",
        colors: colorsOf(lesson.settings.present),
        holdMs: lesson.settings.present.laserSeconds * 1000,
        onStep: () => {},
        onLongPress: () => {},
      }),
  );
  const [input] = useState(() => {
    const tool = presenterInput({
      show,
      onStep: (dir) => current.get().onStep(dir),
      mode: () => current.get().mode,
      colors: () => current.get().colors,
      laserHoldMs: () => current.get().holdMs,
      onLongPress: () => current.get().onLongPress(),
      onInkChange: () => setInkCount(tool.inkCount),
    });
    return tool;
  });

  const step = useCallback(
    (dir: 1 | -1) => {
      setBlack(false);
      setHint(false);
      if (dir > 0) void show.next();
      else show.prev();
    },
    [show],
  );

  /** Show a short message for a while; null hides the one showing. Its text stays while it fades. */
  const say = useCallback((text: string | null, ms = NOTICE_MS) => {
    clearTimeout(noticeTimer.current);
    const off = () => setNotice((n) => (n.on ? { ...n, on: false } : n));
    if (!text) return off();
    setNotice({ text, on: true });
    noticeTimer.current = window.setTimeout(off, ms);
  }, []);

  /** Show the controls; after a mouse moved, hide them again once it rests. */
  const wakeHud = useCallback((mouse: boolean) => {
    setHudVisible(true);
    clearTimeout(hudTimer.current);
    if (!mouse) return;
    hudTimer.current = window.setTimeout(() => {
      if (!overHud.current) setHudVisible(false);
    }, HUD_IDLE_MS);
  }, []);

  const toggleClean = useCallback(
    (by: "touch" | "mouse" | "key") => {
      setHint(false);
      setPanel(false);
      say(null);
      if (clean) {
        // The controls come back for a moment at least, so it is clear they are back.
        wakeHud(by !== "touch");
      } else if (by === "touch") {
        // A tablet has no H key: say how to bring them back.
        say("Long-press to show the controls");
      }
      setClean(!clean);
    },
    [clean, wakeHud, say],
  );

  useLayoutEffect(() => {
    current.set({
      mode,
      colors,
      holdMs: prefs.present.laserSeconds * 1000,
      onStep: step,
      onLongPress: () => toggleClean("touch"),
    });
  });

  useEffect(() => {
    show.setPace(prefs.style, prefs.speed);
  }, [show, prefs.style, prefs.speed]);

  useEffect(() => {
    show.setFit(prefs.present.fit);
  }, [show, prefs.present.fit]);

  useEffect(() => {
    show.setFollow(prefs.present.follow);
  }, [show, prefs.present.follow]);

  useEffect(() => {
    if (!touch) {
      hudTimer.current = window.setTimeout(() => {
        if (!overHud.current) setHudVisible(false);
      }, HUD_IDLE_MS);
    }
    const hintTimer = window.setTimeout(() => setHint(false), HINT_MS);
    return () => {
      clearTimeout(hudTimer.current);
      clearTimeout(noticeTimer.current);
      clearTimeout(hintTimer);
    };
  }, [touch]);

  const change = useCallback((patch: Partial<PresentChoices>) => setPrefs((p) => ({ ...p, ...patch })), []);
  const setColor = useCallback(
    (kind: Drawing, color: string) => setPrefs((p) => ({ ...p, present: { ...p.present, [COLOR_SETTING[kind]]: color } })),
    [],
  );
  const pick = useCallback(
    (m: Drawing) => {
      setHint(false);
      if (mode === m) return setMode("advance");
      setMode(m);
      // The first time the pen or highlighter comes out on a tablet: how to go on while writing.
      if (touch && m !== "laser" && !tipped.current) {
        tipped.current = true;
        say(fingersNavigate() ? "The stylus writes. Tap with a finger to go on." : `Done? Tap › to go on: the ${m} goes away.`, TIP_MS);
      }
    },
    [mode, touch, say],
  );
  /** The toolbar's arrows: done writing, so the pen or highlighter goes away and a tap goes on again. */
  const go = useCallback(
    (dir: 1 | -1) => {
      if (mode === "pen" || mode === "highlighter") setMode("advance");
      step(dir);
    },
    [mode, step],
  );
  /** From the start again: nothing revealed, the first view (the presenter's drawing stays until cleared). */
  const restart = useCallback(() => {
    setBlack(false);
    setHint(false);
    if (mode === "pen" || mode === "highlighter") setMode("advance");
    show.restart();
  }, [mode, show]);
  const closePanel = useCallback(() => {
    setPanel(false);
    settingsButton.current?.focus({ preventScroll: true });
  }, []);

  const exit = useCallback(() => {
    if (!onExit) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    onExit();
  }, [onExit]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key;
      const handled = () => e.preventDefault();
      if (panel) {
        if (k === "Escape") {
          handled();
          closePanel();
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (k === "z" || k === "Z")) {
        if (input.undo()) handled();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Space and Enter press a control reached with Tab; after a click they still reveal, as a clicker expects.
      const t = e.target;
      if ((k === " " || k === "Enter") && t instanceof HTMLElement && t.closest("button") && t.matches(":focus-visible")) return;
      // One step per press: a held key does not run through the lesson.
      if (NEXT_KEYS.includes(k)) return handled(), e.repeat || step(1);
      if (BACK_KEYS.includes(k)) return handled(), e.repeat || step(-1);
      if (/^[1-9]$/.test(k)) {
        // A colour for what is drawing: the picked tool, or the stylus's laser.
        const kind: Drawing = mode === "advance" ? "laser" : mode;
        const color = PALETTES[kind][Number(k) - 1];
        if (color) {
          handled();
          setColor(kind, color);
        }
        return;
      }
      switch (k) {
        case "Home":
        case "r":
        case "R":
          return handled(), restart();
        case "0":
          return handled(), show.refit(true);
        case "End":
        case "a":
        case "A":
          return handled(), show.goTo(total);
        case "+":
        case "=":
          return handled(), camera.zoomBy(1.25);
        case "-":
        case "_":
          return handled(), camera.zoomBy(0.8);
        case "b":
        case "B":
        case ".":
          return handled(), setBlack((b) => !b);
        case "l":
        case "L":
        case "p":
        case "P":
          return handled(), pick("laser");
        case "d":
        case "D":
          return handled(), pick("pen");
        case "m":
        case "M":
          return handled(), pick("highlighter");
        case "c":
        case "C":
          return handled(), input.clear();
        case "h":
        case "H":
          return handled(), toggleClean("key");
        case "f":
        case "F":
          return handled(), toggleFull();
        case "w":
        case "W":
          return handled(), setPrefs((p) => ({ ...p, present: { ...p.present, fit: p.present.fit === "width" ? "page" : "width" } }));
        case "o":
        case "O":
          return handled(), void camera.fit(show.visibleBounds(), { animate: 500, maxZoom: 3 });
        case "s":
        case "S":
          return handled(), setClean(false), setPanel(true);
        case "Escape":
          if (black) return handled(), setBlack(false);
          if (clean) return handled(), toggleClean("key");
          if (mode !== "advance") return handled(), setMode("advance");
          if (!document.fullscreenElement && onExit) return handled(), exit();
          return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [show, step, restart, total, black, clean, mode, panel, input, pick, setColor, closePanel, toggleFull, toggleClean, camera, exit, onExit]);

  const width = useRef(0);
  const onResize = useCallback(
    (w: number) => {
      if (!camera.ready) return;
      // The first size frames the opening; a new width (a tablet turned) fits again.
      if (!width.current) show.frame();
      else if (Math.abs(w - width.current) > 1) show.refit();
      width.current = w;
    },
    [camera, show],
  );

  const controls = (hudVisible || panel) && !clean;
  const tray = (mode !== "advance" || inkCount > 0) && !panel;
  const drawing: Drawing | null = mode === "advance" ? null : mode;
  const cursor = mode === "laser" ? "none" : mode === "advance" ? "default" : "crosshair";

  return (
    <div
      data-theme="dark"
      className={cx(styles.presenter, !controls && mode === "advance" && styles.idle)}
      onPointerMove={(e) => {
        if (!clean && e.pointerType === "mouse") wakeHud(true);
      }}
      onPointerDown={(e) => {
        if (!clean) wakeHud(e.pointerType === "mouse");
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <CanvasView
        className={styles.canvas}
        scene={scene}
        looks={state.looks}
        camera={camera}
        tool={input}
        cursor={cursor}
        live={show.live}
        onResize={onResize}
        label={`Step ${state.revealed} of ${total}`}
      />

      {watermark && (
        <div className={styles.watermark} aria-hidden="true">
          {watermark}
        </div>
      )}

      {black && <button type="button" className={styles.black} aria-label="Show the lesson again" onClick={() => setBlack(false)} />}

      <div className={cx(styles.progress, !controls && styles.hidden)} aria-hidden="true">
        <div className={styles.progressFill} style={{ width: `${(100 * state.revealed) / Math.max(1, total)}%` }} />
      </div>

      {tray && (
        <div className={cx(styles.tray, !controls && styles.hidden)} inert={clean} role="toolbar" aria-label="Drawing">
          {drawing && (
            <Swatches label={COLOR_LABELS[drawing]} colors={PALETTES[drawing]} value={colors[drawing]} onChange={(c) => setColor(drawing, c)} />
          )}
          {drawing && inkCount > 0 && <span className={styles.sep} />}
          {inkCount > 0 && (
            <>
              <IconButton icon="undo" label="Undo drawing" shortcut="Mod+Z" size="s" tooltip="top" onClick={() => input.undo()} />
              <IconButton icon="eraser" label="Clear drawing" shortcut="C" size="s" tooltip="top" onClick={() => input.clear()} />
            </>
          )}
        </div>
      )}

      {panel && !clean && (
        <>
          <div className={styles.scrim} onPointerDown={closePanel} aria-hidden="true" />
          <OptionsPanel
            prefs={prefs}
            onChange={change}
            onReset={() => setPrefs(choicesOf(lesson))}
            onBlack={() => {
              setPanel(false);
              setBlack(true);
            }}
            onHide={() => toggleClean(touch ? "touch" : "mouse")}
            onClose={closePanel}
            touch={touch}
            studio={!!onExit}
          />
        </>
      )}

      <TooltipGroup>
        <div
          className={cx(styles.hud, !controls && styles.hidden)}
          inert={clean}
          role="toolbar"
          aria-label="Presentation controls"
          onPointerEnter={() => (overHud.current = true)}
          onPointerLeave={() => (overHud.current = false)}
        >
          <IconButton icon="restart" label="Start again" shortcut="Home" tooltip="top" onClick={restart} disabled={state.revealed === 0 && !state.animating} />
          <span className={styles.sep} />
          <IconButton icon="chevronLeft" label="Previous" shortcut="ArrowLeft" tooltip="top" onClick={() => go(-1)} disabled={state.revealed === 0 && !state.animating} />
          <span className={styles.counter} aria-live="polite">
            {state.revealed} / {total}
          </span>
          <IconButton
            icon="chevronRight"
            label={state.revealed >= total ? "End of lesson" : "Next"}
            shortcut="ArrowRight"
            tooltip="top"
            onClick={() => go(1)}
            disabled={show.done && !state.animating}
          />
          <span className={styles.sep} />
          {DRAWING.map((t) => (
            <IconButton
              key={t.mode}
              className={styles.tool}
              icon={t.mode}
              label={t.label}
              shortcut={t.key}
              tooltip="top"
              pressed={mode === t.mode}
              onClick={() => pick(t.mode)}
            >
              <span className={styles.toolColor} style={{ background: colors[t.mode] }} aria-hidden="true" />
            </IconButton>
          ))}
          <span className={styles.sep} />
          <IconButton icon="fullscreen" label={full ? "Exit full screen" : "Full screen"} shortcut="F" tooltip="top" onClick={toggleFull} />
          <IconButton
            ref={settingsButton}
            icon="settings"
            label="Presenting options"
            shortcut="S"
            tooltip="top"
            pressed={panel}
            aria-expanded={panel}
            onClick={() => (panel ? closePanel() : setPanel(true))}
          />
          {onExit && <IconButton icon="close" label="End presentation" shortcut="Escape" tooltip="top" onClick={exit} />}
        </div>
      </TooltipGroup>

      {state.moved && (
        <button
          type="button"
          className={cx(styles.fit, !controls && styles.hidden)}
          inert={clean}
          title={prefs.present.fit === "width" ? "Fit width again (0)" : "Fit the page again (0)"}
          onClick={() => show.refit(true)}
        >
          <Icon name={prefs.present.fit === "width" ? "fitWidth" : "fit"} size="s" />
          Fit
        </button>
      )}

      <div className={cx(styles.hint, (!hint || clean || panel) && styles.hidden)} aria-hidden="true">
        {touch ? (
          <>
            <span>Tap: next</span>
            <span>Tap the left edge: back</span>
            <span>{stylusSeen() ? "Stylus: laser" : "Drag: look around"}</span>
            <span>Long-press: hide controls</span>
          </>
        ) : (
          <>
            <span>
              <Kbd shortcut="ArrowRight" /> or <Kbd shortcut="Space" /> next
            </span>
            <span>
              <Kbd shortcut="ArrowLeft" /> back
            </span>
            <span>
              <Kbd shortcut="F" /> full screen
            </span>
            <span>
              <Kbd shortcut="H" /> hide controls
            </span>
          </>
        )}
      </div>

      <div className={cx(styles.notice, controls && (tray ? styles.overTray : styles.overHud), !notice.on && styles.hidden)} aria-hidden="true">
        {notice.text}
      </div>

      <p className={styles.srOnly} aria-live="polite">
        {clean ? (touch ? "Controls hidden. Long-press to show them." : "Controls hidden. Press H to show them.") : ""}
      </p>
    </div>
  );
}

/** The presenting options for this presentation, over the lesson. */
function OptionsPanel({
  prefs,
  onChange,
  onReset,
  onBlack,
  onHide,
  onClose,
  touch,
  studio,
}: {
  prefs: PresentChoices;
  onChange: (patch: Partial<PresentChoices>) => void;
  onReset: () => void;
  onBlack: () => void;
  onHide: () => void;
  onClose: () => void;
  touch: boolean;
  studio: boolean;
}) {
  const fingersNavigate = useFingersNavigate();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={ref} className={styles.panel} role="dialog" aria-label="Presenting options" tabIndex={-1}>
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>Presenting options</h2>
        <IconButton icon="close" label="Close" tooltip={false} onClick={onClose} />
      </div>
      <div className={styles.panelActions}>
        <Button size="s" icon="eyeOff" onClick={onHide}>
          Hide controls
        </Button>
        <Button size="s" icon="blackout" onClick={onBlack}>
          Black screen
        </Button>
      </div>
      <PresentOptions authored columns inkColors={false} value={prefs} onChange={onChange}>
        {touch && (
          <OptionRow label="Fingers">
            <Segmented<"navigate" | "tool">
              label="Fingers"
              value={fingersNavigate ? "navigate" : "tool"}
              onChange={setFingerMode}
              options={[
                { value: "navigate", label: "Tap and move" },
                { value: "tool", label: "Draw too" },
              ]}
            />
          </OptionRow>
        )}
      </PresentOptions>
      <div className={styles.panelFoot}>
        <Button size="s" variant="ghost" icon="restart" onClick={onReset}>
          Back to the lesson’s own
        </Button>
      </div>
      <p className={styles.panelNote}>
        {studio
          ? "For this presentation only. The lesson’s own options are set in Export, and travel inside the teaching page."
          : "For this presentation only."}
      </p>
    </div>
  );
}
