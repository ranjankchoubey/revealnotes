import { useEffect, useMemo, useState } from "react";
import { Camera } from "../canvas/camera";
import { cx } from "../ui/Button";
import { TooltipGroup } from "../ui/Tooltip";
import { useUi } from "../ui/UiProvider";
import { useMedia } from "../util";
import { AutoStepsPanel } from "./AutoStepsPanel";
import { CanvasArea } from "./CanvasArea";
import { makeCommands } from "./commands";
import { Inspector } from "./Inspector";
import { OVERLAY_QUERY, savePanels, savedPanels, type Panel } from "./panels";
import type { StudioSession, Tool } from "./session";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { StepsPanel } from "./StepsPanel";
import styles from "./Studio.module.css";
import { TopBar } from "./TopBar";
import { SessionContext } from "./useStudio";

const TOOL_KEYS: Record<string, Tool> = { v: "select", p: "pen", m: "highlighter", e: "eraser", h: "hand" };

/** Elements that act on Enter themselves. */
const PRESSABLE = "button, a[href], summary, [role=button], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=switch], [role=tab], [role=option]";

const typing = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
};

export function Studio({ session }: { session: StudioSession }) {
  const ui = useUi();
  const [camera] = useState(() => new Camera());
  const [autoOpen, setAutoOpen] = useState(false);
  /** A narrow screen: the side panels slide over the canvas, and [drawer] is the one out. */
  const overlay = useMedia(OVERLAY_QUERY);
  const [drawer, setDrawer] = useState<Panel | null>(null);
  /** A wide screen: the side panels beside the canvas (suggesting steps brings the settings side out for a while). */
  const [docked, setDocked] = useState(savedPanels);
  const [helpOpen, setHelpOpen] = useState(false);
  const commands = useMemo(() => makeCommands(session, camera, (message) => ui.toast({ message })), [session, camera, ui]);
  const isOpen = (p: Panel): boolean => (overlay ? drawer === p : docked[p] || (p === "settings" && autoOpen));
  const dock = (p: Panel, on: boolean) => {
    if (p === "settings" && !on) setAutoOpen(false);
    const next = { ...docked, [p]: on };
    setDocked(next);
    savePanels(next);
  };
  const togglePanel = (p: Panel) => {
    if (overlay) setDrawer((cur) => (cur === p ? null : p));
    else dock(p, !isOpen(p));
  };
  const closePanel = (p: Panel) => {
    if (overlay) setDrawer(null);
    else dock(p, false);
  };
  const openAuto = () => {
    setAutoOpen(true);
    if (overlay) setDrawer("settings");
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || typing(e.target) || document.querySelector("dialog[open]")) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const s = session.getState();
      const handled = (): void => e.preventDefault();

      if (mod) {
        if (key === "z") return handled(), e.shiftKey ? commands.redo() : commands.undo();
        if (key === "y") return handled(), commands.redo();
        if (key === "a") return handled(), commands.selectAll();
        if (key === "=" || key === "+") return handled(), commands.zoomIn();
        if (key === "-") return handled(), commands.zoomOut();
        if (key === "0") return handled(), commands.fitAll();
        if (key === "enter") return handled(), commands.present();
        if (key === "s") return handled(), void session.flush();
        return;
      }
      if (e.altKey) {
        if ((key === "arrowup" || key === "arrowdown") && s.focus?.kind === "step") {
          handled();
          const i = s.index.stepIndex.get(s.focus.id) ?? 0;
          session.moveStep(s.focus.id, i + (key === "arrowup" ? -1 : 1));
        }
        return;
      }
      if (TOOL_KEYS[key] && !e.shiftKey) return handled(), session.setTool(TOOL_KEYS[key]);
      if (/^[1-9]$/.test(e.key)) {
        handled();
        const step = s.lesson.steps[Number(e.key) - 1];
        if (!step) return;
        if (s.selection.size) session.placeSelection(step.id);
        else session.setFocus({ kind: "step", id: step.id });
        return;
      }
      switch (e.key) {
        case "0":
          if (s.selection.size) session.placeSelection("always");
          else session.setFocus({ kind: "always" });
          return handled();
        case "n":
        case "N":
          if (s.selection.size) session.newStepFromSelection();
          else session.addStep();
          return handled();
        case "Enter":
          // On a button, Enter presses the button.
          if (!s.selection.size || (e.target as HTMLElement | null)?.closest?.(PRESSABLE)) return;
          session.newStepFromSelection();
          return handled();
        case "Delete":
        case "Backspace":
          if (s.selection.size) session.eraseSelection();
          return handled();
        case "Escape":
          if (autoOpen) setAutoOpen(false);
          else if (overlay && drawer) setDrawer(null);
          else if (s.selection.size) session.clearSelection();
          else if (s.focus) session.setFocus(null);
          else if (s.tool !== "select") session.setTool("select");
          return handled();
        case "ArrowRight":
        case "]":
          return handled(), commands.stepFocus(1);
        case "ArrowLeft":
        case "[":
          return handled(), commands.stepFocus(-1);
        case "f":
        case "F":
          return handled(), e.shiftKey ? commands.fitAll() : commands.fitFocus();
        case "w":
        case "W":
          return handled(), commands.fitWidth();
        case "?":
          return handled(), setHelpOpen(true);
        case "F5":
          return handled(), commands.present();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [session, commands, autoOpen, drawer, overlay]);

  // Leaving or reloading with an unsaved change: flush, and let the browser warn while a save is still pending.
  useEffect(() => {
    const onHide = () => void session.flush();
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (session.dirty) {
        void session.flush();
        e.preventDefault();
      }
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [session]);

  return (
    <SessionContext.Provider value={session}>
      <TooltipGroup>
        <div className={styles.studio}>
          <TopBar
            commands={commands}
            onHelp={() => setHelpOpen(true)}
            panels={{ steps: isOpen("steps"), settings: isOpen("settings") }}
            onPanel={togglePanel}
          />
          <div
            className={cx(
              styles.body,
              overlay && drawer === "steps" && styles.stepsOut,
              overlay && drawer === "settings" && styles.settingsOut,
              !overlay && !isOpen("steps") && styles.stepsAway,
              !overlay && !isOpen("settings") && styles.settingsAway,
            )}
          >
            <StepsPanel onAuto={openAuto} onClose={() => closePanel("steps")} />
            <CanvasArea camera={camera} commands={commands} onAuto={openAuto} />
            {autoOpen ? (
              <AutoStepsPanel
                onClose={() => {
                  setAutoOpen(false);
                  setDrawer(null);
                }}
              />
            ) : (
              <Inspector camera={camera} onClose={() => closePanel("settings")} />
            )}
          </div>
        </div>
        <ShortcutsDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
      </TooltipGroup>
    </SessionContext.Provider>
  );
}
