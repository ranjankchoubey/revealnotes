/** A note from the importer to the studio: "this lesson's steps were just suggested", shown once as a banner. */
const KEY = "revealnotes.suggested";

export function markSuggested(lessonId: string, steps: number): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ id: lessonId, steps }));
  } catch {
    // No session storage: no banner.
  }
}

/** Number of suggested steps if [lessonId] was just imported with suggestions (does not clear the note). */
export function peekSuggested(lessonId: string): number | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { id?: unknown; steps?: unknown } | null;
    return v?.id === lessonId && typeof v.steps === "number" ? v.steps : null;
  } catch {
    return null;
  }
}

export function clearSuggested(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
