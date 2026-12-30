/** Undo and redo. Entries hold the changes each way (changes.ts), never whole lessons. */
import { applyChanges, type Change, type Edit } from "./changes";
import type { Lesson } from "./model";

export interface HistoryEntry {
  readonly label: string;
  readonly redo: readonly Change[];
  readonly undo: readonly Change[];
  /** Edits with the same group that follow each other quickly become one entry (typing a step title). */
  readonly group: string | null;
  /** Time of the latest edit in the entry, ms. */
  readonly at: number;
}

export interface History {
  readonly past: readonly HistoryEntry[];
  readonly future: readonly HistoryEntry[];
}

export const EMPTY_HISTORY: History = { past: [], future: [] };
export const HISTORY_LIMIT = 200;
/** How close together grouped edits must be to merge, ms. */
export const GROUP_WINDOW_MS = 2000;

export interface Committed {
  lesson: Lesson;
  history: History;
}

/** Apply [edit] and record it. A null edit, or one that changes nothing, leaves both untouched. */
export function commit(
  history: History,
  lesson: Lesson,
  edit: Edit | null,
  opts: { group?: string; now?: number } = {},
): Committed {
  if (!edit) return { lesson, history };
  const { lesson: next, inverse } = applyChanges(lesson, edit.changes);
  if (next === lesson) return { lesson, history };
  const now = opts.now ?? Date.now();
  const group = opts.group ?? null;
  const last = history.past.at(-1);
  if (group !== null && last?.group === group && now - last.at <= GROUP_WINDOW_MS && !history.future.length) {
    const merged: HistoryEntry = {
      label: last.label,
      redo: [...last.redo, ...edit.changes],
      undo: [...inverse, ...last.undo],
      group,
      at: now,
    };
    return { lesson: next, history: { past: [...history.past.slice(0, -1), merged], future: [] } };
  }
  const entry: HistoryEntry = { label: edit.label, redo: edit.changes, undo: inverse, group, at: now };
  return { lesson: next, history: { past: [...history.past, entry].slice(-HISTORY_LIMIT), future: [] } };
}

export function undo(history: History, lesson: Lesson): (Committed & { label: string }) | null {
  const entry = history.past.at(-1);
  if (!entry) return null;
  return {
    lesson: applyChanges(lesson, entry.undo).lesson,
    history: { past: history.past.slice(0, -1), future: [...history.future, entry] },
    label: entry.label,
  };
}

export function redo(history: History, lesson: Lesson): (Committed & { label: string }) | null {
  const entry = history.future.at(-1);
  if (!entry) return null;
  return {
    lesson: applyChanges(lesson, entry.redo).lesson,
    history: { past: [...history.past, entry], future: history.future.slice(0, -1) },
    label: entry.label,
  };
}

/** Label of what undo would revert, for tooltips. */
export const undoLabel = (h: History): string | null => h.past.at(-1)?.label ?? null;
export const redoLabel = (h: History): string | null => h.future.at(-1)?.label ?? null;
