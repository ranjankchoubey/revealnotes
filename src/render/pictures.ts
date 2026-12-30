/**
 * PDF pages carried as JPEG or WebP pictures (exported lesson pages), standing in for the PDF itself. Pictures are
 * decoded when a page first shows and dropped, least recently used first, beyond a pixel budget.
 */
import type { PageSource, PageSourceOpener } from "./assets";

type Picture = ImageBitmap;

const PIXEL_BUDGET = 40e6;

/** WebP files start "RIFF", then the size, then "WEBP". */
const isWebp = (b: Uint8Array): boolean =>
  b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;

async function decode(bytes: Uint8Array): Promise<Picture> {
  return createImageBitmap(new Blob([bytes as BlobPart], { type: isWebp(bytes) ? "image/webp" : "image/jpeg" }));
}

/** A PageSourceOpener over pictures keyed "page:turn". */
export function picturePages(pictures: ReadonlyMap<string, Uint8Array>): PageSourceOpener {
  return (_doc, onReady) => {
    if (!pictures.size) return Promise.resolve(null);
    const ready = new Map<string, { pic: Picture; used: number }>();
    const loading = new Set<string>();
    let tick = 0;
    let closed = false;

    const evict = () => {
      let total = 0;
      for (const r of ready.values()) total += r.pic.width * r.pic.height;
      for (const [key, r] of [...ready].sort((a, b) => a[1].used - b[1].used)) {
        if (total <= PIXEL_BUDGET || ready.size <= 1) break;
        total -= r.pic.width * r.pic.height;
        r.pic.close();
        ready.delete(key);
      }
    };

    const source: PageSource = {
      page(page, turn) {
        const key = `${page}:${turn}`;
        const have = ready.get(key);
        if (have) {
          have.used = ++tick;
          return have.pic;
        }
        const bytes = pictures.get(key);
        if (bytes && !loading.has(key) && !closed) {
          loading.add(key);
          decode(bytes).then(
            (pic) => {
              loading.delete(key);
              if (closed) return pic.close();
              ready.set(key, { pic, used: ++tick });
              evict();
              onReady(page);
            },
            () => loading.delete(key), // a damaged picture leaves the page blank
          );
        }
        return null;
      },
      async render(page, turn) {
        const bytes = pictures.get(`${page}:${turn}`);
        if (!bytes) throw new Error(`No picture of page ${page + 1}.`);
        return decode(bytes);
      },
      close() {
        closed = true;
        for (const r of ready.values()) r.pic.close();
        ready.clear();
      },
    };
    return Promise.resolve(source);
  };
}
