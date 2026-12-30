/**
 * The lesson as one web page (.html) that presents it in any browser, offline: the player (built separately, see
 * vite.player.config.ts) inlined with the lesson, its notes file and pictures of any PDF pages (share/embed.ts).
 */
import type { XDocument } from "../../format/types";
import { stepLabel, type Lesson } from "../../lesson/model";
import { openPdfPages } from "../../render/pdf";
import { lessonHtml, toBase64, writeEmbed } from "../../share/embed";
import type { StoredSource } from "../../storage/library";
import { createStillCanvas, encodeCanvas, release } from "../still";
import { APP_NAME } from "../version";

/** Width of PDF page pictures, px: sharp on a full-HD screen, with room to zoom a little. */
const PAGE_PX = 1600;
const PAGE_QUALITY = 0.82;

const ICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#16171c"/>' +
      '<path d="M112 176c40-28 80 24 120 0s80-28 120 0 40 8 48 4" fill="none" stroke="#ffb547" stroke-width="30" stroke-linecap="round"/>' +
      '<path d="M112 264c40-28 80 24 120 0s80-28 120 0 40 8 48 4" fill="none" stroke="#4da3ff" stroke-width="30" stroke-linecap="round" opacity=".75"/></svg>',
  );

let player: Promise<{ js: string; css: string }> | null = null;

/** The player's script and styles, fetched once from next to the app. */
function loadPlayer(): Promise<{ js: string; css: string }> {
  const get = async (name: string) => {
    const res = await fetch(new URL(`player/${name}`, document.baseURI), { cache: "no-cache" });
    if (!res.ok) throw new Error(`The lesson player is missing from this copy of RevealNotes (${name}: ${res.status}).`);
    return res.text();
  };
  player ??= Promise.all([get("player.js"), get("player.css")]).then(([js, css]) => ({ js, css }));
  player.catch(() => (player = null));
  return player;
}

/** JPEG pictures of the PDF pages behind the note's pages, keyed "page:turn". */
async function pagePictures(doc: XDocument, signal?: AbortSignal, onProgress?: (done: number, total: number) => void): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  const wanted = new Map<string, { page: number; turn: number }>();
  for (const pg of doc.pages ?? []) if (pg.pdfPage !== null) wanted.set(`${pg.pdfPage}:${pg.pdfTurn}`, { page: pg.pdfPage, turn: pg.pdfTurn });
  if (!wanted.size || !doc.pdfBytes) return out;
  const pdf = await openPdfPages(doc, () => {});
  if (!pdf) return out;
  try {
    let done = 0;
    for (const [key, { page, turn }] of wanted) {
      signal?.throwIfAborted();
      onProgress?.(done++, wanted.size);
      const pic = await pdf.render(page, turn, PAGE_PX);
      try {
        const surface = createStillCanvas(pic.width, pic.height);
        if (!surface) throw new Error("This browser cannot draw the note's pages.");
        surface.ctx.drawImage(pic, 0, 0);
        const blob = await encodeCanvas(surface.canvas, "image/jpeg", PAGE_QUALITY);
        release(surface.canvas);
        if (blob) out.set(key, new Uint8Array(await blob.arrayBuffer()));
      } finally {
        release(pic);
      }
    }
  } finally {
    await pdf.close();
  }
  return out;
}

async function dataUrl(blob: Blob): Promise<string> {
  return `data:${blob.type || "image/jpeg"};base64,${toBase64(new Uint8Array(await blob.arrayBuffer()))}`;
}

/** The page's HTML. [onProgress] reports PDF pages turned into pictures. */
export async function buildWebPage(
  lesson: Lesson,
  doc: XDocument,
  source: StoredSource,
  { thumbnail, signal, onProgress }: { thumbnail?: Blob | null; signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<string> {
  const [code, pages] = await Promise.all([loadPlayer(), pagePictures(doc, signal, onProgress)]);
  signal?.throwIfAborted();
  const json = writeEmbed({ lesson, source, pages, notes: false }, APP_NAME);
  return lessonHtml({
    json,
    js: code.js,
    css: code.css,
    icon: ICON,
    meta: {
      title: lesson.title,
      steps: lesson.steps.length,
      stepTitles: lesson.steps.map((s, i) => stepLabel(s, i)),
      exported: new Date().toISOString(),
      thumbnail: thumbnail ? await dataUrl(thumbnail) : undefined,
    },
  });
}

/** Rough size of the page (bytes) before making it, for the export dialog. */
export function estimateWebPage(source: StoredSource, doc: XDocument): number {
  const pdfPages = new Set((doc.pages ?? []).filter((p) => p.pdfPage !== null).map((p) => `${p.pdfPage}:${p.pdfTurn}`)).size;
  const notes = source.bytes.length - (doc.pdfBytes?.length ?? 0);
  return 420_000 + Math.ceil(notes * 1.37) + pdfPages * 190_000;
}
