/** A random, URL-safe identifier with a readable prefix, e.g. "step_3f9c2a1b7d4e". */
export function newId<P extends string>(prefix: P): `${P}_${string}` {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return `${prefix}_${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}
