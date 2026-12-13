import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

export default defineConfig({
  base: "./",
  // Mesh serialises transactions with Node's Buffer and stream.
  plugins: [react(), nodePolyfills()],
  resolve: {
    // One copy of Mesh, shared by the app and the off-chain library it links to.
    dedupe: ["@meshsdk/core"],
    // The linked library's own dependencies sit outside this folder, so they
    // cannot find the polyfills by name.
    alias: ["buffer", "global", "process"].map((shim) => ({
      find: `vite-plugin-node-polyfills/shims/${shim}`,
      replacement: fileURLToPath(
        new URL(`./node_modules/vite-plugin-node-polyfills/shims/${shim}/dist/index.js`, import.meta.url),
      ),
    })),
  },
  optimizeDeps: { include: ["paydaybond-off-chain", "@meshsdk/core"] },
  // The committed deployment file sits beside this folder.
  server: { fs: { allow: [".."] } },
  build: { target: "es2022", chunkSizeWarningLimit: 6000 },
});
