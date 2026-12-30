/**
 * Decode an XNotes file in a worker, so the page stays responsive. Falls back to the main thread where workers
 * are unavailable (tests, very old browsers). Errors keep their DecodeError code across the worker boundary.
 */
import { decodeDocument } from "../../format/decode";
import { DecodeError, type DecodeErrorCode, type XDocument } from "../../format/types";
import type { DecodeRequest, DecodeResponse } from "./protocol";

interface Waiting {
  resolve: (doc: XDocument) => void;
  reject: (err: Error) => void;
}

let worker: Worker | null = null;
let broken = false;
let seq = 0;
const waiting = new Map<number, Waiting>();

function failAll(message: string): void {
  for (const w of waiting.values()) w.reject(new Error(message));
  waiting.clear();
}

function getWorker(): Worker | null {
  if (worker || broken) return worker;
  if (typeof Worker !== "function") return null;
  try {
    worker = new Worker(new URL("./decode.worker.ts", import.meta.url), { type: "module", name: "revealnotes-decode" });
  } catch {
    broken = true;
    return null;
  }
  worker.onmessage = (e: MessageEvent<DecodeResponse>) => {
    const r = e.data;
    const w = waiting.get(r.id);
    if (!w) return;
    waiting.delete(r.id);
    if (r.ok) w.resolve(r.doc);
    else w.reject(r.code ? new DecodeError(r.code as DecodeErrorCode, r.message) : new Error(r.message));
  };
  worker.onerror = (e) => {
    e.preventDefault();
    worker?.terminate();
    worker = null;
    failAll("The notes file could not be read (the reader stopped unexpectedly). It may be too large for this device.");
  };
  return worker;
}

/** Decode [bytes] (the file's exact contents). The bytes stay usable by the caller. */
export function decodeFile(name: string, bytes: Uint8Array): Promise<XDocument> {
  const w = getWorker();
  if (!w) {
    return new Promise((resolve, reject) => {
      try {
        resolve(decodeDocument(name, bytes));
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }
  const id = ++seq;
  return new Promise<XDocument>((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    w.postMessage({ id, name, bytes } satisfies DecodeRequest);
  });
}
