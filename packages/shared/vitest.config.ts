import { defineConfig } from "vitest/config";

export default defineConfig({
  // Inline (empty) PostCSS config prevents Vite from walking up the directory
  // tree (OneDrive) looking for a postcss config, which fails in this workspace.
  css: { postcss: { plugins: [] } },
  test: {
    include: ["src/**/*.test.ts"],
  },
});
