/**
 * Background worker: design syncs, metric snapshots, mapping jobs, digests.
 * Same codebase as the API, separate process so heavy jobs never slow requests.
 */
import { Worker, Queue } from "bullmq";
import { Redis } from "ioredis";

export const QUEUES = {
  designSync: "design-sync",
  metricSnapshot: "metric-snapshot",
} as const;

const url = process.env.REDIS_URL;
if (!url) throw new Error("REDIS_URL is not set");
const connection = new Redis(url, { maxRetriesPerRequest: null, family: 0 });

const designSync = new Worker(
  QUEUES.designSync,
  async (job) => {
    // Next milestone: load integration, call DesignAdapter.getFlows, upsert nodes/flows.
    job.log(`design sync requested for source ${job.data.sourceId}`);
    return { ok: true };
  },
  { connection },
);

// Heartbeat job so we can see the worker is alive in logs.
const heartbeat = new Queue("heartbeat", { connection });
await heartbeat.upsertJobScheduler("heartbeat", { every: 5 * 60_000 }, { name: "beat" });
const heartbeatWorker = new Worker("heartbeat", async () => console.log("worker alive", new Date().toISOString()), {
  connection,
});

console.log("loupe worker started");

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, async () => {
    await Promise.all([designSync.close(), heartbeatWorker.close(), heartbeat.close()]);
    await connection.quit();
    process.exit(0);
  });
}
