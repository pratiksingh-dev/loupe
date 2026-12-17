import { drizzle } from "drizzle-orm/postgres-js";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import postgres from "postgres";
import * as schema from "./schema.js";

export * as schema from "./schema.js";
export { runMigrations } from "./run-migrations.js";
export type { StudyEvidence, StudyFinding, StudyLink, StudyMetric, StudySource, StudySuggestion } from "./schema.js";

/** Driver-agnostic database handle (postgres-js in prod, PGlite in tests). */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export function createDb(url = process.env.DATABASE_URL): { db: Db; close: () => Promise<void> } {
  if (!url) throw new Error("DATABASE_URL is not set");
  const client = postgres(url, { max: 10 });
  return { db: drizzle(client, { schema }) as unknown as Db, close: () => client.end() };
}
