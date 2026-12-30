/**
 * Suggested steps: a draft of the reveal order from how the notes were written, previewed on the canvas (each
 * suggested step glowing in its own colour) and applied in one undoable edit. It can redo the whole sequence or only
 * suggest steps for strokes not in a step yet, after the ones built by hand.
 */
import { useEffect, useMemo, useState } from "react";
import { emptyBounds, isEmptyBounds, unionInto, type Bounds } from "../../core/geometry";
import { autoItemsOf, autoSteps, boxGap, suggestedDetail, type AutoStrategy } from "../../lesson/auto";
import { ALWAYS, HIDDEN } from "../../lesson/derive";
import { isInkKey, type ItemKey } from "../../lesson/model";
import { Button, IconButton } from "../ui/Button";
import { Segmented, Switch } from "../ui/controls";
import { useUi } from "../ui/UiProvider";
import { plural } from "../util";
import styles from "./Studio.module.css";
import { useSession, useStudio } from "./useStudio";

const HELP: Record<AutoStrategy, string> = {
  order: "Follows the order you wrote in, starting a new step where you started a new line or moved to a new spot.",
  lines: "Top to bottom, a line of writing at a time, whatever order it was written in.",
  pages: "One step per page.",
  colors: "A new step whenever you switched ink colour.",
};

type Scope = "all" | "rest";

export function AutoStepsPanel({ onClose }: { onClose: () => void }) {
  const session = useSession();
  const ui = useUi();
  const doc = useStudio((s) => s.doc);
  const lesson = useStudio((s) => s.lesson);
  const index = useStudio((s) => s.index);
  const scene = useStudio((s) => s.scene);
  const canRest = index.unplaced.length > 0 && lesson.steps.length > 0;
  const [scope, setScope] = useState<Scope>(canRest ? "rest" : "all");
  const [strategy, setStrategy] = useState<AutoStrategy>("order");
  const [chosenDetail, setDetail] = useState<number | null>(null);
  const [includeStart, setIncludeStart] = useState(lesson.steps.length === 0);
  const rest = scope === "rest" && canRest;

  const items = useMemo(() => {
    if (rest) return autoItemsOf(index.unplaced.map((i) => scene.items[i]));
    const positions: number[] = [];
    for (let i = 0; i < index.docCount; i++) {
      const slot = index.slots[i];
      if (slot === HIDDEN || (slot === ALWAYS && !includeStart)) continue;
      positions.push(i);
    }
    return autoItemsOf(positions.map((i) => scene.items[i]));
  }, [rest, index, scene, includeStart]);

  const suggested = useMemo(() => suggestedDetail(items, strategy), [items, strategy]);
  const detail = chosenDetail ?? suggested;
  const result = useMemo(() => autoSteps(items, strategy, detail), [items, strategy, detail]);

  useEffect(() => {
    session.setDraft(result.groups);
  }, [session, result]);
  useEffect(() => () => session.setDraft(null), [session]);

  const apply = async () => {
    if (rest) {
      if (session.appendGroups(result.groups)) {
        ui.toast({ tone: "success", message: `Added ${plural(result.groups.length, "step")} after your own.` });
      }
      onClose();
      return;
    }
    const named = lesson.steps.filter((s) => s.title.trim()).length;
    if (lesson.steps.length) {
      const ok = await ui.confirm({
        title: `Replace your ${plural(lesson.steps.length, "step")}?`,
        message: named
          ? `${plural(named, "step")} ${named === 1 ? "has a title" : "have titles"} that will be lost. You can undo this.`
          : "Your current steps are replaced by the suggested ones. You can undo this.",
        confirmLabel: "Replace steps",
      });
      if (!ok) return;
    }
    // RevealNotes ink in a step joins the new step whose ink is nearest.
    const boxes: Bounds[] = result.groups.map((g) => {
      const b = emptyBounds();
      for (const k of g) {
        const i = index.positionOf(k);
        if (i >= 0) unionInto(b, scene.items[i].bounds);
      }
      return b;
    });
    const home = (key: ItemKey): number | null => {
      if (!isInkKey(key)) return null;
      const i = index.positionOf(key);
      if (i < 0) return null;
      let best: number | null = null;
      let bestGap = Infinity;
      boxes.forEach((b, g) => {
        if (isEmptyBounds(b)) return;
        const gap = boxGap(b, scene.items[i].bounds);
        if (gap < bestGap) {
          bestGap = gap;
          best = g;
        }
      });
      return best;
    };
    if (session.applyGroups(result.groups, home)) {
      ui.toast({ tone: "success", message: `Made ${plural(result.groups.length, "step")}. Walk through them with ← and →.` });
    }
    onClose();
  };

  const strategies: { value: AutoStrategy; label: string }[] = [
    { value: "order", label: "Writing" },
    { value: "lines", label: "Lines" },
    ...(doc.pages && doc.pages.length > 1 ? [{ value: "pages" as const, label: "Pages" }] : []),
    { value: "colors", label: "Colours" },
  ];
  const count = result.groups.length;

  return (
    <aside className={styles.right} aria-label="Suggest steps">
      <div className={styles.inspector}>
        <div className={styles.inspectorHead}>
          <div className={styles.headRow}>
            <p className={styles.eyebrow}>Suggest steps</p>
            <IconButton icon="close" label="Close" size="s" onClick={onClose} />
          </div>
          <h2 className={styles.inspectorTitle}>{count ? plural(count, "step") : "Nothing to split"}</h2>
          <p className={styles.help}>Each suggested step glows in its own colour on the canvas. Nothing changes until you apply.</p>
        </div>

        {canRest && (
          <div className={styles.field}>
            <span className={styles.fieldLabel}>Suggest for</span>
            <Segmented<Scope>
              label="Suggest for"
              stretch
              value={scope}
              onChange={(v) => {
                setScope(v);
                setDetail(null);
              }}
              options={[
                { value: "rest", label: `${index.unplaced.length} left over` },
                { value: "all", label: "Everything" },
              ]}
            />
            <p className={styles.help}>
              {rest
                ? "Your steps stay as they are; the suggestions are added after them."
                : "Replaces all your steps with suggested ones."}
            </p>
          </div>
        )}

        <div className={styles.field}>
          <span className={styles.fieldLabel}>Split by</span>
          <Segmented
            label="Split by"
            stretch
            value={strategy}
            onChange={(v) => {
              setStrategy(v);
              setDetail(null);
            }}
            options={strategies}
          />
          <p className={styles.help}>{HELP[strategy]}</p>
        </div>

        {result.most > result.fewest && (
          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor="auto-detail">
              Step size
            </label>
            <input
              id="auto-detail"
              type="range"
              className={styles.range}
              min={0}
              max={1}
              step={0.01}
              value={detail}
              aria-valuetext={plural(count, "step")}
              onChange={(e) => setDetail(Number(e.currentTarget.value))}
            />
            <div className={styles.rangeLabels}>
              <span>Fewer, bigger</span>
              <span>More, smaller</span>
            </div>
          </div>
        )}

        {!rest && (
          <Switch
            label="Include ink shown from the start"
            hint={includeStart ? "Everything not hidden is split into steps." : "Ink shown from the start stays there."}
            checked={includeStart}
            onChange={setIncludeStart}
          />
        )}

        <div className={styles.row}>
          <Button variant="primary" onClick={() => void apply()} disabled={!count}>
            {rest ? "Add" : "Apply"} {count ? plural(count, "step") : ""}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </aside>
  );
}
