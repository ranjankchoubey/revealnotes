/**
 * The lesson library: every lesson and the exact document file it was made from, kept in the browser (IndexedDB),
 * so a lesson reopens with one tap and nothing depends on where the original file was.
 */
import type { DocFormat } from "../format/types";
import type { Lesson } from "../lesson/model";
import { lessonFromJson, lessonToJson, type LessonJson } from "../lesson/schema";
import { done, openDatabase, request } from "./idb";

/** The XNotes file behind a lesson, byte for byte. */
export interface StoredSource {
  readonly name: string;
  readonly format: DocFormat;
  readonly bytes: Uint8Array;
}

/** What the library screen shows for a lesson, without loading the lesson itself. */
export interface LessonSummary {
  readonly id: string;
  readonly title: string;
  readonly sourceName: string;
  readonly format: DocFormat;
  readonly steps: number;
  readonly items: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** A small picture of the lesson, or null. */
  readonly thumbnail: Blob | null;
}

export interface LoadedLesson {
  readonly lesson: Lesson;
  readonly source: StoredSource;
  /** Problems found while reading the stored lesson (it still opened). */
  readonly warnings: readonly string[];
}

const DB_NAME = "revealnotes";
const DB_VERSION = 1;
const LESSONS = "lessons";
const SOURCES = "sources";
const SUMMARIES = "summaries";
const PREFS = "prefs";

interface LessonRecord {
  id: string;
  json: LessonJson;
}
interface SourceRecord extends StoredSource {
  id: string;
}
interface PrefRecord {
  key: string;
  value: unknown;
}

const summaryOf = (lesson: Lesson, thumbnail: Blob | null): LessonSummary => ({
  id: lesson.id,
  title: lesson.title,
  sourceName: lesson.source.name,
  format: lesson.source.format,
  steps: lesson.steps.length,
  items: lesson.source.itemCount + lesson.overlay.length,
  createdAt: lesson.createdAt,
  updatedAt: lesson.updatedAt,
  thumbnail,
});

export class Library {
  private constructor(private readonly db: IDBDatabase) {}

  /** Open (creating or upgrading) the library. [factory] lets tests pass an in-memory IndexedDB. */
  static async open(opts: { factory?: IDBFactory; name?: string } = {}): Promise<Library> {
    const factory = opts.factory ?? globalThis.indexedDB;
    if (!factory) throw new Error("This browser cannot store lessons (IndexedDB is unavailable, e.g. in private mode).");
    const db = await openDatabase(factory, opts.name ?? DB_NAME, DB_VERSION, (db, oldVersion) => {
      if (oldVersion < 1) {
        db.createObjectStore(LESSONS, { keyPath: "id" });
        db.createObjectStore(SOURCES, { keyPath: "id" });
        db.createObjectStore(SUMMARIES, { keyPath: "id" });
        db.createObjectStore(PREFS, { keyPath: "key" });
      }
    });
    return new Library(db);
  }

  close(): void {
    this.db.close();
  }

  /** All lessons, most recently changed first. */
  async list(): Promise<LessonSummary[]> {
    const tx = this.db.transaction(SUMMARIES, "readonly");
    const all = (await request(tx.objectStore(SUMMARIES).getAll())) as LessonSummary[];
    return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title));
  }

  async has(id: string): Promise<boolean> {
    const tx = this.db.transaction(LESSONS, "readonly");
    return (await request(tx.objectStore(LESSONS).count(id))) > 0;
  }

  /** A lesson and its document, or null when there is no such lesson. */
  async load(id: string): Promise<LoadedLesson | null> {
    const tx = this.db.transaction([LESSONS, SOURCES], "readonly");
    const [rec, src] = await Promise.all([
      request(tx.objectStore(LESSONS).get(id)) as Promise<LessonRecord | undefined>,
      request(tx.objectStore(SOURCES).get(id)) as Promise<SourceRecord | undefined>,
    ]);
    if (!rec) return null;
    if (!src) throw new Error("This lesson's notes file is missing from the library. Import the file again.");
    const { lesson, warnings } = lessonFromJson(rec.json);
    return { lesson, source: { name: src.name, format: src.format, bytes: src.bytes }, warnings };
  }

  /** Add a new lesson with its document. Fails if the id is taken. */
  async add(lesson: Lesson, source: StoredSource, thumbnail: Blob | null = null): Promise<void> {
    const tx = this.db.transaction([LESSONS, SOURCES, SUMMARIES], "readwrite");
    tx.objectStore(LESSONS).add({ id: lesson.id, json: lessonToJson(lesson) } satisfies LessonRecord);
    tx.objectStore(SOURCES).add({ id: lesson.id, ...source } satisfies SourceRecord);
    tx.objectStore(SUMMARIES).add(summaryOf(lesson, thumbnail));
    await done(tx);
  }

  /** Add a lesson, or overwrite one with the same id, together with its document, in one transaction. */
  async put(lesson: Lesson, source: StoredSource, thumbnail: Blob | null = null): Promise<void> {
    const tx = this.db.transaction([LESSONS, SOURCES, SUMMARIES], "readwrite");
    tx.objectStore(LESSONS).put({ id: lesson.id, json: lessonToJson(lesson) } satisfies LessonRecord);
    tx.objectStore(SOURCES).put({ id: lesson.id, ...source } satisfies SourceRecord);
    tx.objectStore(SUMMARIES).put(summaryOf(lesson, thumbnail));
    await done(tx);
  }

  /**
   * Save a lesson that is already in the library, stamping updatedAt. With [source], the document is replaced in
   * the same transaction (the lesson was moved onto a new version of its notes). The thumbnail is kept unless given.
   */
  async save(lesson: Lesson, opts: { source?: StoredSource; thumbnail?: Blob | null; now?: Date } = {}): Promise<Lesson> {
    const stamped: Lesson = { ...lesson, updatedAt: (opts.now ?? new Date()).toISOString() };
    const tx = this.db.transaction([LESSONS, SOURCES, SUMMARIES], "readwrite");
    const summaries = tx.objectStore(SUMMARIES);
    const old = (await request(summaries.get(lesson.id))) as LessonSummary | undefined;
    if (!old) {
      tx.abort();
      throw new Error("This lesson is no longer in the library (it was deleted, maybe in another tab).");
    }
    tx.objectStore(LESSONS).put({ id: stamped.id, json: lessonToJson(stamped) } satisfies LessonRecord);
    if (opts.source) tx.objectStore(SOURCES).put({ id: stamped.id, ...opts.source } satisfies SourceRecord);
    summaries.put(summaryOf(stamped, opts.thumbnail === undefined ? old.thumbnail : opts.thumbnail));
    await done(tx);
    return stamped;
  }

  async remove(id: string): Promise<void> {
    const tx = this.db.transaction([LESSONS, SOURCES, SUMMARIES], "readwrite");
    for (const store of [LESSONS, SOURCES, SUMMARIES]) tx.objectStore(store).delete(id);
    await done(tx);
  }

  async getPref<T>(key: string): Promise<T | undefined> {
    const tx = this.db.transaction(PREFS, "readonly");
    const rec = (await request(tx.objectStore(PREFS).get(key))) as PrefRecord | undefined;
    return rec?.value as T | undefined;
  }

  async setPref(key: string, value: unknown): Promise<void> {
    const tx = this.db.transaction(PREFS, "readwrite");
    tx.objectStore(PREFS).put({ key, value } satisfies PrefRecord);
    await done(tx);
  }
}
