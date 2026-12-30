/**
 * One open lesson in the studio: the document, the lesson with its undo history, what is selected and how the
 * canvas shows it. All changes to the lesson go through [apply], which records history and schedules a save.
 * Components read the state with useStudio(selector) and call the command methods.
 */
import type { Rgba } from "../../core/color";
import type { Bounds } from "../../core/geometry";
import { newId } from "../../core/id";
import type { XDocument } from "../../format/types";
import { autoCut, autoItemsOf, autoSteps, suggestedDetail } from "../../lesson/auto";
import type { Edit } from "../../lesson/changes";
import { sourceOf } from "../../lesson/create";
import { indexLesson, type LessonIndex } from "../../lesson/derive";
import { EMPTY_HISTORY, commit, redo, undo, type History } from "../../lesson/history";
import { matchItems, rebaseLesson, type RebaseReport } from "../../lesson/match";
import type { ItemKey, Lesson, LessonSettings, OverlayInk, Placement, StepId } from "../../lesson/model";
import * as ops from "../../lesson/ops";
import { paperColor } from "../../render/palette";
import { buildScene, withLook, type DocScene, type SceneLook } from "../../scene/scene";
import { Autosaver, type SaveState } from "../../storage/autosave";
import type { Library, StoredSource } from "../../storage/library";

export type Tool = "select" | "pen" | "highlighter" | "eraser" | "hand";

export interface InkStyle {
  readonly color: Rgba;
  /** Content px. */
  readonly width: number;
}

export interface InkSettings {
  readonly pen: InkStyle;
  readonly highlighter: InkStyle;
}

/** Which part of the lesson the canvas concentrates on. */
export type Focus = { readonly kind: "step"; readonly id: StepId } | { readonly kind: "always" | "hidden" | "new" } | null;

export interface StudioState {
  readonly doc: XDocument;
  readonly source: StoredSource;
  readonly lesson: Lesson;
  readonly history: History;
  readonly scene: DocScene;
  readonly index: LessonIndex;
  readonly selection: ReadonlySet<ItemKey>;
  readonly focus: Focus;
  readonly tool: Tool;
  readonly ink: InkSettings;
  readonly colorBySteps: boolean;
  readonly showHidden: boolean;
  /** Step numbers on the canvas. */
  readonly stepNumbers: boolean;
  readonly saveState: SaveState;
  readonly saveError: string | null;
  /** Draft steps being previewed (automatic steps): group per key. */
  readonly draft: ReadonlyMap<ItemKey, number> | null;
}

export const DEFAULT_INK: InkSettings = {
  pen: { color: [229, 57, 53, 255], width: 4 },
  highlighter: { color: [255, 214, 0, 255], width: 22 },
};

/** The paper a lesson asks for. */
const lookOf = (doc: XDocument, lesson: Lesson): SceneLook => ({
  paper: paperColor(doc, lesson.settings.paper),
  background: lesson.settings.background,
});

/** Studio view options, remembered on this device. */
interface ViewOptions {
  colorBySteps: boolean;
  showHidden: boolean;
  stepNumbers: boolean;
}

const INK_KEY = "revealnotes.ink";
const VIEW_KEY = "revealnotes.studio-view";

function readJson<T>(key: string): Partial<T> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage blocked: settings last for this visit.
  }
}

const validInk = (v: Partial<InkStyle> | undefined, fallback: InkStyle): InkStyle => {
  const color = v?.color;
  const width = v?.width;
  return {
    color: Array.isArray(color) && color.length === 4 && color.every((c) => Number.isFinite(c)) ? color : fallback.color,
    width: typeof width === "number" && width > 0 && width < 200 ? width : fallback.width,
  };
};

const errorText = (e: unknown): string | null =>
  e === null || e === undefined ? null : e instanceof Error ? e.message : typeof e === "string" ? e : "The lesson could not be saved.";

export class StudioSession {
  private state: StudioState;
  private readonly listeners = new Set<() => void>();
  private readonly saver: Autosaver<Lesson>;
  private docKeys: ItemKey[];
  private disposed = false;

  constructor(
    private readonly library: Library,
    lesson: Lesson,
    source: StoredSource,
    doc: XDocument,
  ) {
    this.docKeys = doc.items.map((it) => it.key);
    const ink = readJson<InkSettings>(INK_KEY);
    const view = readJson<ViewOptions>(VIEW_KEY);
    this.state = {
      doc,
      source,
      lesson,
      history: EMPTY_HISTORY,
      scene: buildScene(doc, lesson.overlay, lookOf(doc, lesson)),
      index: indexLesson(lesson, this.docKeys),
      selection: new Set(),
      focus: null,
      tool: "select",
      ink: { pen: validInk(ink.pen, DEFAULT_INK.pen), highlighter: validInk(ink.highlighter, DEFAULT_INK.highlighter) },
      colorBySteps: view.colorBySteps !== false,
      showHidden: view.showHidden !== false,
      stepNumbers: view.stepNumbers !== false,
      saveState: "saved",
      saveError: null,
      draft: null,
    };
    this.saver = new Autosaver<Lesson>(async (l) => {
      await this.library.save(l);
    });
    this.saver.subscribe(() => this.set({ saveState: this.saver.state, saveError: errorText(this.saver.error) }));
  }

  // ---- store plumbing -------------------------------------------------------------------------------------------

  readonly getState = (): StudioState => this.state;

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  private set(patch: Partial<StudioState>): void {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  /** Save now (leaving the studio, exporting). */
  flush(): Promise<void> {
    return this.saver.flush();
  }

  retrySave(): Promise<void> {
    return this.saver.retry();
  }

  get dirty(): boolean {
    return this.saver.dirty;
  }

  dispose(): void {
    void this.saver.flush();
    this.disposed = true;
    this.listeners.clear();
  }

  // ---- lesson edits ---------------------------------------------------------------------------------------------

  /** Record [edit] (a no-op when null or empty). Edits with the same [group] within 2 s undo as one. */
  apply(edit: Edit | null, opts: { group?: string } = {}): boolean {
    if (!edit) return false;
    const r = commit(this.state.history, this.state.lesson, edit, { group: opts.group });
    if (r.lesson === this.state.lesson) return false;
    this.setLesson(r.lesson, r.history);
    return true;
  }

  undo(): string | null {
    const r = undo(this.state.history, this.state.lesson);
    if (!r) return null;
    this.setLesson(r.lesson, r.history);
    return r.label;
  }

  redo(): string | null {
    const r = redo(this.state.history, this.state.lesson);
    if (!r) return null;
    this.setLesson(r.lesson, r.history);
    return r.label;
  }

  private setLesson(lesson: Lesson, history: History, extra: Partial<StudioState> = {}): void {
    const s = this.state;
    let scene = s.scene;
    if (lesson.overlay !== s.lesson.overlay) scene = buildScene(s.doc, lesson.overlay, lookOf(s.doc, lesson), scene);
    scene = withLook(scene, lookOf(s.doc, lesson));
    const index =
      lesson.placements !== s.lesson.placements || lesson.steps !== s.lesson.steps || lesson.overlay !== s.lesson.overlay
        ? indexLesson(lesson, this.docKeys)
        : s.index;
    let selection = extra.selection ?? s.selection;
    if (lesson.overlay !== s.lesson.overlay && selection.size) {
      const gone = [...selection].filter((k) => index.positionOf(k) < 0);
      if (gone.length) selection = new Set([...selection].filter((k) => index.positionOf(k) >= 0));
    }
    let focus = extra.focus !== undefined ? extra.focus : s.focus;
    if (focus?.kind === "step" && !index.stepIndex.has(focus.id)) focus = null;
    this.set({ ...extra, lesson, history, scene, index, selection, focus });
    this.saver.schedule(lesson);
  }

  // ---- selection, focus, tools ----------------------------------------------------------------------------------

  select(keys: Iterable<ItemKey>, mode: "replace" | "add" | "toggle" | "remove" = "replace"): void {
    const next = mode === "replace" ? new Set<ItemKey>() : new Set(this.state.selection);
    for (const k of keys) {
      if (mode === "remove" || (mode === "toggle" && next.has(k))) next.delete(k);
      else next.add(k);
    }
    if (next.size === 0 && this.state.selection.size === 0) return;
    this.set({ selection: next });
  }

  clearSelection(): void {
    if (this.state.selection.size) this.set({ selection: new Set() });
  }

  /** Keys shown in a focus group (a step, always, hidden, new). */
  keysOf(focus: NonNullable<Focus>): ItemKey[] {
    const { index } = this.state;
    const positions =
      focus.kind === "step"
        ? (index.byStep[index.stepIndex.get(focus.id) ?? -1] ?? [])
        : focus.kind === "always"
          ? index.always
          : focus.kind === "hidden"
            ? index.hidden
            : index.unplaced;
    return positions.map((i) => index.keys[i]);
  }

  setFocus(focus: Focus): void {
    const cur = this.state.focus;
    const same = cur === focus || (cur && focus && cur.kind === focus.kind && (cur.kind !== "step" || (focus.kind === "step" && cur.id === focus.id)));
    if (!same) this.set({ focus });
  }

  setTool(tool: Tool): void {
    if (tool !== this.state.tool) this.set({ tool });
  }

  setInk(tool: "pen" | "highlighter", patch: Partial<InkStyle>): void {
    const ink = { ...this.state.ink, [tool]: { ...this.state.ink[tool], ...patch } };
    writeJson(INK_KEY, ink);
    this.set({ ink });
  }

  setViewOption(option: keyof ViewOptions, on: boolean): void {
    if (this.state[option] === on) return;
    const { colorBySteps, showHidden, stepNumbers } = this.state;
    const next: ViewOptions = { colorBySteps, showHidden, stepNumbers, [option]: on };
    writeJson(VIEW_KEY, next);
    this.set({ [option]: on });
  }

  // ---- commands -------------------------------------------------------------------------------------------------

  /** Focused step's position, or -1. */
  private focusedStep(): number {
    const f = this.state.focus;
    return f?.kind === "step" ? (this.state.index.stepIndex.get(f.id) ?? -1) : -1;
  }

  /** Move the selection to [to]. */
  placeSelection(to: Placement): boolean {
    const { lesson, selection } = this.state;
    return this.apply(ops.place(lesson, selection, to));
  }

  /** A new step right after the focused one (or at the end), holding the selection; it becomes the focus. */
  newStepFromSelection(): StepId | null {
    const { lesson, selection } = this.state;
    if (!selection.size) return null;
    const at = this.focusedStep();
    const { edit, stepId } = ops.addStep(lesson, { at: at >= 0 ? at + 1 : lesson.steps.length, keys: selection });
    this.apply(edit);
    this.set({ focus: { kind: "step", id: stepId }, selection: new Set() });
    return stepId;
  }

  /** Put everything not in any step into a new step at the end. */
  placeRestAsStep(): StepId | null {
    const keys = this.keysOf({ kind: "new" });
    if (!keys.length) return null;
    const { edit, stepId } = ops.addStep(this.state.lesson, { keys });
    this.apply(edit);
    this.set({ focus: { kind: "step", id: stepId }, selection: new Set() });
    return stepId;
  }

  /** Select everything not in any step yet. */
  selectUnplaced(): void {
    this.select(this.keysOf({ kind: "new" }));
  }

  /** Start the sequence over by hand: no steps, everything but hidden ink back to "not in any step". */
  clearSteps(): boolean {
    const done = this.apply(ops.clearSteps(this.state.lesson));
    if (done) this.set({ focus: null, selection: new Set(), draft: null });
    return done;
  }

  /** How a step would split by the way it was written: "two" at its clearest break, "lines" about a line each. */
  splitGroups(id: StepId, how: "two" | "lines"): ItemKey[][] {
    const { scene, index } = this.state;
    const items = autoItemsOf((index.byStep[index.stepIndex.get(id) ?? -1] ?? []).map((i) => scene.items[i]));
    return how === "two" ? autoCut(items, "order", 1) : autoSteps(items, "order", suggestedDetail(items, "order")).groups;
  }

  splitStep(id: StepId, how: "two" | "lines"): boolean {
    return this.apply(ops.divideStep(this.state.lesson, id, this.splitGroups(id, how)));
  }

  addStep(): StepId {
    const { lesson } = this.state;
    const at = this.focusedStep();
    const { edit, stepId } = ops.addStep(lesson, { at: at >= 0 ? at + 1 : lesson.steps.length });
    this.apply(edit);
    this.set({ focus: { kind: "step", id: stepId } });
    return stepId;
  }

  /** Erase the selection: RevealNotes ink is removed, document items hidden. */
  eraseSelection(): boolean {
    const { lesson, selection } = this.state;
    const done = this.apply(ops.erase(lesson, selection));
    if (done) this.set({ selection: new Set() });
    return done;
  }

  erase(keys: Iterable<ItemKey>, group?: string): boolean {
    return this.apply(ops.erase(this.state.lesson, keys), { group });
  }

  /** Add a stroke drawn in RevealNotes to the focused step (or "always"). */
  addInk(raw: Readonly<Record<string, unknown>>, page: number | null): ItemKey {
    const { lesson } = this.state;
    const ink: OverlayInk = { id: newId("ink"), page, raw };
    const f = this.state.focus;
    const to: Placement = f?.kind === "step" ? f.id : "always";
    this.apply(ops.addInk(lesson, [ink], to));
    return ink.id;
  }

  updateStep(id: StepId, patch: Parameters<typeof ops.updateStep>[2], group?: string): boolean {
    return this.apply(ops.updateStep(this.state.lesson, id, patch), { group });
  }

  moveStep(id: StepId, to: number): boolean {
    return this.apply(ops.moveStep(this.state.lesson, id, to));
  }

  deleteStep(id: StepId, mode: ops.DeleteMode = "merge"): boolean {
    return this.apply(ops.deleteStep(this.state.lesson, id, mode));
  }

  mergeWithNext(id: StepId): boolean {
    const { lesson } = this.state;
    const i = ops.stepPosition(lesson, id);
    const next = lesson.steps[i + 1];
    return next ? this.apply(ops.mergeSteps(lesson, [id, next.id])) : false;
  }

  updateSettings(patch: Partial<LessonSettings>, group?: string): boolean {
    return this.apply(ops.updateSettings(this.state.lesson, patch), { group });
  }

  rename(title: string): boolean {
    const t = title.trim() || this.state.lesson.title;
    return this.apply(ops.renameLesson(this.state.lesson, t), { group: "lesson-title" });
  }

  setStepView(id: StepId, view: Bounds | null): boolean {
    return this.updateStep(id, { view });
  }

  /** Show draft steps on the canvas (null hides them). */
  setDraft(groups: readonly (readonly ItemKey[])[] | null): void {
    if (!groups) {
      if (this.state.draft) this.set({ draft: null });
      return;
    }
    const draft = new Map<ItemKey, number>();
    groups.forEach((keys, i) => {
      for (const k of keys) draft.set(k, i);
    });
    this.set({ draft });
  }

  /** Add automatic steps after the last one (for ink not in a step yet). */
  appendGroups(groups: readonly (readonly ItemKey[])[]): boolean {
    const done = this.apply(ops.appendSteps(this.state.lesson, groups));
    this.set({ draft: null, ...(done ? { focus: null, selection: new Set<ItemKey>() } : {}) });
    return done;
  }

  /** Replace the steps with automatic ones (one undo step). */
  applyGroups(groups: readonly (readonly ItemKey[])[], home?: (key: ItemKey) => number | null): boolean {
    const done = this.apply(ops.replaceSteps(this.state.lesson, groups, { home }));
    this.set({ draft: null, ...(done ? { focus: null, selection: new Set<ItemKey>() } : {}) });
    return done;
  }

  /**
   * Plan moving the lesson onto a new version of its notes file: placements follow items that are still there
   * (found again even when moved a little); new ink is left to place. Nothing changes until [apply], which saves
   * at once with the new file. Undo history then starts over, since older edits refer to the previous version.
   */
  planReplace(doc: XDocument, source: StoredSource): { report: RebaseReport; apply: () => Promise<void> } {
    const old = this.state;
    const match = matchItems(
      old.doc.items.map((it) => ({ key: it.key, bounds: it.bounds })),
      doc.items.map((it) => ({ key: it.key, bounds: it.bounds })),
    );
    const { lesson, report } = rebaseLesson(old.lesson, match, sourceOf(doc));
    const apply = async () => {
      await this.saver.flush();
      const saved = await this.library.save(lesson, { source });
      this.docKeys = doc.items.map((it) => it.key);
      this.set({
        doc,
        source,
        lesson: saved,
        history: EMPTY_HISTORY,
        scene: buildScene(doc, saved.overlay, lookOf(doc, saved)),
        index: indexLesson(saved, this.docKeys),
        selection: new Set(),
        focus: report.added.length ? { kind: "new" } : null,
        draft: null,
      });
    };
    return { report, apply };
  }
}
