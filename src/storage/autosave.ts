/**
 * Saves the latest value a moment after the last change, one write at a time. A failed write keeps the value so
 * the next change, flush() or retry() tries again; nothing is silently lost.
 */
export type SaveState = "saved" | "pending" | "saving" | "error";

export class Autosaver<T> {
  private latest: { value: T } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private readonly listeners = new Set<() => void>();
  private current: SaveState = "saved";
  private lastError: unknown = null;

  constructor(
    private readonly write: (value: T) => Promise<void>,
    private readonly delayMs = 700,
  ) {}

  get state(): SaveState {
    return this.current;
  }

  /** Why the last write failed (state "error"). */
  get error(): unknown {
    return this.lastError;
  }

  /** Call [fn] whenever the state changes. Returns the unsubscribe function. */
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Save [value] after a quiet moment; a newer value replaces an older unsaved one. */
  schedule(value: T): void {
    this.latest = { value };
    this.setState("pending");
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delayMs);
  }

  /** Write the pending value now, after any write in progress. Resolves when everything scheduled is written. */
  async flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    while (this.running) await this.running;
    const next = this.latest;
    if (!next) return;
    this.latest = null;
    this.setState("saving");
    this.running = this.write(next.value).then(
      () => {
        this.lastError = null;
        this.setState(this.latest ? "pending" : "saved");
      },
      (e: unknown) => {
        this.lastError = e;
        this.latest ??= next;
        this.setState("error");
      },
    );
    try {
      await this.running;
    } finally {
      this.running = null;
    }
    // Changes made during the write are written next.
    if (this.latest && this.current === "pending") await this.flush();
  }

  /** Try the failed write again. */
  retry(): Promise<void> {
    return this.flush();
  }

  /** True while something is not yet written (warn before closing the page). */
  get dirty(): boolean {
    return this.latest !== null || this.running !== null;
  }

  private setState(s: SaveState): void {
    if (s === this.current) return;
    this.current = s;
    for (const fn of this.listeners) fn();
  }
}
