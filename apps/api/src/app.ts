import Fastify, { type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import { createRegistry, IntegrationError, type AdapterRegistry, type AnyAdapter } from "@loupe/connectors";
import { schema, type Db } from "@loupe/db";
import {
  addDesignSource,
  createAuth,
  describeInvite,
  listWorkspaces,
  logActivity,
  unreadCount,
  createVault,
  deleteDesignSource,
  deleteUserAndData,
  disconnectIntegration,
  findActiveIntegration,
  getDesignSource,
  getFlow,
  getOrCreateWorkspace,
  listDesignSources,
  listFlows,
  listIntegrations,
  renameWorkspace,
  saveOAuthIntegration,
  signState,
  syncDesignSource,
  syncDueSheets,
  UserFacingError,
  verifyState,
  workspaceOverview,
  type Auth,
  type ServiceDeps,
  type Workspace,
  aiConfigFromEnv,
  aiEnabled,
} from "@loupe/services";
import { loadConfig, type ApiConfig } from "./config.js";
import { HttpError } from "./http-error.js";
import { changed } from "./live.js";
import { need, registerProductRoutes } from "./routes.js";
import { registerMcp, registerMcpAccountRoutes } from "./mcp.js";
import { isOpenCorsRoute, registerPluginAccountRoutes, registerPluginRoutes } from "./plugin.js";

export interface AppDeps {
  db?: Db; // optional so the app boots (and status works) without a database
  version?: string;
  config?: ApiConfig;
  registry?: AdapterRegistry;
  /** Re-read auto-syncing Google Sheets in the background (production server only). */
  backgroundSync?: boolean;
}


interface RequestCtx {
  user: { id: string; name: string; email: string; image?: string | null };
  workspace: Workspace;
}
declare module "fastify" {
  interface FastifyRequest {
    ctx: RequestCtx;
  }
}

export async function buildApp(deps: AppDeps = {}) {
  const config = deps.config ?? loadConfig();
  const registry = deps.registry ?? createRegistry();
  const app = Fastify({ logger: process.env.NODE_ENV !== "test" && !process.env.VITEST, trustProxy: true });

  // The app's own pages send cookies; the Figma plugin (origin "null") and MCP token refreshes
  // use bearer tokens on a few routes that any origin may call.
  await app.register(cors, {
    delegator: (req, cb) =>
      cb(null, isOpenCorsRoute(req.url ?? "") ? { origin: "*", credentials: false } : { origin: config.corsOrigins, credentials: true }),
  });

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

  /* ---------- wiring ---------- */
  const vault = config.encryptionKey ? createVault(config.encryptionKey) : undefined;
  /** Verification is on when a real email provider is configured (or forced in local dev). */
  const emailVerification = config.email.kind !== "console" || !!config.devEmail;
  const auth: Auth | undefined =
    deps.db && vault && config.authSecret
      ? createAuth({
          db: deps.db,
          vault,
          baseURL: config.webUrl,
          secret: config.authSecret,
          trustedOrigins: config.corsOrigins,
          google: config.google,
          figma: config.figmaLogin,
          signupAllowlist: config.signupAllowlist,
          email: emailVerification ? config.email : undefined,
        })
      : undefined;

  function services(): ServiceDeps {
    if (!deps.db) throw new HttpError(503, "Database not configured");
    if (!vault) throw new HttpError(503, "ENCRYPTION_KEY not configured");
    return { db: deps.db, vault, registry, oauthApps: config.oauthApps };
  }

  if (deps.backgroundSync && deps.db && vault) {
    // Sheets marked "keep in sync" are re-read every 6 hours; checked every 30 minutes while awake.
    const tick = () =>
      syncDueSheets(services())
        .then((r) => r.due && app.log.info(r, "synced Google Sheets"))
        .catch((e) => app.log.error(e, "sheet sync failed"));
    const timer = setInterval(tick, 30 * 60_000);
    timer.unref();
    setTimeout(tick, 60_000).unref();
    app.addHook("onClose", async () => clearInterval(timer));
  }

  /** Resolve the signed-in user (session cookie) and their workspace. */
  async function requireUser(req: FastifyRequest) {
    if (!auth) throw new HttpError(503, "Sign-in is not configured on the server");
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) throw new HttpError(401, "Please sign in");
    if (emailVerification && !session.user.emailVerified) throw new HttpError(403, "EMAIL_NOT_VERIFIED");
    req.ctx = { user: session.user, workspace: await getOrCreateWorkspace(services().db, session.user) };
  }

  /* ---------- auth (Better Auth) ---------- */
  if (auth) {
    const handler = toNodeHandler(auth);
    await app.register(async (r) => {
      // Let Better Auth read the raw request body itself.
      r.removeAllContentTypeParsers();
      r.addContentTypeParser("*", (_req, _payload, done) => done(null));
      r.route({
        method: ["GET", "POST"],
        url: "/api/auth/*",
        handler: async (req, reply) => {
          reply.hijack();
          await handler(req.raw, reply.raw);
        },
      });
    });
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

  /** What the server supports — the UI renders sign-in buttons and integration cards from this. */
  app.get("/v1/config", async () => ({
    auth: { enabled: !!auth, email: true, emailVerification, google: !!config.google, figma: !!config.figmaLogin },
    ai: aiEnabled(aiConfigFromEnv()),
    adapters: registry
      .list()
      .map((meta) => ({ ...meta, configured: meta.auth !== "oauth" || !!config.oauthApps[meta.id] })),
  }));

  /** What an invite link is for, shown before signing in. */
  app.get("/v1/invites/:token", async (req) => {
    const { token } = z.object({ token: z.string().min(10).max(100) }).parse(req.params);
    const invite = await describeInvite(services().db, token);
    if (!invite) throw new HttpError(404, "This invite link has expired or was already used. Ask for a new one.");
    return { invite };
  });

  /** Integration OAuth redirect target (called by the vendor; protected by signed state, not the session). */
  app.get("/v1/oauth/:adapterId/callback", async (req, reply) => {
    const { adapterId } = req.params as { adapterId: string };
    const q = req.query as { code?: string; state?: string; error?: string };
    const back = (params: Record<string, string>) =>
      reply.redirect(`${config.webUrl}/integrations?${new URLSearchParams({ adapter: adapterId, ...params })}`);

    if (q.error) return back({ error: "Connection was cancelled." });
    const state =
      q.state && config.encryptionKey ? verifyState<{ orgId: string; adapterId: string }>(q.state, config.encryptionKey) : null;
    if (!state || state.adapterId !== adapterId || !q.code) return back({ error: "That link expired. Please try connecting again." });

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

  /* ---------- MCP server (Loupe in Claude) ---------- */
  const mcpDeps = { config, db: () => services().db, version: deps.version ?? "dev" };
  await registerMcp(app, mcpDeps);
  await registerPluginRoutes(app, mcpDeps);

  /* ---------- signed-in routes ---------- */
  await app.register(async (r) => {
    registerMcpAccountRoutes(r, mcpDeps);
    registerPluginAccountRoutes(r, mcpDeps);
    r.addHook("onRequest", requireUser);
    // Pages poll /v1/live and refresh when someone else changed something.
    r.addHook("onResponse", async (req, reply) => {
      if (req.method !== "GET" && reply.statusCode < 400 && req.ctx?.workspace) changed(req.ctx.workspace.orgId, req.ctx.user.id);
    });

    r.get("/v1/me", async (req) => ({
      user: req.ctx.user,
      workspace: { id: req.ctx.workspace.orgId, name: req.ctx.workspace.name, role: req.ctx.workspace.role },
      workspaces: await listWorkspaces(services().db, req.ctx.user.id),
      unread: await unreadCount(services().db, req.ctx.workspace.orgId, req.ctx.user.id),
      overview: await workspaceOverview(services().db, req.ctx.workspace.orgId),
    }));

    r.patch("/v1/me", async (req) => {
      const body = z.object({ name: z.string().trim().min(1).max(80) }).parse(req.body);
      await services().db.update(schema.users).set({ name: body.name }).where(eq(schema.users.id, req.ctx.user.id));
      return { ok: true };
    });

    r.delete("/v1/me", async (req) => {
      await deleteUserAndData(services().db, req.ctx.user.id);
      return { ok: true };
    });

    r.patch("/v1/workspace", async (req) => {
      const body = z.object({ name: z.string().trim().min(1).max(80) }).parse(req.body);
      need(req, "admin");
      await renameWorkspace(services().db, req.ctx.workspace.orgId, body.name);
      return { ok: true };
    });

    /* integrations */
    r.get("/v1/integrations", async (req) => ({
      integrations: (await listIntegrations(services().db, req.ctx.workspace.orgId)).filter((i) => i.active),
    }));

    r.delete("/v1/integrations/:id", async (req) => {
      need(req, "admin");
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      if (!(await disconnectIntegration(services().db, req.ctx.workspace.orgId, id))) throw new HttpError(404, "Not found");
      return { ok: true };
    });

    /** Begin integration OAuth: returns the vendor consent URL with a signed, expiring state. */
    r.post("/v1/oauth/:adapterId/start", async (req) => {
      need(req, "editor"); // anyone who can import files can connect their own account
      const { adapterId } = req.params as { adapterId: string };
      const adapter = registry.get<AnyAdapter>(adapterId);
      const oauth = "oauth" in adapter ? adapter.oauth : undefined;
      const oauthApp = config.oauthApps[adapterId];
      if (!oauth || !oauthApp) throw new HttpError(400, `${adapter.meta.name} isn't configured on the server yet.`);
      services();
      const state = signState({ orgId: req.ctx.workspace.orgId, adapterId }, config.encryptionKey!);
      return { url: oauth.authorizeUrl(oauthApp, state) };
    });

    /* design files */
    r.get("/v1/design-sources", async (req) => ({ sources: await listDesignSources(services(), req.ctx.workspace.orgId) }));

    r.post("/v1/design-sources", async (req) => {
      need(req, "editor");
      const body = z.object({ file: z.string().min(1).max(2000), adapterId: z.string().default("figma") }).parse(req.body);
      const svc = services();
      const ws = req.ctx.workspace;
      const integration = await findActiveIntegration(svc.db, ws.orgId, body.adapterId);
      if (!integration) throw new HttpError(400, "Connect Figma first.");
      const source = await addDesignSource(svc, { ...ws, integrationId: integration.id, adapterId: body.adapterId, file: body.file });
      const sync = await syncDesignSource(svc, source.id, ws.orgId); // free tier: inline
      await logActivity(svc.db, ws.orgId, req.ctx.user.id, `imported ${sync.name} from Figma (${sync.flows} flows)`, "/flows");
      return { source: { id: source.id }, sync };
    });

    r.get("/v1/design-sources/:id", async (req) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const found = await getDesignSource(services(), id, req.ctx.workspace.orgId);
      if (!found) throw new HttpError(404, "Design file not found");
      return found;
    });

    r.post("/v1/design-sources/:id/sync", async (req) => {
      need(req, "editor");
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      return { sync: await syncDesignSource(services(), id, req.ctx.workspace.orgId) };
    });

    r.delete("/v1/design-sources/:id", async (req) => {
      need(req, "editor");
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      if (!(await deleteDesignSource(services().db, req.ctx.workspace.orgId, id))) throw new HttpError(404, "Not found");
      return { ok: true };
    });

    /* flows */
    /** Active flows, or the archived ones with ?archived=1; archivedCount feeds the "Archived" link. */
    r.get("/v1/flows", async (req) => {
      const archived = (req.query as { archived?: string }).archived === "1";
      const all = await listFlows(services().db, req.ctx.workspace.orgId);
      return { flows: all.filter((f) => !!f.archivedAt === archived), archivedCount: all.filter((f) => f.archivedAt).length };
    });

    r.get("/v1/flows/:id", async (req) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const flow = await getFlow(services().db, req.ctx.workspace.orgId, id);
      if (!flow) throw new HttpError(404, "Flow not found");
      return { flow };
    });

    await registerProductRoutes(r, services);
  });

  return app;
}
