import { createContext, useContext, useSyncExternalStore } from "react";
import type { StudioSession, StudioState } from "./session";

export const SessionContext = createContext<StudioSession | null>(null);

export function useSession(): StudioSession {
  const s = useContext(SessionContext);
  if (!s) throw new Error("useSession() needs a studio session.");
  return s;
}

/**
 * A part of the studio state; the component re-renders only when that part changes. [select] must return a value
 * from the state (or a primitive), not a new object.
 */
export function useStudio<T>(select: (s: StudioState) => T): T {
  const session = useSession();
  return useSyncExternalStore(session.subscribe, () => select(session.getState()));
}
