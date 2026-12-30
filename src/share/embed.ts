/**
 * A lesson as one self-contained web page (.html) that presents it offline, with no install. The page holds the
 * player (src/app/player) and a versioned envelope around two stable formats: the lesson file JSON
 * (lesson/schema.ts) and the original XNotes file. PDF pages travel as pictures, so the page needs no PDF library.
 *
 * Exported pages live on in people's folders and course sites: a new version may be added here, but an existing
 * one must never change meaning.
 */
import { unzipSync, zipSync, type Zippable } from "fflate";
import { z } from "zod";
import type { DocFormat } from "../format/types";
import type { Lesson } from "../lesson/model";
import { LessonFileError, lessonFromJson, lessonToJson } from "../lesson/schema";

export const EMBED_FORMAT = "revealnotes-player";
export const EMBED_VERSION = 1;
/** id of the <script type="application/json"> holding the envelope. */
export const EMBED_ID = "revealnotes-lesson";
/** id of the <script type="application/json"> with facts a course site can read without running the page. */
export const META_ID = "revealnotes-meta";

/** Where XNotes keeps the PDF behind a note's pages. */
const SOURCE_PDF = "assets/source.pdf";

export interface Embedded {
  readonly lesson: Lesson;
  readonly source: { readonly name: string; readonly format: DocFormat; readonly bytes: Uint8Array };
  /** JPEG pictures of PDF pages, keyed "page:turn". */
  readonly pages: ReadonlyMap<string, Uint8Array>;
  /** Whether speaker notes were kept. */
  readonly notes: boolean;
}

export interface PageMeta {
  title: string;
  steps: number;
  stepTitles: string[];
  exported: string;
  /** JPEG data URL. */
  thumbnail?: string;
}

const EnvelopeZ = z.object({
  format: z.literal(EMBED_FORMAT),
  version: z.literal(EMBED_VERSION),
  app: z.string().optional(),
  exported: z.string().optional(),
  lesson: z.unknown(),
  source: z.object({ name: z.string().min(1), data: z.string() }),
  pages: z.record(z.string().regex(/^\d+:[0-3]$/), z.string()).default({}),
  notes: z.boolean().default(false),
});

// Chunked, so large files do not overflow the argument limit of String.fromCharCode.
export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** The notes file without the PDF behind its pages (the page carries pictures of them instead). */
export function withoutPdf(bytes: Uint8Array): Uint8Array {
  const entries = unzipSync(bytes);
  if (!entries[SOURCE_PDF]) return bytes;
  const keep: Zippable = {};
  for (const [name, data] of Object.entries(entries)) if (name !== SOURCE_PDF) keep[name] = data;
  return zipSync(keep);
}

/** The envelope as JSON text. Speaker notes are dropped unless [embedded.notes]. */
export function writeEmbed(embedded: Embedded, app: string, now = new Date()): string {
  const lesson = embedded.notes ? embedded.lesson : { ...embedded.lesson, steps: embedded.lesson.steps.map((s) => ({ ...s, notes: "" })) };
  return JSON.stringify({
    format: EMBED_FORMAT,
    version: EMBED_VERSION,
    app,
    exported: now.toISOString(),
    lesson: lessonToJson(lesson, app),
    source: { name: embedded.source.name, data: toBase64(withoutPdf(embedded.source.bytes)) },
    pages: Object.fromEntries([...embedded.pages].map(([k, v]) => [k, toBase64(v)])),
    notes: embedded.notes,
  });
}

/** Reads an envelope (parsed JSON). Throws LessonFileError with a readable message when it is not one we know. */
export function readEmbed(value: unknown): Embedded {
  const v = value as { format?: unknown; version?: unknown } | null;
  if (v?.format === EMBED_FORMAT && typeof v.version === "number" && v.version > EMBED_VERSION) {
    throw new LessonFileError("This lesson was saved by a newer RevealNotes. Export it again with this version, or open it in a newer browser copy.");
  }
  const parsed = EnvelopeZ.safeParse(value);
  if (!parsed.success) throw new LessonFileError("This page does not contain a RevealNotes lesson, or it is damaged.");
  const e = parsed.data;
  const { lesson } = lessonFromJson(e.lesson);
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(e.source.data);
  } catch {
    throw new LessonFileError("The notes inside this page are damaged.");
  }
  const pages = new Map<string, Uint8Array>();
  for (const [k, b64] of Object.entries(e.pages)) {
    try {
      pages.set(k, fromBase64(b64));
    } catch {
      // A damaged page picture leaves that page blank.
    }
  }
  return {
    lesson,
    source: { name: e.source.name, format: /\.xnote$/i.test(e.source.name) ? "xnote" : "xcanvas", bytes },
    pages,
    notes: e.notes,
  };
}

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/** JSON that is safe inside <script>: no "<" can end the element or open a comment. */
const scriptJson = (json: string): string => json.replace(/</g, "\\u003c");

/**
 * The page: the player's code and styles inlined, the envelope ([json] from writeEmbed) and [meta]. Its content
 * security policy forbids every network request, so a shared lesson cannot load or send anything.
 */
export function lessonHtml(opts: { json: string; js: string; css: string; meta: PageMeta; icon?: string }): string {
  // Keep inlined code from ending its own element early or opening an HTML comment.
  const js = opts.js.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
  const css = opts.css.replace(/<\/(style)/gi, "<\\/$1");
  const title = escapeHtml(opts.meta.title);
  const description = escapeHtml(`A step-by-step lesson in ${opts.meta.steps} ${opts.meta.steps === 1 ? "step" : "steps"}, made with RevealNotes.`);
  const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="description" content="${description}" />
<meta name="generator" content="RevealNotes" />
<meta property="og:title" content="${title}" />
<title>${title}</title>
${opts.icon ? `<link rel="icon" href="${escapeHtml(opts.icon)}" />\n` : ""}<style>${css}</style>
</head>
<body>
<div id="root"></div>
<noscript>This lesson needs JavaScript to play.</noscript>
<script id="${META_ID}" type="application/json">${scriptJson(JSON.stringify(opts.meta))}</script>
<script id="${EMBED_ID}" type="application/json">${scriptJson(opts.json)}</script>
<script type="module">${js}</script>
</body>
</html>
`;
}
