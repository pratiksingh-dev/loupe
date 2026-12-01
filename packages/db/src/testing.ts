/**
 * In-process Postgres (PGlite) with all migrations applied — for tests and
 * local dev without Docker. Never imported by production code.
 */
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "./schema.js";
import type { Db } from "./index.js";

const migrationsFolder = fileURLToPath(new URL("../migrations", import.meta.url));

/** In-memory by default; pass a directory to persist (local dev). */
export async function createTestDb(dataDir?: string): Promise<{ db: Db; close: () => Promise<void> }> {
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder });
  return { db: db as unknown as Db, close: () => client.close() };
}
