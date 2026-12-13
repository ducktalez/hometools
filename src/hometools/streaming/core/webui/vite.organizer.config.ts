import { defineConfig } from "vite";
import { resolve } from "node:path";

/**
 * Media organizer page bundle — separate IIFE build (one entry per build).
 * Runs after the main + channel builds, so emptyOutDir stays false.
 * Manifest read by server_utils/_static.py (get_organizer_bundle_tags).
 */
export default defineConfig({
  root: __dirname,
  build: {
    outDir: resolve(__dirname, "../static"),
    emptyOutDir: false,
    manifest: ".vite/organizer-manifest.json",
    cssCodeSplit: false,
    rollupOptions: {
      input: resolve(__dirname, "src/organizer/main.ts"),
      output: {
        format: "iife",
        entryFileNames: "organizer.[hash].js",
        chunkFileNames: "organizer-chunk.[hash].js",
        assetFileNames: "organizer.[hash][extname]",
      },
    },
  },
});
