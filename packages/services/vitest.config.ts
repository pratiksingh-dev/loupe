import { defineConfig } from "vitest/config";

// These tests run a real (embedded) Postgres and hash passwords — give them room on slow CI runners.
export default defineConfig({ test: { testTimeout: 30_000, hookTimeout: 30_000 } });
