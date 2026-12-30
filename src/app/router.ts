/**
 * Hash routes, so the app works from any static folder (and from file://) without server rewrites:
 *   #/                         library
 *   #/lesson/<id>              studio
 *   #/lesson/<id>/present?step=N  presenter (N = steps revealed when it opens)
 */
import { useSyncExternalStore } from "react";

export type Route =
  | { page: "library" }
  | { page: "studio"; id: string }
  | { page: "present"; id: string; step: number | null };

export function parseHash(hash: string): Route {
  const [path, query = ""] = hash.replace(/^#/, "").split("?");
  const parts = path.split("/").filter(Boolean).map(safeDecode);
  if (parts[0] === "lesson" && parts[1]) {
    if (parts[2] === "present") {
      const n = Number(new URLSearchParams(query).get("step"));
      return { page: "present", id: parts[1], step: Number.isInteger(n) && n >= 0 && query.includes("step=") ? n : null };
    }
    return { page: "studio", id: parts[1] };
  }
  return { page: "library" };
}

export function routeHash(route: Route): string {
  switch (route.page) {
    case "library":
      return "#/";
    case "studio":
      return `#/lesson/${encodeURIComponent(route.id)}`;
    case "present":
      return `#/lesson/${encodeURIComponent(route.id)}/present${route.step === null ? "" : `?step=${route.step}`}`;
  }
}

export function navigate(route: Route, opts: { replace?: boolean } = {}): void {
  const hash = routeHash(route);
  if (location.hash === hash) return;
  if (opts.replace) {
    history.replaceState(history.state, "", hash);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  } else {
    location.hash = hash;
  }
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const subscribe = (fn: () => void) => {
  window.addEventListener("hashchange", fn);
  return () => window.removeEventListener("hashchange", fn);
};

const getHash = () => location.hash;

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, getHash);
  return parseHash(hash);
}
