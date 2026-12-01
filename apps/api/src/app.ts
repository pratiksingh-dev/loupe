import Fastify from "fastify";
import cors from "@fastify/cors";
import { sql } from "drizzle-orm";
import { createRegistry } from "@loupe/connectors";
import type { Db } from "@loupe/db";

export interface AppDeps {
  db?: Db; // optional so the app boots (and tests run) without a database
  version?: string;
}

export async function buildApp(deps: AppDeps = {}) {
  const app = Fastify({ logger: process.env.NODE_ENV !== "test" });
  const registry = createRegistry();

  await app.register(cors, {
    origin: (process.env.CORS_ORIGINS ?? "http://localhost:3000").split(","),
  });

  app.get("/health", async () => {
    let db: "ok" | "down" | "not_configured" = "not_configured";
    if (deps.db) {
      try {
        await deps.db.execute(sql`select 1`);
        db = "ok";
      } catch {
        db = "down";
      }
    }
    return { status: "ok", version: deps.version ?? "dev", db };
  });

  /** Which integrations Loupe supports — the UI renders connect buttons from this. */
  app.get("/v1/adapters", async () => ({ adapters: registry.list() }));

  return app;
}
