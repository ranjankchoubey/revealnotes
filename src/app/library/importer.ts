/**
 * Bringing files into the library: XNotes notes (.xcanvas, .xnote) become new lessons, lesson files (.revealnotes)
 * are restored, and RevealNotes 1.x steps files (.reveal.json) are converted together with their notes file.
 */
import { newId } from "../../core/id";
import { isNoteFileName } from "../../format/decode";
import type { XDocument } from "../../format/types";
import { draftLesson, sourceOf, titleFromFileName } from "../../lesson/create";
import type { Lesson } from "../../lesson/model";
import { isV1Reveal, lessonFromV1 } from "../../lesson/v1";
import { BUNDLE_EXTENSION, readBundle } from "../../storage/bundle";
import type { StoredSource } from "../../storage/library";
import { decodeFile } from "../decode/client";
import type { AskOptions } from "../ui/UiProvider";
import { copyTitle, type LibraryService } from "./service";
import { makeThumbnail } from "./thumbnail";
import { markSuggested } from "../studio/fresh";

export type ImportOutcome =
  | { ok: true; id: string; title: string; notes: string[] }
  | { ok: false; name: string; error: string };

export interface ImportDeps {
  service: LibraryService;
  ask: <T>(o: AskOptions<T>) => Promise<T | null>;
  /** Progress text for the screen ("Reading lecture.xcanvas…"). */
  progress?: (text: string | null) => void;
}

const V1_SUFFIX = /\.reveal\.json$/i;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Whether the app can import [name]. */
export const isImportable = (name: string): boolean =>
  isNoteFileName(name) || name.toLowerCase().endsWith(BUNDLE_EXTENSION) || /\.json$/i.test(name);

export const IMPORT_ACCEPT = ".xcanvas,.xnote,.revealnotes,.json";

async function bytesOf(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}

async function decodeNotes(name: string, bytes: Uint8Array): Promise<XDocument> {
  return decodeFile(name, bytes);
}

function docWarnings(doc: XDocument): string[] {
  return doc.warnings.map((w) => w.message);
}

async function addLesson(deps: ImportDeps, lesson: Lesson, source: StoredSource, doc: XDocument, replace = false): Promise<void> {
  const thumbnail = await makeThumbnail(doc, lesson).catch(() => null);
  await deps.service.add(lesson, source, thumbnail, replace);
}

async function importNotes(deps: ImportDeps, file: File): Promise<ImportOutcome> {
  const bytes = await bytesOf(file);
  const doc = await decodeNotes(file.name, bytes);
  // Start from suggested steps; the studio offers to start from scratch instead.
  const lesson = draftLesson(doc, { title: titleFromFileName(file.name) });
  await addLesson(deps, lesson, { name: file.name, format: doc.format, bytes }, doc);
  if (lesson.steps.length) markSuggested(lesson.id, lesson.steps.length);
  return { ok: true, id: lesson.id, title: lesson.title, notes: docWarnings(doc) };
}

async function importBundle(deps: ImportDeps, file: File): Promise<ImportOutcome | null> {
  const { lesson: read, source, warnings } = readBundle(await bytesOf(file));
  const doc = await decodeNotes(source.name, source.bytes);
  let lesson = read;
  let replace = false;
  if (await deps.service.library.has(read.id)) {
    const choice = await deps.ask<"copy" | "replace">({
      title: `“${read.title}” is already in your library`,
      message: "Keep both lessons, or replace the one in the library with the lesson from this file?",
      actions: [
        { label: "Replace", value: "replace", variant: "danger" },
        { label: "Keep both", value: "copy", variant: "primary" },
      ],
    });
    if (choice === null) return null;
    if (choice === "replace") replace = true;
    else {
      const taken = new Set(deps.service.getSummaries()?.map((s) => s.title));
      lesson = { ...read, id: newId("lesson"), title: copyTitle(read.title, taken) };
    }
  }
  const notes = [...warnings, ...docWarnings(doc)];
  if (doc.signature !== lesson.source.signature) {
    notes.push("The notes inside this lesson file differ from the ones the lesson was made with; check the steps.");
  }
  await addLesson(deps, lesson, source, doc, replace);
  return { ok: true, id: lesson.id, title: lesson.title, notes };
}

async function importV1(deps: ImportDeps, stepsFile: File, notesFile: File, value: unknown): Promise<ImportOutcome> {
  const bytes = await bytesOf(notesFile);
  const doc = await decodeNotes(notesFile.name, bytes);
  const { lesson, report } = lessonFromV1(
    value,
    sourceOf(doc),
    doc.items.map((it) => ({ key: it.key, bounds: it.bounds })),
    { title: titleFromFileName(notesFile.name) },
  );
  const notes = docWarnings(doc);
  if (report.doubtful) notes.push(`Only ${report.kept + report.moved} items matched: ${stepsFile.name} may belong to other notes.`);
  else if (report.added.length) notes.push(`${plural(report.added.length, "item")} newer than the steps file ${report.added.length === 1 ? "is" : "are"} waiting to be placed.`);
  await addLesson(deps, lesson, { name: notesFile.name, format: doc.format, bytes }, doc);
  return { ok: true, id: lesson.id, title: lesson.title, notes };
}

/** Import [files] one by one; one failure does not stop the rest. Cancelled questions skip that file. */
export async function importFiles(files: readonly File[], deps: ImportDeps): Promise<ImportOutcome[]> {
  const out: ImportOutcome[] = [];
  const notes = files.filter((f) => isNoteFileName(f.name));
  const used = new Set<File>();

  const run = async (name: string, job: () => Promise<ImportOutcome | null>) => {
    deps.progress?.(`Reading ${name}…`);
    try {
      const r = await job();
      if (r) out.push(r);
    } catch (e) {
      out.push({ ok: false, name, error: errorText(e) });
    }
  };

  // 1.x steps files first: they claim their notes file.
  for (const f of files) {
    if (!/\.json$/i.test(f.name)) continue;
    used.add(f);
    await run(f.name, async () => {
      let value: unknown;
      try {
        value = JSON.parse(await f.text());
      } catch {
        throw new Error("This file is not a RevealNotes steps file (it is not valid JSON).");
      }
      if (!isV1Reveal(value)) throw new Error("This JSON file is not a RevealNotes 1 steps file.");
      const want = f.name.replace(V1_SUFFIX, "").toLowerCase();
      const partner = notes.find((n) => n.name.toLowerCase() === want && !used.has(n)) ?? (notes.length === 1 && !used.has(notes[0]) ? notes[0] : undefined);
      if (!partner) {
        throw new Error(
          `To bring this RevealNotes 1 lesson across, import it together with its notes file${want && want !== f.name.toLowerCase() ? ` (${f.name.replace(V1_SUFFIX, "")})` : ""}: select both files at once.`,
        );
      }
      used.add(partner);
      return importV1(deps, f, partner, value);
    });
  }

  for (const f of files) {
    if (used.has(f)) continue;
    used.add(f);
    if (isNoteFileName(f.name)) await run(f.name, () => importNotes(deps, f));
    else if (f.name.toLowerCase().endsWith(BUNDLE_EXTENSION)) await run(f.name, () => importBundle(deps, f));
    else out.push({ ok: false, name: f.name, error: "RevealNotes opens XNotes notes (.xcanvas, .xnote) and lesson files (.revealnotes)." });
  }
  deps.progress?.(null);
  return out;
}
