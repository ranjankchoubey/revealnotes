/**
 * What fingers do on a touch screen. Once a stylus touches the screen ("auto"), fingers only move the page in the
 * Studio (pan, pinch) and only tap through the steps when presenting, so a resting palm never selects or draws.
 * Remembered on this device. The choice can be fixed either way ("navigate" or "tool").
 */
import { useSyncExternalStore } from "react";

export type FingerMode = "auto" | "navigate" | "tool";

const SEEN_KEY = "revealnotes.stylus-seen";
const MODE_KEY = "revealnotes.fingers";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked (e.g. a page opened from a file): it lasts for this visit.
  }
}

let seen = read(SEEN_KEY) === "1";
let mode: FingerMode = ((m) => (m === "navigate" || m === "tool" ? m : "auto"))(read(MODE_KEY));
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

/** A stylus was used: remember it. */
export function noteStylus(): void {
  if (seen) return;
  seen = true;
  write(SEEN_KEY, "1");
  emit();
}

/** Whether fingers should only move the page (pan, pinch, tap through steps). */
export function fingersNavigate(): boolean {
  return mode === "navigate" || (mode === "auto" && seen);
}

export function stylusSeen(): boolean {
  return seen;
}

export function setFingerMode(next: FingerMode): void {
  if (next === mode) return;
  mode = next;
  write(MODE_KEY, next);
  emit();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** [fingersNavigate], kept current. */
export function useFingersNavigate(): boolean {
  return useSyncExternalStore(subscribe, fingersNavigate);
}
