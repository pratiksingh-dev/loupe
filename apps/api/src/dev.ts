/**
 * Local development entrypoint (`pnpm dev`), never bundled for production.
 * - DATABASE_URL set  → real Postgres
 * - otherwise         → embedded Postgres persisted in .data/pglite (no Docker needed)
 * - LOUPE_DEV_SEED=true → creates a sample account (see dev-seed.ts) with a connected Figma file
 */
import { createDb } from "@loupe/db";
import { createTestDb } from "@loupe/db/testing";
import { seedDevData } from "./dev-seed.js";
import { startServer } from "./server.js";

const env = process.env;
env.ENCRYPTION_KEY ??= "local-dev-encryption-key-not-secret";
env.BETTER_AUTH_SECRET ??= "local-dev-auth-secret-not-secret-0123456789";
env.WEB_URL ??= "http://localhost:3100";
env.CORS_ORIGINS ??= env.WEB_URL;
env.LOUPE_DEV_EMAIL ??= "true"; // verification codes print to this terminal

const conn = env.DATABASE_URL ? createDb() : await createTestDb(env.PGLITE_DIR ?? ".data/pglite");
if (env.LOUPE_DEV_SEED === "true") await seedDevData(conn.db);

await startServer({ db: conn.db, closeDb: conn.close });
