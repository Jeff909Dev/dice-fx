import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const uiRoot = fileURLToPath(new URL(".", import.meta.url));
const sharedDir = fileURLToPath(new URL("../shared", import.meta.url));
const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  // The engine serves ui/dist from the bundle root, so every asset URL is relative.
  base: "./",
  plugins: [react(), tailwindcss()],
  define: { __DFX_VERSION__: JSON.stringify(version) },
  resolve: {
    alias: {
      "@shared": sharedDir,
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    fs: { allow: [uiRoot, sharedDir] },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // The plugin has no network: fonts and assets ship as files next to index.html.
    assetsInlineLimit: 0,
  },
  test: {
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "scripts/**/*.test.mjs"],
    environment: "node",
  },
});
