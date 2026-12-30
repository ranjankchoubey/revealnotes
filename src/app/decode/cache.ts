/**
 * Decoded documents shared between screens, so going from the studio to the presenter and back does not decode
 * the same notes again. Keeps the two most recent.
 */
import type { XDocument } from "../../format/types";
import type { StoredSource } from "../../storage/library";
import { decodeFile } from "./client";

interface Entry {
  lessonId: string;
  name: string;
  size: number;
  doc: Promise<XDocument>;
}

const entries: Entry[] = [];
const KEEP = 2;

/** The document of lesson [lessonId], decoded from [source] unless a decode of the same file is at hand. */
export function documentFor(lessonId: string, source: StoredSource): Promise<XDocument> {
  const i = entries.findIndex((e) => e.lessonId === lessonId && e.name === source.name && e.size === source.bytes.length);
  if (i >= 0) {
    const [hit] = entries.splice(i, 1);
    entries.unshift(hit);
    return hit.doc;
  }
  const doc = decodeFile(source.name, source.bytes);
  const entry: Entry = { lessonId, name: source.name, size: source.bytes.length, doc };
  entries.unshift(entry);
  entries.length = Math.min(entries.length, KEEP);
  // A failed decode is not kept: the next attempt tries again.
  doc.catch(() => {
    const at = entries.indexOf(entry);
    if (at >= 0) entries.splice(at, 1);
  });
  return doc;
}

/** Remember an already decoded document (after replacing a lesson's notes file). */
export function rememberDocument(lessonId: string, source: StoredSource, doc: XDocument): void {
  forgetDocument(lessonId);
  entries.unshift({ lessonId, name: source.name, size: source.bytes.length, doc: Promise.resolve(doc) });
  entries.length = Math.min(entries.length, KEEP);
}

export function forgetDocument(lessonId: string): void {
  for (let i = entries.length - 1; i >= 0; i--) if (entries[i].lessonId === lessonId) entries.splice(i, 1);
}
