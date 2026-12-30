import { useState } from "react";
import { cssColor, type Rgba } from "../../core/color";
import { redoLabel, undoLabel } from "../../lesson/history";
import { setFingerMode, useFingersNavigate } from "../canvas/stylus";
import { navigate } from "../router";
import { Button, IconButton, cx } from "../ui/Button";
import { Segmented } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { Menu } from "../ui/Menu";
import { Popover } from "../ui/Popover";
import type { StudioCommands } from "./commands";
import { ExportDialog } from "./ExportDialog";
import type { Tool } from "./session";
import styles from "./Studio.module.css";
import { useSession, useStudio } from "./useStudio";
import { canFullscreen, touchFirst, useFullscreen } from "../util";
import type { Panel, Panels } from "./panels";

const TOOLS: { value: Tool; label: string; icon: "lasso" | "pen" | "highlighter" | "eraser" | "hand"; key: string }[] = [
  { value: "select", label: "Select", icon: "lasso", key: "V" },
  { value: "pen", label: "Pen", icon: "pen", key: "P" },
  { value: "highlighter", label: "Highlighter", icon: "highlighter", key: "M" },
  { value: "eraser", label: "Eraser", icon: "eraser", key: "E" },
  { value: "hand", label: "Hand", icon: "hand", key: "H" },
];

export const PEN_COLORS: Rgba[] = [
  [229, 57, 53, 255],
  [30, 136, 229, 255],
  [67, 160, 71, 255],
  [251, 140, 0, 255],
  [142, 36, 170, 255],
  [33, 33, 33, 255],
  [255, 255, 255, 255],
];

export const MARKER_COLORS: Rgba[] = [
  [255, 214, 0, 255],
  [118, 255, 3, 255],
  [0, 229, 255, 255],
  [255, 64, 129, 255],
  [255, 145, 0, 255],
];

const PEN_NAMES = ["Red", "Blue", "Green", "Orange", "Purple", "Black", "White"];
const MARKER_NAMES = ["Yellow", "Lime", "Cyan", "Pink", "Orange"];

/** Three widths to pick from, CSS px: the defaults are the middle ones. */
const SIZES = { pen: [2, 4, 8], highlighter: [12, 22, 36] } as const;
const SIZE_NAMES = ["Fine", "Medium", "Bold"];
/** How big each width's dot shows, CSS px. */
const SIZE_DOTS = [6, 11, 17];

const sameColor = (a: Rgba, b: Rgba) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

export function TopBar({
  commands,
  onHelp,
  panels,
  onPanel,
}: {
  commands: StudioCommands;
  onHelp: () => void;
  /** Which side panels are out. */
  panels: Panels;
  onPanel: (p: Panel) => void;
}) {
  const session = useSession();
  const lesson = useStudio((s) => s.lesson);
  const history = useStudio((s) => s.history);
  const tool = useStudio((s) => s.tool);
  const colorBySteps = useStudio((s) => s.colorBySteps);
  const showHidden = useStudio((s) => s.showHidden);
  const stepNumbers = useStudio((s) => s.stepNumbers);
  const undoText = undoLabel(history);
  const redoText = redoLabel(history);
  const [exporting, setExporting] = useState(false);
  const fingersNavigate = useFingersNavigate();
  const [touch] = useState(touchFirst);
  const [full, toggleFull] = useFullscreen();

  return (
    <header className={styles.topbar}>
      <div className={styles.topLeft}>
        <IconButton icon="back" label="Library" onClick={() => navigate({ page: "library" })} />
        <IconButton icon="steps" label={panels.steps ? "Hide steps" : "Show steps"} pressed={panels.steps} onClick={() => onPanel("steps")} />
        <TitleField title={lesson.title} onRename={(t) => session.rename(t)} />
        <SaveStatus />
      </div>

      <div className={styles.topCenter}>
        <Segmented
          label="Tool"
          value={tool}
          onChange={(t) => session.setTool(t)}
          options={TOOLS.map((t) => ({ value: t.value, label: `${t.label} (${t.key})`, icon: t.icon, iconOnly: true }))}
        />
        {(tool === "pen" || tool === "highlighter") && <InkOptions tool={tool} />}
      </div>

      <div className={styles.topRight}>
        <IconButton
          icon="settings"
          label={panels.settings ? "Hide settings" : "Lesson and step settings"}
          pressed={panels.settings}
          onClick={() => onPanel("settings")}
        />
        <IconButton icon="undo" label={undoText ? `Undo: ${undoText}` : "Undo"} shortcut="Mod+Z" disabled={!undoText} onClick={commands.undo} />
        <IconButton icon="redo" label={redoText ? `Redo: ${redoText}` : "Redo"} shortcut="Mod+Shift+Z" disabled={!redoText} onClick={commands.redo} />
        <Menu
          label="View"
          entries={[
            { kind: "heading", label: "Show" },
            { label: "Colour by step", checked: colorBySteps, onSelect: () => session.setViewOption("colorBySteps", !colorBySteps) },
            { label: "Step numbers", checked: stepNumbers, onSelect: () => session.setViewOption("stepNumbers", !stepNumbers) },
            { label: "Hidden ink, faintly", checked: showHidden, onSelect: () => session.setViewOption("showHidden", !showHidden) },
            ...(touch
              ? [
                  {
                    label: "Fingers only move the page (the stylus selects)",
                    checked: fingersNavigate,
                    onSelect: () => setFingerMode(fingersNavigate ? "tool" : "navigate"),
                  },
                ]
              : []),
            { kind: "separator" },
            { label: "Fit width", icon: "fitWidth", shortcut: "W", onSelect: commands.fitWidth },
            { label: "Fit lesson", icon: "fit", shortcut: "Shift+F", onSelect: commands.fitAll },
            { label: "Fit selection or step", icon: "target", shortcut: "F", onSelect: commands.fitFocus },
            { label: "Zoom in", icon: "zoomIn", shortcut: "Mod+=", onSelect: commands.zoomIn },
            { label: "Zoom out", icon: "zoomOut", shortcut: "Mod+-", onSelect: commands.zoomOut },
            { kind: "separator" },
            ...(canFullscreen() ? [{ label: "Full screen", icon: "fullscreen" as const, checked: full, onSelect: toggleFull }] : []),
            { label: "Keyboard shortcuts", icon: "keyboard", shortcut: "?", onSelect: onHelp },
          ]}
        >
          {(props) => <IconButton icon="eye" label="View" {...props} />}
        </Menu>
        <Button
          className={styles.squeeze}
          icon="download"
          onClick={() => setExporting(true)}
          title="Teaching page (.html) and notes for students (.pdf)"
        >
          <span className={styles.squeezeLabel}>Export</span>
        </Button>
        <ExportDialog open={exporting} onClose={() => setExporting(false)} />
        <Button
          className={styles.present}
          variant="primary"
          icon="play"
          onClick={commands.present}
          disabled={!lesson.steps.length}
          title={lesson.steps.length ? "Present (⌘/Ctrl+Enter)" : "Make a step first"}
        >
          <span className={styles.presentLabel}>Present</span>
        </Button>
      </div>
    </header>
  );
}

function TitleField({ title, onRename }: { title: string; onRename: (t: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      className={styles.titleInput}
      aria-label="Lesson title"
      value={draft ?? title}
      maxLength={200}
      size={Math.max(8, Math.min(40, (draft ?? title).length + 1))}
      onFocus={() => setDraft(title)}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={() => {
        if (draft !== null && draft.trim() && draft !== title) onRename(draft.trim());
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setDraft(title);
          requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
        }
      }}
    />
  );
}

function SaveStatus() {
  const session = useSession();
  const state = useStudio((s) => s.saveState);
  const error = useStudio((s) => s.saveError);
  if (state === "error") {
    return (
      <button type="button" className={cx(styles.save, styles.saveError)} onClick={() => void session.retrySave()} title={error ?? undefined}>
        <Icon name="alert" size="s" /> Not saved · Retry
      </button>
    );
  }
  return (
    <span className={styles.save} role="status" aria-live="polite">
      {state === "saved" ? (
        <>
          <Icon name="check" size="s" /> <span className={styles.saveText}>Saved</span>
        </>
      ) : (
        "Saving…"
      )}
    </span>
  );
}

/** The pen's or highlighter's colour and width: one row of colours, three widths. */
function InkOptions({ tool }: { tool: "pen" | "highlighter" }) {
  const session = useSession();
  const style = useStudio((s) => s.ink[tool]);
  const colors = tool === "pen" ? PEN_COLORS : MARKER_COLORS;
  const names = tool === "pen" ? PEN_NAMES : MARKER_NAMES;
  return (
    <Popover
      label={`${tool === "pen" ? "Pen" : "Highlighter"} colour and size`}
      content={() => (
        <div className={styles.inkPanel}>
          <div className={styles.swatches} role="radiogroup" aria-label="Colour">
            {colors.map((c, i) => (
              <button
                key={c.join()}
                type="button"
                role="radio"
                aria-checked={sameColor(c, style.color)}
                aria-label={names[i]}
                title={names[i]}
                className={styles.swatch}
                style={{ background: cssColor(c, 1) }}
                onClick={() => session.setInk(tool, { color: c })}
              />
            ))}
          </div>
          <div className={styles.sizes} role="radiogroup" aria-label="Size">
            {SIZES[tool].map((w, i) => (
              <button
                key={w}
                type="button"
                role="radio"
                aria-checked={style.width === w}
                aria-label={SIZE_NAMES[i]}
                title={`${SIZE_NAMES[i]} (${w} px)`}
                className={styles.size}
                onClick={() => session.setInk(tool, { width: w })}
              >
                <span className={styles.sizeDot} style={{ width: SIZE_DOTS[i], height: SIZE_DOTS[i], background: cssColor(style.color, 1) }} />
              </button>
            ))}
          </div>
        </div>
      )}
    >
      {(props) => (
        <button type="button" className={styles.inkButton} aria-label="Colour and size" {...props}>
          <span className={styles.inkDot} style={{ background: cssColor(style.color, 1) }} />
          <Icon name="chevronDown" size="s" />
        </button>
      )}
    </Popover>
  );
}
