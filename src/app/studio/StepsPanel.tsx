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

  const isFocused = (f: Focus) =>
    !!focus && !!f && focus.kind === f.kind && (focus.kind !== "step" || (f.kind === "step" && f.id === focus.id));
  const toggle = (f: NonNullable<Focus>) => session.setFocus(isFocused(f) ? null : f);
  const openMenu = (e: { clientX: number; clientY: number; preventDefault(): void }, target: NonNullable<MenuState>["target"]) => {
    e.preventDefault();
    setMenu({ at: { x: e.clientX, y: e.clientY }, target });
  };

  const startDrag = (e: ReactPointerEvent, id: StepId) => {
    const list = listRef.current;
    if (!list || e.button !== 0) return;
    e.preventDefault();
    const from = index.stepIndex.get(id) ?? 0;
    setDrag({ id, over: from });
    const target = (y: number) => {
      const rows = [...list.querySelectorAll<HTMLElement>("[data-step]")];
      let at = rows.length - 1;
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i].getBoundingClientRect();
        if (y < r.top + r.height / 2) {
          at = i > from ? i - 1 : i;
          break;
        }
      }
      return at;
    };
    const move = (ev: PointerEvent) => setDrag({ id, over: target(ev.clientY) });
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setDrag(null);
      if (ev.type === "pointerup") session.moveStep(id, target(ev.clientY));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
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
          <IconButton className={styles.drawerCloseInline} icon="close" label="Close" size="s" tooltip={false} onClick={onClose} />
        </div>
      </div>

      <div className={styles.panelScroll}>
        {index.unplaced.length > 0 && (
          <GroupRow
            icon="flag"
            label="Not in a step"
            hint={
              touch
                ? "These strokes won’t appear when presenting. Select some and tap Make step."
                : "These strokes won’t appear when presenting. Select some and press Enter to make the next step."
            }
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
          <ol ref={listRef} className={styles.steps}>
            {order.map((step) => {
              const i = index.stepIndex.get(step.id) ?? 0;
              const f: Focus = { kind: "step", id: step.id };
              return (
                <li
                  key={step.id}
                  data-step={step.id}
                  className={cx(styles.stepRow, isFocused(f) && styles.focused, drag?.id === step.id && styles.dragging)}
                  onContextMenu={(e) => openMenu(e, step.id)}
                >
                  <span className={styles.grip} onPointerDown={(e) => startDrag(e, step.id)} aria-hidden="true" title="Drag to reorder">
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
