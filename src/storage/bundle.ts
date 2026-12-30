/**
 * A .revealnotes file: one lesson and the XNotes document it was made from, in a ZIP. It moves a lesson between
 * devices or people in one piece; the document inside is the original file, byte for byte.
 *
 *   lesson.json             the lesson (lesson/schema.ts)
 *   source/<file name>      the .xcanvas or .xnote
 */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { isNoteFileName } from "../format/decode";
import type { Lesson } from "../lesson/model";
import { LessonFileError, lessonFromJson, lessonToJson } from "../lesson/schema";
import type { StoredSource } from "./library";

export const BUNDLE_EXTENSION = ".revealnotes";
export const BUNDLE_MIME = "application/vnd.revealnotes+zip";

const LESSON_ENTRY = "lesson.json";
const SOURCE_DIR = "source/";
/** Larger bundles are refused before unzipping. */
const MAX_BUNDLE_BYTES = 512 * 1024 * 1024;

/** A lesson title made safe as a file name (without extension). */
export function fileStem(title: string): string {
  const safe = title
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
  return safe || "lesson";
}

/** File name for a lesson's bundle: its title made safe for file systems. */
export const bundleFileName = (lesson: Lesson): string => `${fileStem(lesson.title)}${BUNDLE_EXTENSION}`;

export function writeBundle(lesson: Lesson, source: StoredSource, app?: string): Uint8Array {
  const json = strToU8(JSON.stringify(lessonToJson(lesson, app), null, 1));
  return zipSync({
    [LESSON_ENTRY]: [json, { level: 6 }],
    // XNotes files are already compressed.
    [`${SOURCE_DIR}${baseName(source.name)}`]: [source.bytes, { level: 0 }],
  });
}

export function readBundle(bytes: Uint8Array): { lesson: Lesson; source: StoredSource; warnings: string[] } {
  if (bytes.length > MAX_BUNDLE_BYTES) throw new LessonFileError("This lesson file is too large to open.");
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes, {
      filter: (f) => f.name === LESSON_ENTRY || (f.name.startsWith(SOURCE_DIR) && isNoteFileName(f.name)),
    });
  } catch {
    throw new LessonFileError("This is not a RevealNotes lesson file.");
  }
  const json = entries[LESSON_ENTRY];
  if (!json) throw new LessonFileError("This is not a RevealNotes lesson file (it has no lesson.json).");
  let value: unknown;
  try {
    value = JSON.parse(strFromU8(json));
  } catch {
    throw new LessonFileError("This lesson file is damaged (lesson.json is not valid JSON).");
  }
  const { lesson, warnings } = lessonFromJson(value);
  const sources = Object.keys(entries).filter((n) => n.startsWith(SOURCE_DIR));
  if (sources.length !== 1) throw new LessonFileError("This lesson file is damaged (its notes file is missing).");
  const name = baseName(sources[0]);
  const format = /\.xnote$/i.test(name) ? "xnote" : "xcanvas";
  return { lesson, source: { name, format, bytes: entries[sources[0]] }, warnings };
}

const baseName = (path: string): string => path.replace(/^.*[\\/]/, "");
