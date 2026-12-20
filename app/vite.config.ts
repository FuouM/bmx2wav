import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";
import { soulwindow } from "soulwindow/vite";
import { SOULWINDOW_OPTIONS } from "./src/soulwindow-options.ts";

// BASE lets the GitHub Pages build live under /<repo>/.
export default defineConfig({
  base: process.env.BASE ?? "./",
  plugins: [solid(), soulwindow(SOULWINDOW_OPTIONS)],
  // The archive worker loads libarchive with a dynamic import, which needs module workers.
  worker: { format: "es" },
  build: {
    target: "es2022",
    outDir: "dist",
    // The Ogg encoder (wasm inlined) is one ~600 kB chunk, loaded only when Ogg is written.
    chunkSizeWarningLimit: 1024,
  },
});
