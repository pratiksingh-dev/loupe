import type { Db } from "@loupe/db";
import { startWorkers, type RunningWorkers } from "@loupe/jobs";
import { buildApp } from "./app.js";

/** Shared boot sequence for production (index.ts) and local dev (dev.ts). */
export async function startServer(opts: { db?: Db; closeDb?: () => Promise<void> }) {
  const env = process.env;
  const version = (env.RENDER_GIT_COMMIT ?? env.RAILWAY_GIT_COMMIT_SHA)?.slice(0, 7);
  const app = await buildApp({ db: opts.db, version, backgroundSync: true });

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
      await opts.closeDb?.();
      process.exit(0);
    });
  }
  return app;
}
