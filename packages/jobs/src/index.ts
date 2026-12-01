/**
 * Background jobs: design syncs, metric snapshots, mapping, digests.
 * Started either by the dedicated worker app, or inside the API process
 * (RUN_WORKER_IN_PROCESS=true) on hosts without a separate worker (free tier).
 */
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";

export const QUEUES = {
  designSync: "design-sync",
  metricSnapshot: "metric-snapshot",
  heartbeat: "heartbeat",
} as const;

export interface RunningWorkers {
  close(): Promise<void>;
}

export async function startWorkers(redisUrl: string): Promise<RunningWorkers> {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null, family: 0 });
  // Fewer Redis round-trips while idle — matters on small/free Redis plans.
  const opts = { connection, drainDelay: 30, stalledInterval: 5 * 60_000 };

  const designSync = new Worker(
    QUEUES.designSync,
    async (job) => {
      // Next milestone: load integration, call DesignAdapter.getFlows, upsert nodes/flows.
      await job.log(`design sync requested for source ${job.data.sourceId}`);
      return { ok: true };
    },
    opts,
  );

  const heartbeat = new Queue(QUEUES.heartbeat, { connection });
  await heartbeat.upsertJobScheduler("heartbeat", { every: 15 * 60_000 }, { name: "beat" });
  const heartbeatWorker = new Worker(
    QUEUES.heartbeat,
    async () => console.log("worker alive", new Date().toISOString()),
    opts,
  );

  console.log("loupe workers started");

  return {
    async close() {
      await Promise.all([designSync.close(), heartbeatWorker.close(), heartbeat.close()]);
      await connection.quit();
    },
  };
}
