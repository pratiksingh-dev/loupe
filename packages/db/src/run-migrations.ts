import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb } from "./index.js";

/** Apply pending migrations from `migrationsFolder` to DATABASE_URL. Safe to run repeatedly. */
export async function runMigrations(migrationsFolder: string, url = process.env.DATABASE_URL) {
  const { db, close } = createDb(url);
  try {
    await migrate(db, { migrationsFolder });
  } finally {
    await close();
  }
}
