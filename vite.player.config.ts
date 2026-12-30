/**
 * The player inside exported lesson pages (src/app/player): one script and one stylesheet with everything inlined,
 * built into dist/player/. The studio fetches both at export time and writes them into the page (share/embed.ts).
 */
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [react()],
  publicDir: false,
  build: {
    outDir: "dist/player",
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
    cssCodeSplit: false,
    modulePreload: false,
    // Exported pages may not load anything (their content security policy forbids it), so inline every asset.
    assetsInlineLimit: () => true,
    rolldownOptions: {
      input: "src/app/player/main.tsx",
      output: { codeSplitting: false, entryFileNames: "player.js", assetFileNames: "player[extname]" },
    },
  },
});
