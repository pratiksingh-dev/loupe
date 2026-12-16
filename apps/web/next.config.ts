import type { NextConfig } from "next";

const API_URL = (process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").replace(/\/$/, "");

const config: NextConfig = {
  // Workspace packages ship TypeScript source; let Next compile them.
  transpilePackages: ["@loupe/core"],
  // The Figma plugin's files, zipped on download (see app/loupe-figma-plugin.zip).
  outputFileTracingIncludes: { "/loupe-figma-plugin.zip": ["./figma-plugin/**"] },
  // CSV uploads (funnel numbers, research notes) go through server actions.
  experimental: { serverActions: { bodySizeLimit: "10mb" } },
  images: { remotePatterns: [{ protocol: "https", hostname: "**.figma.com" }, { protocol: "https", hostname: "**.amazonaws.com" }] },
  async rewrites() {
    // Sign-in runs on the API but is served from this origin, so session cookies are first-party.
    return [
      { source: "/api/auth/:path*", destination: `${API_URL}/api/auth/:path*` },
      // Presence and "someone changed this" polling, same-origin so the session cookie goes along.
      { source: "/api/live", destination: `${API_URL}/v1/live` },
    ];
  },
  async redirects() {
    return [{ source: "/figma", destination: "/files", permanent: false }];
  },
};

export default config;
