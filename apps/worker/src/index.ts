/** Dedicated worker process (used when the host supports a separate worker service). */
import { startWorkers } from "@loupe/jobs";

const url = process.env.REDIS_URL;
if (!url) throw new Error("REDIS_URL is not set");

const workers = await startWorkers(url);

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, async () => {
    await workers.close();
    process.exit(0);
  });
}
