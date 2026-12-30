/**
 * The library as the app uses it: the open IndexedDB library plus a live list of lesson summaries that screens
 * subscribe to, and the import/duplicate/delete commands that keep that list current.
 */
import { createContext, useContext, useSyncExternalStore } from "react";
import { newId } from "../../core/id";
import type { Lesson } from "../../lesson/model";
import type { Library, LessonSummary, StoredSource } from "../../storage/library";

export class LibraryService {
  private summaries: LessonSummary[] | null = null;
  private readonly listeners = new Set<() => void>();
  private loading: Promise<void> | null = null;
  private again = false;

  constructor(readonly library: Library) {}

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  /** Summaries, newest first; null until first loaded. */
  readonly getSummaries = (): LessonSummary[] | null => this.summaries;

  /** Reload the summaries. Calls during a reload make it run once more, so the list never ends up stale. */
  refresh(): Promise<void> {
    if (this.loading) {
      this.again = true;
      return this.loading;
    }
    this.loading = (async () => {
      do {
        this.again = false;
        this.summaries = await this.library.list();
        for (const fn of this.listeners) fn();
      } while (this.again);
    })().finally(() => (this.loading = null));
    return this.loading;
  }

  /** Add a lesson; with [replace], one with the same id is overwritten. */
  async add(lesson: Lesson, source: StoredSource, thumbnail: Blob | null, replace = false): Promise<void> {
    if (replace) await this.library.put(lesson, source, thumbnail);
    else await this.library.add(lesson, source, thumbnail);
    await this.refresh();
  }

  async remove(id: string): Promise<void> {
    await this.library.remove(id);
    await this.refresh();
  }

  async rename(id: string, title: string): Promise<void> {
    const loaded = await this.library.load(id);
    if (!loaded || !title.trim() || loaded.lesson.title === title.trim()) return;
    await this.library.save({ ...loaded.lesson, title: title.trim() });
    await this.refresh();
  }

  /** A copy of a lesson with its own id, next to the original. */
  async duplicate(id: string): Promise<string | null> {
    const loaded = await this.library.load(id);
    if (!loaded) return null;
    const summary = this.summaries?.find((s) => s.id === id);
    const now = new Date().toISOString();
    const copy: Lesson = {
      ...loaded.lesson,
      id: newId("lesson"),
      title: copyTitle(loaded.lesson.title, new Set(this.summaries?.map((s) => s.title))),
      createdAt: now,
      updatedAt: now,
    };
    await this.library.add(copy, loaded.source, summary?.thumbnail ?? null);
    await this.refresh();
    return copy.id;
  }

  async setThumbnail(lesson: Lesson, thumbnail: Blob | null): Promise<void> {
    await this.library.save(lesson, { thumbnail });
    await this.refresh();
  }
}

/** "Fractions" → "Fractions (copy)", "Fractions (copy 2)"… avoiding titles already in use. */
export function copyTitle(title: string, taken: ReadonlySet<string>): string {
  const base = title.replace(/\s*\(copy(?: \d+)?\)$/, "");
  let t = `${base} (copy)`;
  for (let n = 2; taken.has(t); n++) t = `${base} (copy ${n})`;
  return t;
}

export const LibraryContext = createContext<LibraryService | null>(null);

export function useLibrary(): LibraryService {
  const lib = useContext(LibraryContext);
  if (!lib) throw new Error("useLibrary() needs the library to be open.");
  return lib;
}

export function useSummaries(): LessonSummary[] | null {
  const lib = useLibrary();
  return useSyncExternalStore(lib.subscribe, lib.getSummaries);
}
