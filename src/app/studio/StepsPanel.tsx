import { useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { cssColor } from "../../core/color";
import { stepLabel, type Step, type StepId } from "../../lesson/model";
import { place } from "../../lesson/ops";
import { stepColor } from "../../render/palette";
import { navigate } from "../router";
import { Button, IconButton, cx } from "../ui/Button";
import { Icon, type IconName } from "../ui/Icon";
import { ContextMenu, Menu, type MenuEntry } from "../ui/Menu";
import { useUi } from "../ui/UiProvider";
import { plural, touchFirst } from "../util";
import type { Focus } from "./session";
import styles from "./Studio.module.css";
import { useSession, useStudio } from "./useStudio";

type MenuState = { at: { x: number; y: number }; target: StepId | "always" | "hidden" | "new" } | null;

/** A finger or stylus held this long on a step lifts it to drag; let go without moving and its menu opens. */
const LIFT_MS = 320;
/** Moving further than this, CSS px, is dragging (before a lift: scrolling the list). */
const SLOP_PX = 8;
/** Dragging this close to the top or bottom of the list scrolls it. */
const EDGE_PX = 44;

export function StepsPanel({ onAuto, onClose }: { onAuto: () => void; onClose: () => void }) {
  const [touch] = useState(touchFirst);
  const session = useSession();
  const ui = useUi();
  const lesson = useStudio((s) => s.lesson);
  const index = useStudio((s) => s.index);
  const focus = useStudio((s) => s.focus);
  const colorBySteps = useStudio((s) => s.colorBySteps);
  const selected = useStudio((s) => s.selection.size);
  const [menu, setMenu] = useState<MenuState>(null);
  const [editing, setEditing] = useState<StepId | null>(null);
  const [drag, setDrag] = useState<{ id: StepId; over: number } | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** A step is lifted: the long press's own context menu and the click that ends it are not for the row. */
  const lifted = useRef(false);

  const isFocused = (f: Focus) =>
    !!focus && !!f && focus.kind === f.kind && (focus.kind !== "step" || (f.kind === "step" && f.id === focus.id));
  const toggle = (f: NonNullable<Focus>) => session.setFocus(isFocused(f) ? null : f);
  const openMenu = (e: { clientX: number; clientY: number; preventDefault(): void }, target: NonNullable<MenuState>["target"]) => {
    e.preventDefault();
    setMenu({ at: { x: e.clientX, y: e.clientY }, target });
  };

  /**
   * Drag step [id] with pointer [pid], from where it went down ([x0], [y0]): the list makes room as it moves, scrolls
   * near its ends, and the step lands where it is let go (Escape puts it back). [menuIfStill]: a step lifted by a long
   * press and let go without moving opens its menu instead.
   */
  const dragStep = (pid: number, id: StepId, x0: number, y0: number, menuIfStill: boolean) => {
    const list = listRef.current;
    if (!list) return;
    const from = index.stepIndex.get(id) ?? 0;
    let over = from;
    let y = y0;
    let moved = false;
    let raf = 0;
    lifted.current = true;
    setDrag({ id, over });
    // The other steps keep their order, so the place is how many of them are above the pointer.
    const placeAt = (cy: number) => {
      let to = 0;
      for (const row of list.querySelectorAll<HTMLElement>("[data-step]")) {
        if (row.dataset.step === id) continue;
        const r = row.getBoundingClientRect();
        if (cy > r.top + r.height / 2) to++;
      }
      return to;
    };
    const update = () => {
      const to = placeAt(y);
      if (to !== over) setDrag({ id, over: (over = to) });
    };
    const edgeScroll = () => {
      raf = 0;
      const box = scrollRef.current;
      if (!box) return;
      const r = box.getBoundingClientRect();
      const d = y < r.top + EDGE_PX ? y - (r.top + EDGE_PX) : y > r.bottom - EDGE_PX ? y - (r.bottom - EDGE_PX) : 0;
      if (!d) return;
      box.scrollTop += Math.max(-1, Math.min(1, d / EDGE_PX)) * 14;
      update();
      raf = requestAnimationFrame(edgeScroll);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > SLOP_PX) moved = true;
      y = ev.clientY;
      update();
      if (!raf) raf = requestAnimationFrame(edgeScroll);
    };
    // Once lifted, a finger moving is dragging, not scrolling the list.
    const holdTouch = (ev: TouchEvent) => {
      if (ev.cancelable) ev.preventDefault();
    };
    const end = (ev: PointerEvent | null) => {
      if (ev && ev.pointerId !== pid) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("touchmove", holdTouch);
      window.removeEventListener("keydown", key, true);
      cancelAnimationFrame(raf);
      setDrag(null);
      // The click (or context menu) the release brings is part of the drag.
      setTimeout(() => (lifted.current = false), 150);
      if (ev?.type !== "pointerup") return;
      if (moved && over !== from) session.moveStep(id, over);
      else if (!moved && menuIfStill) setMenu({ at: { x: ev.clientX, y: ev.clientY }, target: id });
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      end(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("touchmove", holdTouch, { passive: false });
    window.addEventListener("keydown", key, true);
  };

  /** The grip: drags at once, with any pointer. */
  const gripDown = (e: ReactPointerEvent, id: StepId) => {
    if (e.button !== 0 || drag) return;
    e.preventDefault();
    e.stopPropagation();
    dragStep(e.pointerId, id, e.clientX, e.clientY, false);
  };

  /** Anywhere else on a step, a finger or stylus held still lifts it (moving first scrolls the list). */
  const rowDown = (e: ReactPointerEvent, id: StepId) => {
    if (e.pointerType === "mouse" || e.button !== 0 || drag || (e.target as HTMLElement).closest("input")) return;
    const { pointerId: pid, clientX: x0, clientY: y0 } = e;
    const stop = () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId === pid && Math.hypot(ev.clientX - x0, ev.clientY - y0) > SLOP_PX) stop();
    };
    const timer = window.setTimeout(() => {
      stop();
      dragStep(pid, id, x0, y0, true);
    }, LIFT_MS);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };

  const steps = lesson.steps;
  const order = drag ? moveIndex(steps, index.stepIndex.get(drag.id) ?? 0, drag.over) : steps;

  const clearAll = async () => {
    const ok = await ui.confirm({
      title: `Clear all ${plural(steps.length, "step")}?`,
      message: "Every stroke goes back to “Not in a step”, ready for you to build the sequence by hand. You can undo this.",
      confirmLabel: "Clear steps",
    });
    if (ok) session.clearSteps();
  };

  return (
    <aside className={styles.left} aria-label="Steps">
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>Steps</h2>
        <div className={styles.panelActions}>
          <IconButton icon="sparkle" label="Suggest steps" size="s" onClick={onAuto} />
          <IconButton
            icon="plus"
            label={selected ? "Make the selection a step" : "Add an empty step"}
            shortcut={selected ? "Enter" : "N"}
            size="s"
            onClick={() => (selected ? session.newStepFromSelection() : session.addStep())}
          />
          <Menu
            label="Steps"
            entries={[
              { label: "Suggest steps…", icon: "sparkle", onSelect: onAuto },
              { label: "Add an empty step", icon: "plus", shortcut: "N", onSelect: () => session.addStep() },
              { kind: "separator" },
              { label: "Clear all steps…", icon: "trash", disabled: !steps.length, onSelect: () => void clearAll() },
            ]}
          >
            {(props) => <IconButton icon="more" label="More step actions" size="s" {...props} />}
          </Menu>
          <IconButton icon="close" label="Hide steps" size="s" tooltip={false} onClick={onClose} />
        </div>
      </div>

      <div ref={scrollRef} className={styles.panelScroll}>
        {index.unplaced.length > 0 && (
          <GroupRow
            icon="flag"
            label="Not in a step"
            hint={`${
              lesson.settings.unplaced === "show" ? "These strokes show from the start when presenting." : "These strokes won’t appear when presenting."
            } ${touch ? "Select some and tap Make step." : "Select some and press Enter to make the next step."}`}
            count={index.unplaced.length}
            tone="warning"
            focused={isFocused({ kind: "new" })}
            onClick={() => toggle({ kind: "new" })}
            onMenu={(e) => openMenu(e, "new")}
          />
        )}
        <GroupRow
          icon="eye"
          label="From the start"
          hint="Visible before the first step"
          count={index.always.length}
          focused={isFocused({ kind: "always" })}
          onClick={() => toggle({ kind: "always" })}
          onMenu={(e) => openMenu(e, "always")}
          onDropSelection={selected ? () => session.placeSelection("always") : undefined}
        />

        {steps.length === 0 ? (
          <div className={styles.noSteps}>
            <p>
              <strong>No steps yet.</strong>
            </p>
            <p className={styles.tip}>
              {touch ? (
                <>
                  Tap strokes on the page, or draw a loop around them, then tap <strong>Make step</strong>. Repeat until
                  nothing is left.
                </>
              ) : (
                <>
                  Click strokes on the page, or drag around them, then press <kbd>Enter</kbd> to make them the next step.
                  Repeat until nothing is left.
                </>
              )}
            </p>
            <Button size="s" icon="sparkle" onClick={onAuto}>
              Suggest steps instead
            </Button>
          </div>
        ) : (
          <ol
            ref={listRef}
            className={cx(styles.steps, drag && styles.sorting)}
            onClickCapture={(e) => {
              if (!lifted.current) return;
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            {order.map((step) => {
              const i = index.stepIndex.get(step.id) ?? 0;
              const f: Focus = { kind: "step", id: step.id };
              return (
                <li
                  key={step.id}
                  data-step={step.id}
                  className={cx(styles.stepRow, isFocused(f) && styles.focused, drag?.id === step.id && styles.dragging)}
                  onPointerDown={(e) => rowDown(e, step.id)}
                  onContextMenu={(e) => (lifted.current ? e.preventDefault() : openMenu(e, step.id))}
                >
                  <span className={styles.grip} onPointerDown={(e) => gripDown(e, step.id)} aria-hidden="true" title="Drag to reorder">
                    <Icon name="grip" size="s" />
                  </span>
                  <span
                    className={styles.stepNum}
                    style={colorBySteps || isFocused(f) ? { background: cssColor(stepColor(i), 1), color: "#fff" } : undefined}
                  >
                    {i + 1}
                  </span>
                  {editing === step.id ? (
                    <StepTitleEditor
                      step={step}
                      index={i}
                      onDone={(title) => {
                        if (title !== null) session.updateStep(step.id, { title });
                        setEditing(null);
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className={styles.stepMain}
                      aria-current={isFocused(f) ? "step" : undefined}
                      onClick={() => toggle(f)}
                      onDoubleClick={() => setEditing(step.id)}
                      onKeyDown={(e) => {
                        if (e.key === "F2" || (e.key === "Enter" && isFocused(f))) {
                          e.preventDefault();
                          setEditing(step.id);
                        }
                      }}
                    >
                      <span className={cx(styles.stepTitle, !step.title.trim() && styles.untitled)}>{stepLabel(step, i)}</span>
                      <span className={styles.stepMeta}>
                        {step.view && <Icon name="target" size="inline" />}
                        {index.byStep[i]?.length ?? 0}
                      </span>
                    </button>
                  )}
                  {selected > 0 ? (
                    <IconButton icon="plus" label={`Move selection to ${stepLabel(step, i)}`} size="s" tooltip="right" className={styles.rowAction} onClick={() => session.placeSelection(step.id)} />
                  ) : (
                    <IconButton
                      icon="more"
                      label="Step actions"
                      size="s"
                      tooltip={false}
                      className={styles.rowAction}
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        setMenu({ at: { x: r.left, y: r.bottom }, target: step.id });
                      }}
                    />
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <div className={styles.panelFoot}>
        <GroupRow
          icon="eyeOff"
          label="Hidden"
          hint="Never shown when presenting"
          count={index.hidden.length}
          focused={isFocused({ kind: "hidden" })}
          onClick={() => toggle({ kind: "hidden" })}
          onMenu={(e) => openMenu(e, "hidden")}
          onDropSelection={selected ? () => session.placeSelection("hidden") : undefined}
        />
      </div>

      <ContextMenu
        label="Step actions"
        at={menu?.at ?? null}
        onClose={() => setMenu(null)}
        entries={menu ? menuEntries(menu.target) : []}
      />
    </aside>
  );

  function menuEntries(target: NonNullable<MenuState>["target"]): MenuEntry[] {
    if (target === "always" || target === "hidden" || target === "new") {
      const f = { kind: target } as const;
      const entries: MenuEntry[] = [{ label: "Select all", icon: "lasso", onSelect: () => session.select(session.keysOf(f)) }];
      if (target === "new" && index.unplaced.length) {
        entries.push({ label: "Make them the last step", icon: "plus", onSelect: () => session.placeRestAsStep() });
        entries.push({ label: "Show them from the start", icon: "eye", onSelect: () => session.apply(place(lesson, session.keysOf(f), "always")) });
        entries.push({ label: "Hide them", icon: "eyeOff", onSelect: () => session.apply(place(lesson, session.keysOf(f), "hidden")) });
      }
      if (target === "hidden" && index.hidden.length) {
        entries.push({ label: "Show all from the start", icon: "eye", onSelect: () => session.apply(place(lesson, session.keysOf(f), "always")) });
      }
      return entries;
    }
    const i = index.stepIndex.get(target) ?? 0;
    const step = steps[i];
    const lines = session.splitGroups(target, "lines").length;
    const halves = session.splitGroups(target, "two").length;
    return [
      { label: "Rename", icon: "edit", shortcut: "F2", onSelect: () => setEditing(target) },
      { label: "Select its ink", icon: "lasso", onSelect: () => session.select(session.keysOf({ kind: "step", id: target })) },
      {
        label: "Present from here",
        icon: "play",
        onSelect: () => void session.flush().finally(() => navigate({ page: "present", id: lesson.id, step: i })),
      },
      { kind: "separator" },
      { label: "Move up", icon: "chevronUp", shortcut: "Alt+ArrowUp", disabled: i === 0, onSelect: () => session.moveStep(target, i - 1) },
      { label: "Move down", icon: "chevronDown", shortcut: "Alt+ArrowDown", disabled: i === steps.length - 1, onSelect: () => session.moveStep(target, i + 1) },
      { label: "Merge with next step", icon: "merge", disabled: i === steps.length - 1, onSelect: () => session.mergeWithNext(target) },
      { label: "Split in two", icon: "split", disabled: halves < 2, onSelect: () => session.splitStep(target, "two") },
      {
        label: lines >= 2 ? `Split into ${lines} steps, by line` : "Split by line",
        icon: "split",
        disabled: lines < 2,
        onSelect: () => session.splitStep(target, "lines"),
      },
      { kind: "separator" },
      { label: "Delete step", hint: "strokes stay, unplaced", icon: "trash", onSelect: () => session.deleteStep(target, "unplace") },
      { label: "Delete step and hide its strokes", icon: "eyeOff", danger: true, onSelect: () => session.deleteStep(step.id, "hidden") },
    ];
  }
}

function moveIndex(steps: readonly Step[], from: number, to: number): readonly Step[] {
  if (from === to) return steps;
  const out = [...steps];
  const [s] = out.splice(from, 1);
  out.splice(to, 0, s);
  return out;
}

function StepTitleEditor({ step, index, onDone }: { step: Step; index: number; onDone: (title: string | null) => void }) {
  return (
    <input
      className={styles.stepInput}
      defaultValue={step.title}
      placeholder={`Step ${index + 1}`}
      aria-label="Step title"
      maxLength={120}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => onDone(e.currentTarget.value.trim())}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") onDone(null);
      }}
    />
  );
}

function GroupRow({
  icon,
  label,
  hint,
  count,
  focused,
  tone,
  onClick,
  onMenu,
  onDropSelection,
}: {
  icon: IconName;
  label: string;
  hint: string;
  count: number;
  focused: boolean;
  tone?: "warning";
  onClick: () => void;
  onMenu: (e: ReactMouseEvent) => void;
  onDropSelection?: () => void;
}) {
  return (
    <div className={cx(styles.groupRow, focused && styles.focused, tone === "warning" && styles.warning)} onContextMenu={onMenu}>
      <button type="button" className={styles.groupMain} onClick={onClick} aria-pressed={focused} title={hint}>
        <Icon name={icon} size="s" />
        <span className={styles.groupLabel}>{label}</span>
        <span className={styles.stepMeta}>{count}</span>
      </button>
      {onDropSelection && (
        <IconButton icon="plus" label={`Move selection to ${label}`} size="s" tooltip="right" className={styles.rowAction} onClick={onDropSelection} />
      )}
    </div>
  );
}
