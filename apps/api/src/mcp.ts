/**
 * Loupe's MCP server: lets people add Loupe to Claude (or any MCP client) as a connector
 * and ask about their flows. Read-only tools over the workspace the person picked when
 * they approved the connection.
 *
 * OAuth 2.1 (what MCP clients expect): protected-resource and authorization-server
 * metadata, dynamic client registration, PKCE codes and bearer tokens. The consent page
 * lives on the web app (where the session cookie is); everything else is here.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Db } from "@loupe/db";
import {
  assistantGetFlow,
  assistantGetFunnel,
  assistantGetStep,
  assistantListExperiments,
  assistantListFlows,
  assistantRecentActivity,
  assistantSearchResearch,
  checkAuthorizeRequest,
  exchangeCode,
  issueCode,
  listConnections,
  listWorkspaces,
  logActivity,
  OAuthError,
  refreshAccess,
  registerClient,
  revokeConnection,
  verifyAccessToken,
  type AssistantCtx,
} from "@loupe/services";
import type { ApiConfig } from "./config.js";
import { HttpError } from "./http-error.js";

interface McpDeps {
  config: ApiConfig;
  db: () => Db;
  version: string;
}

const INSTRUCTIONS = `Loupe is where a product team keeps its user flows (screens from Figma or built in Loupe), the funnel numbers for each step, research notes, ideas and A/B tests.
Start with list_flows. Use get_flow for a flow's steps, get_funnel for its numbers (conversion, drop-offs, platforms, trend, shipped changes), and get_step to dig into one step (its states, numbers, ideas, research and tests).
Percentages are already computed; quote them rather than recomputing. Mention the period the numbers cover, and link to Loupe pages using the url fields.`;

const metadataPaths = (base: string) => [base, `${base}/mcp`];

export async function registerMcp(app: FastifyInstance, deps: McpDeps) {
  const { config } = deps;
  const issuer = config.publicApiUrl;
  const resource = `${issuer}/mcp`;
  const resourceMetadataUrl = `${issuer}/.well-known/oauth-protected-resource/mcp`;

  await app.register(async (r) => {
    // The token endpoint takes form posts (RFC 6749).
    r.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    });

    /* ---------- discovery ---------- */
    const protectedResource = { resource, authorization_servers: [issuer], bearer_methods_supported: ["header"], resource_name: "Loupe" };
    for (const path of metadataPaths("/.well-known/oauth-protected-resource")) r.get(path, async () => protectedResource);

    const authServer = {
      issuer,
      authorization_endpoint: `${config.webUrl}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      registration_endpoint: `${issuer}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: ["loupe:read"],
      authorization_response_iss_parameter_supported: true,
    };
    for (const path of [...metadataPaths("/.well-known/oauth-authorization-server"), "/.well-known/openid-configuration"]) {
      r.get(path, async () => authServer);
    }

    const oauthFail = (reply: { status: (n: number) => { send: (b: unknown) => unknown } }, e: unknown) => {
      if (e instanceof OAuthError) return reply.status(e.code === "invalid_client" ? 401 : 400).send({ error: e.code, error_description: e.message });
      throw e;
    };

    /* ---------- dynamic client registration (RFC 7591) ---------- */
    const recent = new Map<string, number[]>();
    r.post("/oauth/register", async (req, reply) => {
      // A light brake on registration spam: 20 per address per hour.
      const now = Date.now();
      const hits = (recent.get(req.ip) ?? []).filter((t) => now - t < 3600_000);
      if (hits.length >= 20) return reply.status(429).send({ error: "invalid_request", error_description: "Too many registrations. Try again later." });
      recent.set(req.ip, [...hits, now]);
      if (recent.size > 5000) recent.clear();

      const body = (req.body ?? {}) as { client_name?: string; redirect_uris?: unknown };
      try {
        const client = await registerClient(deps.db(), { name: body.client_name, redirectUris: body.redirect_uris });
        return reply.status(201).send({
          client_id: client.id,
          client_id_issued_at: Math.floor(now / 1000),
          client_name: client.name,
          redirect_uris: client.redirectUris,
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        });
      } catch (e) {
        return oauthFail(reply, e);
      }
    });

    /* ---------- token endpoint ---------- */
    r.post("/oauth/token", async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      const b = (req.body ?? {}) as Record<string, string | undefined>;
      // Public clients send client_id in the body; accept HTTP Basic too.
      let clientId = b.client_id;
      const basic = req.headers.authorization?.match(/^Basic (.+)$/i)?.[1];
      if (!clientId && basic) clientId = decodeURIComponent(Buffer.from(basic, "base64").toString().split(":")[0] ?? "");
      try {
        if (b.grant_type === "authorization_code") {
          return await exchangeCode(deps.db(), { code: b.code, clientId, redirectUri: b.redirect_uri, codeVerifier: b.code_verifier });
        }
        if (b.grant_type === "refresh_token") return await refreshAccess(deps.db(), { refreshToken: b.refresh_token, clientId });
        throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
      } catch (e) {
        return oauthFail(reply, e);
      }
    });

    /* ---------- MCP (streamable HTTP, stateless) ---------- */
    const unauthorized = (reply: { status: (n: number) => { header: (k: string, v: string) => { send: (b: unknown) => unknown } } }, why?: string) =>
      reply
        .status(401)
        .header(
          "WWW-Authenticate",
          `Bearer resource_metadata="${resourceMetadataUrl}"${why ? `, error="invalid_token", error_description="${why}"` : ""}`,
        )
        .send({ error: "unauthorized", error_description: why ?? "Add Loupe as a connector to sign in." });

    r.post("/mcp", async (req, reply) => {
      const bearer = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1]?.trim();
      if (!bearer) return unauthorized(reply);
      const who = await verifyAccessToken(deps.db(), bearer);
      if (!who) return unauthorized(reply, "The token is invalid or has expired.");

      const server = buildServer({ db: deps.db(), orgId: who.orgId, webUrl: config.webUrl }, deps.version);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      reply.hijack();
      reply.raw.on("close", () => {
        void transport.close();
        void server.close();
      });
      try {
        await server.connect(transport);
        await transport.handleRequest(req.raw, reply.raw, req.body);
      } catch (e) {
        req.log.error(e, "mcp request failed");
        if (!reply.raw.headersSent) {
          reply.raw.writeHead(500, { "content-type": "application/json" });
          reply.raw.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null }));
        }
      }
    });
    // Stateless server: no server-initiated streams or sessions to close.
    const notAllowed = async (_req: FastifyRequest, reply: { status: (n: number) => { header: (k: string, v: string) => { send: (b: unknown) => unknown } } }) =>
      reply.status(405).header("Allow", "POST").send({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
    r.get("/mcp", notAllowed);
    r.delete("/mcp", notAllowed);
  });
}

/** Signed-in routes behind the consent page and the Integrations card. */
export function registerMcpAccountRoutes(r: FastifyInstance, deps: McpDeps) {
  const { config } = deps;
  const authorizeParams = z.object({
    client_id: z.string().max(200).optional(),
    redirect_uri: z.string().max(2000).optional(),
    response_type: z.string().max(40).optional(),
    code_challenge: z.string().max(200).optional(),
    code_challenge_method: z.string().max(20).optional(),
    state: z.string().max(2000).optional(),
    scope: z.string().max(500).optional(),
    resource: z.string().max(2000).optional(),
  });

  const back = (redirectUri: string, params: Record<string, string | undefined>) => {
    const u = new URL(redirectUri);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
    return u.toString();
  };

  /** What the consent page shows. */
  r.get("/v1/oauth-server/request", async (req) => {
    const p = authorizeParams.parse(req.query);
    const check = await checkAuthorizeRequest(deps.db(), p);
    return {
      app: check.client.name,
      redirectHost: check.redirectHost,
      // A malformed request goes straight back to the app with an error.
      errorRedirect: check.error ? back(check.redirectUri, { error: check.error, state: p.state, iss: config.publicApiUrl }) : null,
      workspaces: await listWorkspaces(deps.db(), req.ctx.user.id),
      current: req.ctx.workspace.orgId,
    };
  });

  r.post("/v1/oauth-server/approve", async (req) => {
    const body = authorizeParams.extend({ orgId: z.string().uuid().optional(), decision: z.enum(["allow", "deny"]) }).parse(req.body);
    const check = await checkAuthorizeRequest(deps.db(), body);
    if (check.error) return { redirect: back(check.redirectUri, { error: check.error, state: body.state, iss: config.publicApiUrl }) };
    if (body.decision === "deny") return { redirect: back(check.redirectUri, { error: "access_denied", state: body.state, iss: config.publicApiUrl }) };
    const orgId = body.orgId ?? req.ctx.workspace.orgId;
    const code = await issueCode(deps.db(), {
      clientId: check.client.id,
      userId: req.ctx.user.id,
      orgId,
      redirectUri: check.redirectUri,
      codeChallenge: body.code_challenge!,
      resource: body.resource,
    });
    await logActivity(deps.db(), orgId, req.ctx.user.id, `connected ${check.client.name.slice(0, 60)} to Loupe`, "/integrations#claude");
    return { redirect: back(check.redirectUri, { code, state: body.state, iss: config.publicApiUrl }) };
  });

  r.get("/v1/mcp/connections", async (req) => ({
    url: `${config.publicApiUrl}/mcp`,
    connections: await listConnections(deps.db(), req.ctx.user.id),
  }));

  r.delete("/v1/mcp/connections/:id", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    if (!(await revokeConnection(deps.db(), req.ctx.user.id, id))) throw new HttpError(404, "Not found");
    return { ok: true };
  });
}

/* ---------- tools ---------- */

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] });
const run = async (fn: () => Promise<unknown>) => {
  try {
    return ok(await fn());
  } catch (e) {
    return { isError: true, content: [{ type: "text" as const, text: e instanceof Error ? e.message : "Something went wrong." }] };
  }
};
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export function buildServer(c: AssistantCtx, version: string) {
  const server = new McpServer({ name: "loupe", title: "Loupe", version }, { instructions: INSTRUCTIONS });
  const flowId = z.string().describe("The flow's id, from list_flows.");
  const days = z.number().int().min(1).max(365).optional().describe("How many days back from the latest data. Default 30.");

  server.registerTool(
    "list_flows",
    {
      title: "List flows",
      description: "Every flow in the workspace with its headline numbers for the last 30 days of data (conversion, change vs the previous period, biggest drop-off).",
      inputSchema: { include_archived: z.boolean().optional().describe("Also list archived flows.") },
      annotations: readOnly,
    },
    ({ include_archived }) => run(() => assistantListFlows(c, { includeArchived: include_archived })),
  );

  server.registerTool(
    "get_flow",
    {
      title: "Get a flow",
      description: "A flow's structure: its main path of steps in order (with step ids), side screens such as errors and sheets, saved paths for personas or segments, and its platforms.",
      inputSchema: { flow_id: flowId },
      annotations: readOnly,
    },
    ({ flow_id }) => run(() => assistantGetFlow(c, flow_id)),
  );

  server.registerTool(
    "get_funnel",
    {
      title: "Get funnel numbers",
      description:
        "Step-by-step funnel for a flow: users per step, % of the first step, drop-off from the previous step, overall conversion, the same by platform, the previous period, trend over time, platform outliers and shipped changes, plus the flow's other numbers (ticket sizes, fees, side ratios). Monthly data shows whole months; the month still filling up is left out unless asked for.",
      inputSchema: {
        flow_id: flowId,
        days,
        month: z
          .string()
          .regex(/^\d{4}-\d{2}$/)
          .optional()
          .describe('Monthly data only: one month, "YYYY-MM". Default: the latest whole month.'),
        platform: z.string().optional().describe('Platform to focus on, e.g. "android", "ios", "web". Default: all platforms.'),
        path_id: z.string().optional().describe("A saved path's id from get_flow, for a persona's or segment's route. Default: the main path."),
      },
      annotations: readOnly,
    },
    ({ flow_id, days, month, platform, path_id }) => run(() => assistantGetFunnel(c, { flowId: flow_id, days, month, platform, pathId: path_id })),
  );

  server.registerTool(
    "get_step",
    {
      title: "Get a step",
      description: "One step of a flow: its screens and states (error, empty, platform versions), users and how many reached the next step, ideas, research notes and A/B tests.",
      inputSchema: { flow_id: flowId, step_id: z.string().describe("The step's id, from get_flow or get_funnel."), days },
      annotations: readOnly,
    },
    ({ flow_id, step_id, days }) => run(() => assistantGetStep(c, { flowId: flow_id, stepId: step_id, days })),
  );

  server.registerTool(
    "list_experiments",
    {
      title: "List A/B tests",
      description: "A/B tests with each variant's users, rate to the next step, lift vs control and p-value, and the leading variant if one is clearly ahead.",
      inputSchema: { flow_id: flowId.optional().describe("Only this flow's tests. Default: every flow.") },
      annotations: readOnly,
    },
    ({ flow_id }) => run(() => assistantListExperiments(c, { flowId: flow_id })),
  );

  server.registerTool(
    "search_research",
    {
      title: "Search research and ideas",
      description: "Research notes (interview quotes, support tickets, findings) and ideas that mention a phrase, with the step each note is linked to. With no query, the latest ones.",
      inputSchema: {
        query: z.string().max(200).optional().describe("Words to look for."),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: readOnly,
    },
    ({ query, limit }) => run(() => assistantSearchResearch(c, { query, limit })),
  );

  server.registerTool(
    "recent_activity",
    {
      title: "Recent activity",
      description: "What changed in the workspace lately: imports, new numbers, ideas shipped, notes added, tests started.",
      inputSchema: { limit: z.number().int().min(1).max(100).optional() },
      annotations: readOnly,
    },
    ({ limit }) => run(() => assistantRecentActivity(c, { limit })),
  );

  return server;
}
