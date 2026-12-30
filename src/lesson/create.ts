import { newId } from "../core/id";
import type { XDocument } from "../format/types";
import { autoItemsOf, autoSteps, suggestedDetail } from "./auto";
import { applyChanges } from "./changes";
import { DEFAULT_SETTINGS, type ItemKey, type Lesson, type LessonSettings, type LessonSource } from "./model";
import { replaceSteps } from "./ops";

/** What a lesson records about the document version it was matched against. */
export const sourceOf = (doc: Pick<XDocument, "name" | "format" | "signature" | "items">): LessonSource => ({
  name: doc.name,
  format: doc.format,
  signature: doc.signature,
  itemCount: doc.items.length,
});

/** "lecture.xcanvas" → "lecture". */
export function titleFromFileName(name: string): string {
  const base = name.replace(/^.*[\\/]/, "").replace(/\.(xcanvas|xnote)$/i, "").trim();
  return base || "Untitled lesson";
}

/** A new lesson with every item visible from the start and no steps yet. */
export function createLesson(
  source: LessonSource,
  keys: readonly ItemKey[],
  opts: { id?: string; title?: string; now?: Date; settings?: Partial<LessonSettings> } = {},
): Lesson {
  const now = (opts.now ?? new Date()).toISOString();
  return {
    id: opts.id ?? newId("lesson"),
    title: opts.title ?? titleFromFileName(source.name),
    createdAt: now,
    updatedAt: now,
    source,
    settings: { ...DEFAULT_SETTINGS, ...opts.settings },
    steps: [],
    placements: new Map(keys.map((k) => [k, "always"])),
    overlay: [],
  };
}

/**
 * A new lesson with a first draft of steps, so a teacher starts from a sensible sequence rather than from nothing:
 * the notes in the order they were written, about one line of writing per step (auto.ts).
 */
export function draftLesson(
  doc: Pick<XDocument, "name" | "format" | "signature" | "items">,
  opts: { id?: string; title?: string; now?: Date } = {},
): Lesson {
  const lesson = createLesson(sourceOf(doc), doc.items.map((it) => it.key), opts);
  const items = autoItemsOf(doc.items);
  const { groups } = autoSteps(items, "order", suggestedDetail(items, "order"));
  if (!groups.length) return lesson;
  return applyChanges(lesson, replaceSteps(lesson, groups).changes).lesson;
}
