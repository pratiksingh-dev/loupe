import path from "node:path";
import { createDb, runMigrations } from "@loupe/db";
import { startWorkers, type RunningWorkers } from "@loupe/jobs";
import { buildApp } from "./app.js";

const env = process.env;

// Hosts without a pre-deploy step (Render free) migrate on boot. Runs from the repo root.
if (env.DATABASE_URL && env.MIGRATE_ON_START === "true") {
  await runMigrations(path.resolve(env.MIGRATIONS_DIR ?? "packages/db/migrations"));
  console.log("migrations applied");
}

const db = env.DATABASE_URL ? createDb().db : undefined;
const version = (env.RENDER_GIT_COMMIT ?? env.RAILWAY_GIT_COMMIT_SHA)?.slice(0, 7);
const app = await buildApp({ db, version });

// Hosts without a separate worker service run background jobs inside the API.
let workers: RunningWorkers | undefined;
if (env.REDIS_URL && env.RUN_WORKER_IN_PROCESS === "true") {
  workers = await startWorkers(env.REDIS_URL);
}

const port = Number(env.PORT ?? 4000);
await app.listen({ port, host: "0.0.0.0" });

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, async () => {
    await app.close();
    await workers?.close();
    process.exit(0);
  });
}
