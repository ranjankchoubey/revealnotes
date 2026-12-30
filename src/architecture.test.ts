/**
 * Keeps the layers honest: each folder under src/ may import only the layers listed for it, the engine never
 * imports React, and test-only packages never reach shipped code. See docs/ARCHITECTURE.md.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, test } from "vitest";

const SRC = dirname(fileURLToPath(import.meta.url));

/** Which layers each layer may import (besides itself). */
const LAYERS: Record<string, readonly string[]> = {
  core: [],
  ink: ["core"],
  format: ["core", "ink"],
  lesson: ["core", "format"],
  scene: ["core", "ink", "format", "lesson"],
  render: ["core", "ink", "format", "lesson", "scene"],
  storage: ["core", "format", "lesson"],
  share: ["core", "format", "lesson"],
  app: ["core", "ink", "format", "lesson", "scene", "render", "storage", "share"],
};

/** npm packages shipped code may use, by layer. */
const PACKAGES: Record<string, readonly string[]> = {
  core: [],
  ink: [],
  format: ["fflate"],
  lesson: ["zod"],
  scene: [],
  render: ["pdfjs-dist"],
  storage: ["fflate", "zod"],
  share: ["fflate", "zod"],
  app: ["react", "react-dom", "@floating-ui/react", "fflate", "zod", "pdfjs-dist"],
};

/** Extra packages tests may use (pdf.js reads back the PDFs the share layer writes). */
const TEST_PACKAGES = ["vitest", "fake-indexeddb", "@testing-library/react", "@testing-library/dom", "typescript", "pdfjs-dist", "node:*"];

const isTest = (file: string) => /\.test\.tsx?$/.test(file) || /(^|\/)testing\.ts$/.test(file) || file.startsWith("test/");

/** "react-dom/client" → "react-dom", "@floating-ui/react" stays, "x?url" → "x". */
function packageOf(spec: string): string {
  const bare = spec.split("?")[0];
  if (bare.startsWith("node:")) return "node:*";
  const parts = bare.split("/");
  return bare.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === "fixtures" ? [] : sourceFiles(path);
    return /\.tsx?$/.test(e.name) && !e.name.endsWith(".d.ts") ? [path] : [];
  });
}

interface Edge {
  from: string;
  layer: string;
  spec: string;
}

/** Every import of every file: static, dynamic and re-exports (comments are ignored). */
function edges(): Edge[] {
  return sourceFiles(SRC).flatMap((path) => {
    const from = relative(SRC, path).split(sep).join("/");
    const layer = from.includes("/") ? from.split("/")[0] : "app"; // main.tsx and friends start the app
    const { importedFiles } = ts.preProcessFile(readFileSync(path, "utf8"), true, true);
    return importedFiles.map((f) => ({ from, layer, spec: f.fileName }));
  });
}

const all = edges();

describe("architecture", () => {
  test("every folder under src/ is a known layer", () => {
    const layers = new Set(all.filter((e) => e.from.includes("/")).map((e) => e.layer));
    for (const l of layers) expect(Object.keys(LAYERS).concat("test"), `unknown layer ${l}`).toContain(l);
  });

  test("layers import only the layers below them", () => {
    const bad: string[] = [];
    for (const e of all) {
      if (!e.spec.startsWith(".") || e.layer === "test") continue;
      const target = relative(SRC, resolve(SRC, dirname(e.from), e.spec)).split(sep).join("/");
      if (target.startsWith("..")) {
        bad.push(`${e.from} → ${e.spec} (outside src/)`);
        continue;
      }
      const to = target.includes("/") ? target.split("/")[0] : "app";
      if (to === e.layer) continue;
      if (to === "test" && isTest(e.from)) continue;
      if (!LAYERS[e.layer]?.includes(to)) bad.push(`${e.from} → ${e.spec} (${e.layer} may not use ${to})`);
    }
    expect(bad).toEqual([]);
  });

  test("shipped code uses only its layer's packages, and never test tools", () => {
    const bad: string[] = [];
    for (const e of all) {
      if (e.spec.startsWith(".") || e.layer === "test") continue;
      const pkg = packageOf(e.spec);
      const allowed = [...(PACKAGES[e.layer] ?? []), ...(isTest(e.from) ? TEST_PACKAGES : [])];
      if (!allowed.includes(pkg)) bad.push(`${e.from} → ${e.spec}`);
    }
    expect(bad).toEqual([]);
  });
});
