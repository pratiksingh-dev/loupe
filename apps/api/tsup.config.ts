import { defineConfig } from "tsup";

// Bundle workspace packages into one file so the deploy only needs `node dist/index.js`.
export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22",
  noExternal: [/^@loupe\//],
  clean: true,
});
