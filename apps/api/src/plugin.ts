/**
 * Routes for the Loupe plugin for Figma. The plugin runs inside Figma (origin "null"), so its
 * routes answer any origin and take a bearer token, never cookies.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { asc, eq } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import {
  approvePairing,
  describePairing,
  importFromPlugin,
  listWorkspaces,
  logActivity,
  pluginHome,
  pollPairing,
  startPairing,
  verifyAccessToken,
  type McpPrincipal,
} from "@loupe/services";
import type { ApiConfig } from "./config.js";
import { HttpError } from "./http-error.js";

interface PluginDeps {
  config: ApiConfig;
  db: () => Db;
}

/** Routes anyone (any origin) may call, without cookies. */
export const isOpenCorsRoute = (url: string) => url.startsWith("/v1/plugin/") || url.startsWith("/oauth/token");

const RANK = { viewer: 0, editor: 1, admin: 2, owner: 3 } as const;

export async function registerPluginRoutes(app: FastifyInstance, deps: PluginDeps) {
  const { config } = deps;
  async function principal(req: FastifyRequest): Promise<McpPrincipal> {
    const bearer = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1]?.trim();
    const who = bearer ? await verifyAccessToken(deps.db(), bearer) : undefined;
    if (!who) throw new HttpError(401, "Connect the plugin to Loupe again.");
    return who;
  }

  await app.register(async (r) => {
    const recent = new Map<string, number[]>();
    r.post("/v1/plugin/pair", async (req, reply: FastifyReply) => {
      const now = Date.now();
      const hits = (recent.get(req.ip) ?? []).filter((t) => now - t < 3600_000);
      if (hits.length >= 30) return reply.status(429).send({ error: "Too many attempts. Try again later." });
      recent.set(req.ip, [...hits, now]);
      if (recent.size > 5000) recent.clear();
      const p = await startPairing(deps.db());
      return { device: p.device, code: p.code, expiresIn: p.expiresIn, approveUrl: `${config.webUrl}/figma/connect?code=${p.code}` };
    });

    r.post("/v1/plugin/pair/poll", async (req) => {
      const { device } = z.object({ device: z.string().min(10).max(200) }).parse(req.body);
      return pollPairing(deps.db(), device);
    });

    r.get("/v1/plugin/home", async (req) => {
      const who = await principal(req);
      return { ...(await pluginHome(deps.db(), who.orgId, who.userId)), webUrl: config.webUrl, canSend: RANK[who.role as keyof typeof RANK] >= RANK.editor };
    });

    const Screen = z.object({
      id: z.string().min(1).max(100),
      name: z.string().max(300),
      image: z.string().max(500_000).nullish(),
      imageType: z.enum(["jpeg", "png"]).optional(),
    });
    r.post("/v1/plugin/import", { bodyLimit: 25 * 1024 * 1024 }, async (req) => {
      const who = await principal(req);
      if (RANK[who.role as keyof typeof RANK] < RANK.editor) throw new HttpError(403, "You can view this workspace but not add to it. Ask an admin to make you an editor.");
      const body = z
        .object({
          fileKey: z.string().max(200).nullish(),
          fileName: z.string().trim().min(1).max(300),
          pageName: z.string().max(300),
          sectionName: z.string().max(300).nullish(),
          screens: z.array(Screen).min(1).max(80),
          target: z.discriminatedUnion("kind", [
            z.object({ kind: z.literal("new"), name: z.string().trim().max(120), area: z.string().trim().max(80).nullish() }),
            z.object({ kind: z.literal("existing"), flowId: z.string().uuid() }),
          ]),
        })
        .parse(req.body);
      const db = deps.db();
      const [ws] = (await listWorkspaces(db, who.userId)).filter((w) => w.id === who.orgId);
      if (!ws) throw new HttpError(401, "Connect the plugin to Loupe again.");
      const projectId = await projectOf(db, who.orgId);
      const res = await importFromPlugin(db, { orgId: who.orgId, projectId, name: ws.name, role: ws.role }, who.userId, body);
      await logActivity(db, who.orgId, who.userId, `sent ${res.screens} screens from Figma (${body.fileName})`, res.path);
      return { ...res, url: `${config.webUrl}${res.path}?${new URLSearchParams({ toast: toastFor(res) })}` };
    });
  });
}

function toastFor(r: { screens: number; linked: number; path: string }) {
  if (r.path.endsWith("/edit")) {
    return r.linked
      ? `${r.screens} screens from Figma are here. ${r.linked} were matched to steps by name; pick screens for the rest.`
      : `${r.screens} screens from Figma are here. Pick a screen for each step.`;
  }
  return `Flow made from ${r.screens} Figma screens. Add numbers to see where people drop off.`;
}

/** The workspace's project (the first one, as in the app). */
async function projectOf(db: Db, orgId: string) {
  const [p] = await db
    .select({ id: schema.projects.id })
    .from(schema.projects)
    .where(eq(schema.projects.orgId, orgId))
    .orderBy(asc(schema.projects.createdAt))
    .limit(1);
  if (!p) throw new HttpError(400, "This workspace has no project yet. Open Loupe once, then try again.");
  return p.id;
}

/** Signed-in routes behind the approval page. */
export function registerPluginAccountRoutes(r: FastifyInstance, deps: PluginDeps) {
  const Code = z.object({ code: z.string().trim().min(4).max(20) });
  r.get("/v1/plugin/pairings/:code", async (req) => ({
    ...(await describePairing(deps.db(), Code.parse(req.params).code)),
    workspaces: await listWorkspaces(deps.db(), req.ctx.user.id),
    current: req.ctx.workspace.orgId,
  }));
  r.post("/v1/plugin/pairings/:code/approve", async (req) => {
    const { code } = Code.parse(req.params);
    const { orgId } = z.object({ orgId: z.string().uuid().optional() }).parse(req.body ?? {});
    await approvePairing(deps.db(), code, req.ctx.user.id, orgId ?? req.ctx.workspace.orgId);
    return { ok: true };
  });
}
