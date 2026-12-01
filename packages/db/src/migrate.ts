/** CLI: applies pending migrations (`pnpm db:migrate`). */
import { fileURLToPath } from "node:url";
import { runMigrations } from "./run-migrations.js";

await runMigrations(fileURLToPath(new URL("../migrations", import.meta.url)));
console.log("migrations applied");
