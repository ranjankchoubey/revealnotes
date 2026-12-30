import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Autosaver } from "./autosave";

describe("Autosaver", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("writes only the latest value, once, after a quiet moment", async () => {
    const writes: number[] = [];
    const saver = new Autosaver<number>((v) => {
      writes.push(v);
      return Promise.resolve();
    }, 500);
    saver.schedule(1);
    saver.schedule(2);
    saver.schedule(3);
    expect(saver.state).toBe("pending");
    expect(saver.dirty).toBe(true);
    await vi.advanceTimersByTimeAsync(499);
    expect(writes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(writes).toEqual([3]);
    expect(saver.state).toBe("saved");
    expect(saver.dirty).toBe(false);
  });

  it("writes changes made during a write right after it, never two at once", async () => {
    const writes: number[] = [];
    let active = 0;
    let release: () => void = () => {};
    const saver = new Autosaver<number>(async (v) => {
      active++;
      expect(active).toBe(1);
      await new Promise<void>((r) => (release = r));
      writes.push(v);
      active--;
    }, 100);
    saver.schedule(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(saver.state).toBe("saving");
    saver.schedule(2);
    const flushed = saver.flush();
    release();
    await vi.advanceTimersByTimeAsync(0);
    release();
    await flushed;
    expect(writes).toEqual([1, 2]);
    expect(saver.state).toBe("saved");
  });

  it("keeps a failed value, reports the error, and retries", async () => {
    let fail = true;
    const writes: string[] = [];
    const saver = new Autosaver<string>((v) => {
      if (fail) return Promise.reject(new Error("disk full"));
      writes.push(v);
      return Promise.resolve();
    }, 10);
    const states: string[] = [];
    saver.subscribe(() => states.push(saver.state));
    saver.schedule("a");
    await vi.advanceTimersByTimeAsync(10);
    expect(saver.state).toBe("error");
    expect((saver.error as Error).message).toBe("disk full");
    expect(saver.dirty).toBe(true);
    fail = false;
    await saver.retry();
    expect(writes).toEqual(["a"]);
    expect(states).toEqual(["pending", "saving", "error", "saving", "saved"]);
  });
});
