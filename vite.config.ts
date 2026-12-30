/// <reference types="vitest/config" />
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { build, defineConfig, type Plugin } from "vite";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };
const PLAYER_CONFIG = fileURLToPath(new URL("./vite.player.config.ts", import.meta.url));
const SW_SOURCE = new URL("./src/app/pwa/sw.js", import.meta.url);
const PUBLIC_DIR = new URL("./public/", import.meta.url);
/** Written by the player's build (vite.player.config.ts), after this one. */
const PLAYER_FILES = ["player/player.js", "player/player.css"];

/** The exported-page player as { file name → text }, built in memory. */
async function buildPlayer(): Promise<Map<string, string>> {
  const result = await build({ configFile: PLAYER_CONFIG, logLevel: "warn", build: { write: false } });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
  return new Map(
    outputs.map((o) => [o.fileName, o.type === "chunk" ? o.code : typeof o.source === "string" ? o.source : new TextDecoder().decode(o.source)]),
  );
}

/**
 * During development, serves /player/player.js and /player/player.css (production builds write them to dist/player)
 * so exporting a lesson page works under `npm run dev` too. Built on first request, rebuilt after any change.
 */
function devPlayer(): Plugin {
  let player: Promise<Map<string, string>> | null = null;
  return {
    name: "revealnotes:dev-player",
    apply: "serve",
    configureServer(server) {
      server.watcher.on("change", () => (player = null));
      server.middlewares.use((req, res, next) => {
        const name = /^\/player\/(player\.(?:js|css))(?:\?.*)?$/.exec(req.url ?? "")?.[1];
        if (!name) return next();
        player ??= buildPlayer().catch((e: unknown) => {
          player = null;
          throw e;
        });
        player.then(
          (files) => {
            const body = files.get(name);
            res.statusCode = body === undefined ? 404 : 200;
            res.setHeader("Content-Type", `${name.endsWith(".js") ? "text/javascript" : "text/css"}; charset=utf-8`);
            res.setHeader("Cache-Control", "no-store");
            res.end(body ?? "");
          },
          (e: unknown) => {
            res.statusCode = 500;
            res.end(e instanceof Error ? e.message : String(e));
          },
        );
      });
    },
  };
}

/**
 * The service worker, sw.js: src/app/pwa/sw.js with this build's files to keep on the device for offline use, and a
 * build id that changes with them, so a deploy installs a new worker and it drops the last deploy's files.
 */
function serviceWorker(): Plugin {
  return {
    name: "revealnotes:service-worker",
    apply: "build",
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle).filter((f) => !f.endsWith(".map") && f !== "index.html");
      const files = ["./", ...built, ...readdirSync(PUBLIC_DIR), ...PLAYER_FILES];
      const id = createHash("sha256").update(`${version}\n${built.sort().join("\n")}`).digest("hex").slice(0, 12);
      const source = readFileSync(SW_SOURCE, "utf8")
        .replace('"__BUILD__"', JSON.stringify(id))
        .replace('"__FILES__"', JSON.stringify(files));
      if (source.includes("__BUILD__") || source.includes("__FILES__")) this.error("sw.js: a placeholder was not filled in.");
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

export default defineConfig({
  // Relative asset URLs, so the build works from any sub-path (GitHub Pages project sites).
  base: "./",
  plugins: [react(), devPlayer(), serviceWorker()],
  define: { "import.meta.env.APP_VERSION": JSON.stringify(version) },
  worker: { format: "es" },
  // archive/ holds the first version (its own pages and packages): the dev server neither scans nor watches it.
  optimizeDeps: { entries: ["index.html"] },
  server: { watch: { ignored: ["**/archive/**"] } },
  build: {
    target: "es2022",
    sourcemap: true,
  },
  test: {
    projects: [
      // Pure logic (*.test.ts) runs in Node: fast, and it proves those modules do not touch the DOM.
      { extends: true, test: { name: "unit", environment: "node", include: ["src/**/*.test.ts"] } },
      // Components and hooks (*.test.tsx) run in jsdom.
      {
        extends: true,
        test: {
          name: "dom",
          environment: "jsdom",
          include: ["src/**/*.test.tsx"],
          setupFiles: ["./src/test/setup.ts"],
        },
      },
    ],
  },
});
