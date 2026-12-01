/** Applies pending migrations. Runs as Railway's pre-deploy step for the API. */
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb } from "./index.js";

const migrationsFolder = fileURLToPath(new URL("../migrations", import.meta.url));

const { db, close } = createDb();
await migrate(db, { migrationsFolder });
await close();
console.log("migrations applied");
