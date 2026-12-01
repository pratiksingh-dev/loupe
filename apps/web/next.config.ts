import type { NextConfig } from "next";

const config: NextConfig = {
  // Workspace packages ship TypeScript source; let Next compile them.
  transpilePackages: ["@loupe/core"],
};

export default config;
