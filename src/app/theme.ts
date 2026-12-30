/** Light/dark theme for the app chrome. The choice is remembered per browser; "system" follows the OS. */
import { useSyncExternalStore } from "react";

export type ThemePref = "system" | "light" | "dark";
export type Theme = "light" | "dark";

const KEY = "revealnotes.theme";
const media = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
const listeners = new Set<() => void>();

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

let pref: ThemePref = readPref();

export const resolveTheme = (p: ThemePref): Theme => (p === "system" ? (media?.matches ? "dark" : "light") : p);

function apply(): void {
  const theme = resolveTheme(pref);
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#16171c" : "#f3f2ee");
  for (const fn of listeners) fn();
}

export function initTheme(): void {
  apply();
  media?.addEventListener("change", () => {
    if (pref === "system") apply();
  });
}

export function setThemePref(next: ThemePref): void {
  pref = next;
  try {
    if (next === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {
    // Storage blocked: the choice lasts for this visit.
  }
  apply();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

const snapshot = () => `${pref}:${resolveTheme(pref)}`;

export function useTheme(): { pref: ThemePref; theme: Theme } {
  const [p, t] = useSyncExternalStore(subscribe, snapshot).split(":") as [ThemePref, Theme];
  return { pref: p, theme: t };
}
