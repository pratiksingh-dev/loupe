/** Production entrypoint (bundled by tsup). */
import path from "node:path";
import { createDb, runMigrations } from "@loupe/db";
import { startServer } from "./server.js";

const env = process.env;

// Hosts without a pre-deploy step (Render free) migrate on boot. Runs from the repo root.
if (env.DATABASE_URL && env.MIGRATE_ON_START === "true") {
  await runMigrations(path.resolve(env.MIGRATIONS_DIR ?? "packages/db/migrations"));
  console.log("migrations applied");
}

const conn = env.DATABASE_URL ? createDb() : undefined;
await startServer({ db: conn?.db, closeDb: conn?.close });
