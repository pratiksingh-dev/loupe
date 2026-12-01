/**
 * Local development entrypoint (`pnpm dev`), never bundled for production.
 * - DATABASE_URL set  → real Postgres
 * - otherwise         → embedded Postgres persisted in .data/pglite (no Docker needed)
 * - LOUPE_DEV_SEED=true → inserts a sample connected Figma file with flows, for UI work
 */
import { createDb } from "@loupe/db";
import { createTestDb } from "@loupe/db/testing";
import { seedDevData } from "./dev-seed.js";
import { startServer } from "./server.js";

process.env.LOUPE_DEV_OPEN ??= "true";
process.env.ENCRYPTION_KEY ??= "local-dev-encryption-key-not-secret";

const conn = process.env.DATABASE_URL ? createDb() : await createTestDb(process.env.PGLITE_DIR ?? ".data/pglite");
if (process.env.LOUPE_DEV_SEED === "true") await seedDevData(conn.db, process.env.ENCRYPTION_KEY);

await startServer({ db: conn.db, closeDb: conn.close });
