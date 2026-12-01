import { createHash, timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { createRegistry, IntegrationError, type AdapterRegistry, type AnyAdapter } from "@loupe/connectors";
import type { Db } from "@loupe/db";
import {
  addDesignSource,
  createVault,
  ensureDefaultWorkspace,
  findActiveIntegration,
  getDesignSource,
  listDesignSources,
  listIntegrations,
  saveOAuthIntegration,
  signState,
  syncDesignSource,
  UserFacingError,
  verifyState,
  type ServiceDeps,
  type Workspace,
} from "@loupe/services";
import { loadConfig, type ApiConfig } from "./config.js";

export interface AppDeps {
  db?: Db; // optional so the app boots (and status works) without a database
  version?: string;
  config?: ApiConfig;
  registry?: AdapterRegistry;
}

class HttpError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
  }
}

const sha = (s: string) => createHash("sha256").update(s).digest();

export async function buildApp(deps: AppDeps = {}) {
  const config = deps.config ?? loadConfig();
  const registry = deps.registry ?? createRegistry();
  const app = Fastify({ logger: process.env.NODE_ENV !== "test" && !process.env.VITEST });

  await app.register(cors, { origin: config.corsOrigins });

  /* ---------- error handling ---------- */
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.status(err.statusCode).send({ error: err.message });
    if (err instanceof UserFacingError) return reply.status(400).send({ error: err.message });
    if (err instanceof z.ZodError) return reply.status(400).send({ error: "Invalid request", issues: err.issues });
    if (err instanceof IntegrationError) {
      req.log.warn({ err }, "integration error");
      return reply.status(err.kind === "rate_limit" ? 429 : 400).send({ error: err.userMessage, kind: err.kind });
    }
    req.log.error(err);
    return reply.status(500).send({ error: "Something went wrong" });
  });

  /* ---------- helpers ---------- */
  function services(): ServiceDeps {
    if (!deps.db) throw new HttpError(503, "Database not configured");
    if (!config.encryptionKey) throw new HttpError(503, "ENCRYPTION_KEY not configured");
    return { db: deps.db, vault: createVault(config.encryptionKey), registry, oauthApps: config.oauthApps };
  }

  let workspace: Workspace | undefined;
  async function getWorkspace(): Promise<Workspace> {
    workspace ??= await ensureDefaultWorkspace(services().db);
    return workspace;
  }

  /** Guard: Bearer <LOUPE_ACCESS_PASSWORD>. Until user accounts exist, this keeps the data private. */
  async function requireAccess(req: FastifyRequest, _reply: FastifyReply) {
    if (!config.accessPassword) {
      if (config.devOpen) return;
      throw new HttpError(503, "LOUPE_ACCESS_PASSWORD not configured");
    }
    const given = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    if (!timingSafeEqual(sha(given), sha(config.accessPassword))) throw new HttpError(401, "Unauthorized");
  }

  /* ---------- public ---------- */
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
  app.get("/v1/adapters", async () => ({
    adapters: registry.list().map((meta) => ({ ...meta, configured: meta.auth !== "oauth" || !!config.oauthApps[meta.id] })),
  }));

  /** OAuth redirect target (called by the vendor, so not behind the bearer guard; protected by signed state). */
  app.get("/v1/oauth/:adapterId/callback", async (req, reply) => {
    const { adapterId } = req.params as { adapterId: string };
    const q = req.query as { code?: string; state?: string; error?: string };
    const back = (params: Record<string, string>) =>
      reply.redirect(`${config.webUrl}/${adapterId}?${new URLSearchParams(params)}`);

    if (q.error) return back({ error: "Connection was cancelled." });
    const state = q.state && config.encryptionKey ? verifyState<{ orgId: string; adapterId: string }>(q.state, config.encryptionKey) : null;
    if (!state || state.adapterId !== adapterId || !q.code) return back({ error: "Link expired. Please try connecting again." });

    const adapter = registry.get<AnyAdapter>(adapterId);
    const oauth = "oauth" in adapter ? adapter.oauth : undefined;
    const oauthApp = config.oauthApps[adapterId];
    if (!oauth || !oauthApp) return back({ error: "This integration isn't configured." });

    try {
      const tokens = await oauth.exchangeCode(oauthApp, q.code);
      await saveOAuthIntegration(services(), { orgId: state.orgId, adapterId, tokens });
      return back({ connected: "1" });
    } catch (e) {
      req.log.error(e);
      return back({ error: "Could not finish connecting. Please try again." });
    }
  });

  /* ---------- protected ---------- */
  await app.register(async (r) => {
    r.addHook("onRequest", requireAccess);

    r.get("/v1/integrations", async () => {
      const ws = await getWorkspace();
      return { integrations: await listIntegrations(services().db, ws.orgId) };
    });

    /** Begin OAuth: returns the vendor consent URL with a signed, expiring state. */
    r.post("/v1/oauth/:adapterId/start", async (req) => {
      const { adapterId } = req.params as { adapterId: string };
      const adapter = registry.get<AnyAdapter>(adapterId);
      const oauth = "oauth" in adapter ? adapter.oauth : undefined;
      const oauthApp = config.oauthApps[adapterId];
      if (!oauth || !oauthApp) throw new HttpError(400, `${adapter.meta.name} isn't configured on the server yet.`);
      const ws = await getWorkspace();
      services(); // ensures encryption key present
      const state = signState({ orgId: ws.orgId, adapterId }, config.encryptionKey!);
      return { url: oauth.authorizeUrl(oauthApp, state) };
    });

    r.get("/v1/design-sources", async () => {
      const ws = await getWorkspace();
      return { sources: await listDesignSources(services(), ws.orgId) };
    });

    /** Add a design file by link and import it immediately. */
    r.post("/v1/design-sources", async (req) => {
      const body = z.object({ file: z.string().min(1).max(2000), adapterId: z.string().default("figma") }).parse(req.body);
      const svc = services();
      const ws = await getWorkspace();
      const integration = await findActiveIntegration(svc.db, ws.orgId, body.adapterId);
      if (!integration) throw new HttpError(400, "Connect Figma first.");
      const source = await addDesignSource(svc, { ...ws, integrationId: integration.id, adapterId: body.adapterId, file: body.file });
      // Free tier: sync inline. Larger files move to the job queue later.
      const sync = await syncDesignSource(svc, source.id, ws.orgId);
      return { source: { id: source.id }, sync };
    });

    r.get("/v1/design-sources/:id", async (req) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const ws = await getWorkspace();
      const found = await getDesignSource(services(), id, ws.orgId);
      if (!found) throw new HttpError(404, "Design file not found");
      return found;
    });

    r.post("/v1/design-sources/:id/sync", async (req) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const ws = await getWorkspace();
      return { sync: await syncDesignSource(services(), id, ws.orgId) };
    });
  });

  return app;
}
