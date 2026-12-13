import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type ProxyOptions } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

/**
 * Koios does not let a web page read its replies, so this server fetches them.
 * It also adds the optional token here, which keeps it out of the browser.
 */
function koiosProxy(token: string): Record<string, ProxyOptions> {
  return {
    "/koios": {
      target: "https://preprod.koios.rest",
      changeOrigin: true,
      rewrite: (path) => path.replace(/^\/koios/, ""),
      configure: (proxy) =>
        proxy.on("proxyReq", (request) => {
          // Mesh always sends a token, "undefined" when it has none. Koios refuses that.
          request.removeHeader("authorization");
          if (token) request.setHeader("authorization", `Bearer ${token}`);
        }),
    },
  };
}

export default defineConfig(({ mode }) => {
  const proxy = koiosProxy((loadEnv(mode, process.cwd(), "").KOIOS_TOKEN ?? "").trim());
  return {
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
  server: { fs: { allow: [".."] }, proxy },
  preview: { proxy },
  build: { target: "es2022", chunkSizeWarningLimit: 6000 },
  };
});
