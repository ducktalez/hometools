import { defineConfig } from "vite";
import { resolve } from "node:path";

/**
 * Channel (TV) page bundle — separate build because IIFE output allows only
 * one entry per build. Runs after the main build (`npm run build`), so
 * emptyOutDir stays false. Manifest read by server_utils/_static.py
 * (get_channel_bundle_tags).
 */
export default defineConfig({
  root: __dirname,
  build: {
    outDir: resolve(__dirname, "../static"),
    emptyOutDir: false,
    manifest: ".vite/channel-manifest.json",
    cssCodeSplit: false,
    rollupOptions: {
      input: resolve(__dirname, "src/channel/main.ts"),
      output: {
        format: "iife",
        entryFileNames: "channel.[hash].js",
        chunkFileNames: "channel-chunk.[hash].js",
        assetFileNames: "channel.[hash][extname]",
      },
    },
  },
});
