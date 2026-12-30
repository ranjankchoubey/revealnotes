import { Dialog } from "../ui/Dialog";
import { Kbd } from "../ui/Kbd";
import styles from "./Studio.module.css";

const GROUPS: { title: string; keys: [string, string][] }[] = [
  {
    title: "Steps",
    keys: [
      ["Enter", "Make the selection the next step"],
      ["N", "New step from the selection (or an empty one)"],
      ["1 … 9", "Move the selection to that step, or show the step"],
      ["0", "Show the selection from the start"],
      ["Delete", "Hide the selection (removes your own pen strokes)"],
      ["ArrowLeft / ArrowRight", "Previous / next step"],
      ["Alt+ArrowUp / Alt+ArrowDown", "Move the shown step earlier / later"],
      ["Escape", "Deselect, then show the whole lesson"],
    ],
  },
  {
    title: "Tools",
    keys: [
      ["V", "Select: click, Shift-click to add, drag a loop around ink"],
      ["P", "Pen"],
      ["M", "Highlighter"],
      ["E", "Eraser"],
      ["H", "Hand (or hold Space and drag)"],
    ],
  },
  {
    title: "View and lesson",
    keys: [
      ["W", "Fit the page’s width"],
      ["F", "Fit the selection or shown step"],
      ["Shift+F", "Fit the whole lesson"],
      ["Mod+= / Mod+-", "Zoom in / out (or pinch, or Ctrl+scroll)"],
      ["Mod+Z / Mod+Shift+Z", "Undo / redo"],
      ["Mod+A", "Select all ink of the shown step"],
      ["Mod+Enter", "Present"],
    ],
  },
  {
    title: "Presenting (also in the teaching page)",
    keys: [
      ["ArrowRight / Space", "Next step (a tap, or a click)"],
      ["ArrowLeft", "Back (a tap near the left edge, or a right click)"],
      ["P", "Laser pointer (a stylus is one anyway)"],
      ["D / M", "Pen / highlighter, not saved"],
      ["1 … 5", "Colour of the laser, pen or highlighter"],
      ["Mod+Z / C", "Undo / clear what you drew"],
      ["W", "Fit width or the whole step"],
      ["0", "Fit again, after zooming or moving around"],
      ["= / -", "Zoom in / out (or pinch)"],
      ["S", "Presenting options"],
      ["H", "Hide the controls, for recording (or long-press)"],
      ["B", "Black screen"],
      ["F", "Full screen"],
      ["Home / End", "Start again / show everything"],
    ],
  },
];

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Keyboard shortcuts" wide>
      <div className={styles.shortcuts}>
        {GROUPS.map((g) => (
          <section key={g.title}>
            <h3 className={styles.shortcutsTitle}>{g.title}</h3>
            <dl className={styles.shortcutList}>
              {g.keys.map(([k, what]) => (
                <div key={k} className={styles.shortcutRow}>
                  <dt>
                    {k.split(" / ").map((part, i) => (
                      <span key={part}>
                        {i > 0 && " / "}
                        {part.includes("…") ? <kbd className={styles.plainKbd}>{part}</kbd> : <Kbd shortcut={part} />}
                      </span>
                    ))}
                  </dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
