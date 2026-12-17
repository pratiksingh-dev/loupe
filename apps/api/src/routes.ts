/**
 * Signed-in routes for numbers on flows, research, ideas, discussion and teams.
 * Registered inside the authenticated scope of app.ts (req.ctx is set).
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  acceptInvite,
  addStep,
  copyFlow,
  createExperiment,
  createFlow,
  deleteExperiment,
  removeFlow,
  setFlowArchived,
  listExperiments,
  listFigmaScreens,
  moveStep,
  NEW_STEP,
  removeStep,
  setSheetAutoSync,
  syncSheet,
  updateExperiment,
  updateFlow,
  updateStep,
  addComment,
  addNote,
  addStepScreen,
  applyImport,
  can,
  createDemoData,
  createIdea,
  createInvite,
  createPath,
  deleteComment,
  deleteIdea,
  deleteNote,
  deletePath,
  flowAnalytics,
  flowOrder,
  flowSummaries,
  getFlow,
  importNotes,
  linkNote,
  listActivity,
  listComments,
  listIdeas,
  listImports,
  listSheets,
  removeSheet,
  listInvites,
  listMembers,
  listNotes,
  listNotifications,
  listTableauViews,
  listWorkspaces,
  logActivity,
  markNotificationsRead,
  ensureSurface,
  openThreadCounts,
  previewImport,
  pruneStaleImports,
  removeMember,
  aiConfigFromEnv,
  askLoupe,
  askStarters,
  aiEnabled,
  createRequest,
  createSampleResearch,
  createStudy,
  deleteStudy,
  draftFindings,
  getStudy,
  listRequests,
  listStudies,
  researchForStep,
  startStudyFromRequest,
  updateRequest,
  updateStudy,
  removeStepScreen,
  revokeInvite,
  saveApiKeyIntegration,
  setCommentResolved,
  setMemberRole,
  startImport,
  stepChoices,
  stepDetail,
  switchWorkspace,
  syncTableau,
  unreadCount,
  updateIdea,
  updatePath,
  type ColumnMapping,
  type Role,
  type ServiceDeps,
} from "@loupe/services";
import { schema } from "@loupe/db";
import { and, eq } from "drizzle-orm";
import { HttpError } from "./http-error.js";
import { heartbeat } from "./live.js";

const uuid = z.string().uuid();
const RoleIn = z.enum(["viewer", "editor", "admin", "owner"]);
const Platform = z.string().trim().toLowerCase().min(1).max(30);
const MAX_UPLOAD = 10 * 1024 * 1024;

export function need(req: FastifyRequest, role: Role) {
  if (!can(req.ctx.workspace.role, role)) {
    throw new HttpError(403, role === "editor" ? "You can view and comment in this workspace, but not change it." : "Only workspace admins can do that.");
  }
}

const ColumnMappingIn: z.ZodType<ColumnMapping> = z.union([
  z.object({
    format: z.literal("long"),
    step: z.string(),
    value: z.string(),
    platformColumns: z.array(z.string()).max(20).nullish(),
    date: z.string().nullish(),
    platform: z.string().nullish(),
    segment: z.string().nullish(),
    variant: z.string().nullish(),
  }),
  z.object({
    format: z.literal("wide"),
    steps: z.array(z.string()).max(200),
    date: z.string().nullish(),
    platform: z.string().nullish(),
    segment: z.string().nullish(),
    variant: z.string().nullish(),
  }),
]);
const DateFormatIn = z.enum(["auto", "dmy", "mdy"]);

/** A link inside the app, for notifications ("/flows/…"). */
const AppLink = z
  .string()
  .max(300)
  .regex(/^\/(?!\/)[\w\-/?=&.%]*$/, "Invalid link");

export async function registerProductRoutes(r: FastifyInstance, services: () => ServiceDeps) {
  const db = () => services().db;
  const ws = (req: FastifyRequest) => req.ctx.workspace;
  const orgId = (req: FastifyRequest) => req.ctx.workspace.orgId;
  const userId = (req: FastifyRequest) => req.ctx.user.id;
  const log = (req: FastifyRequest, summary: string, link?: string) => logActivity(db(), orgId(req), userId(req), summary, link);
  const ai = aiConfigFromEnv();

  async function loadFlow(req: FastifyRequest, id: string) {
    const flow = await getFlow(db(), orgId(req), uuid.parse(id));
    if (!flow) throw new HttpError(404, "Flow not found");
    return flow;
  }

  /* ---------------- workspaces & team ---------------- */

  r.get("/v1/workspaces", async (req) => ({ workspaces: await listWorkspaces(db(), userId(req)) }));

  r.post("/v1/workspaces/:id/switch", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await switchWorkspace(db(), userId(req), id))) throw new HttpError(404, "Workspace not found");
    return { ok: true };
  });

  r.get("/v1/team", async (req) => ({
    members: await listMembers(db(), orgId(req)),
    invites: can(ws(req).role, "admin") ? await listInvites(db(), orgId(req)) : [],
  }));

  r.post("/v1/team/invites", async (req) => {
    need(req, "admin");
    const { role } = z.object({ role: RoleIn }).parse(req.body);
    const invite = await createInvite(db(), ws(req), userId(req), role);
    return { invite: { id: invite.id, token: invite.token, role: invite.role, expiresAt: invite.expiresAt } };
  });

  r.delete("/v1/team/invites/:id", async (req) => {
    need(req, "admin");
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await revokeInvite(db(), orgId(req), id))) throw new HttpError(404, "Invite not found");
    return { ok: true };
  });

  r.patch("/v1/team/members/:userId", async (req) => {
    need(req, "admin");
    const { userId: target } = z.object({ userId: z.string().min(1) }).parse(req.params);
    const { role } = z.object({ role: RoleIn }).parse(req.body);
    await setMemberRole(db(), ws(req), target, role);
    return { ok: true };
  });

  r.delete("/v1/team/members/:userId", async (req) => {
    const { userId: target } = z.object({ userId: z.string().min(1) }).parse(req.params);
    const leaving = target === userId(req);
    if (!leaving) need(req, "admin");
    // Anyone may leave; the last owner can't (removeMember keeps one owner).
    await removeMember(db(), leaving ? { ...ws(req), role: "owner" } : ws(req), target);
    return { ok: true };
  });

  r.post("/v1/invites/:token/accept", async (req) => {
    const { token } = z.object({ token: z.string().min(10).max(100) }).parse(req.params);
    const joined = await acceptInvite(db(), token, userId(req));
    await logActivity(db(), joined.orgId, userId(req), "joined the workspace");
    return { workspace: joined };
  });

  /* ---------------- live ---------------- */

  r.get("/v1/live", async (req) => {
    const { where } = z.object({ where: z.string().max(300).default("") }).parse(req.query);
    return { ...heartbeat(orgId(req), req.ctx.user, where), you: userId(req) };
  });

  /* ---------------- activity & notifications ---------------- */

  r.get("/v1/activity", async (req) => ({
    activity: await listActivity(db(), orgId(req)),
    notifications: await listNotifications(db(), orgId(req), userId(req)),
  }));

  r.get("/v1/notifications/unread", async (req) => ({ unread: await unreadCount(db(), orgId(req), userId(req)) }));

  r.post("/v1/notifications/read", async (req) => {
    await markNotificationsRead(db(), orgId(req), userId(req));
    return { ok: true };
  });

  /* ---------------- Tableau ---------------- */

  r.post("/v1/integrations/tableau", async (req) => {
    need(req, "admin");
    const body = z
      .object({
        serverUrl: z.string().trim().url().max(300),
        site: z.string().trim().max(200).default(""),
        tokenName: z.string().trim().min(1).max(200),
        tokenSecret: z.string().trim().min(1).max(500),
      })
      .parse(req.body);
    const integration = await saveApiKeyIntegration(services(), orgId(req), "tableau", body);
    await log(req, "connected Tableau", "/integrations");
    return { integration };
  });

  r.get("/v1/tableau/views", async (req) => {
    need(req, "editor");
    return { views: await listTableauViews(services(), orgId(req)) };
  });

  /* ---------------- flows with numbers ---------------- */

  r.get("/v1/flows/metrics", async (req) => ({ metrics: await flowSummaries(db(), orgId(req)) }));

  r.get("/v1/flows/:id/analytics", async (req) => {
    const flow = await loadFlow(req, (req.params as { id: string }).id);
    const q = z
      .object({
        days: z.coerce.number().int().min(1).max(365).default(30),
        month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
        path: uuid.optional(),
        platform: z.string().max(30).optional(),
      })
      .parse(req.query);
    const [analytics, imports, ideas, comments, experiments] = await Promise.all([
      flowAnalytics(db(), orgId(req), flow, { days: q.days, month: q.month, pathId: q.path, platform: q.platform }),
      listImports(db(), orgId(req), flow.id),
      listIdeas(db(), orgId(req), { flowId: flow.id }),
      listComments(db(), orgId(req), "flow", flow.id),
      listExperiments(db(), orgId(req), flow),
    ]);
    const surfaceIds = analytics.steps.map((s) => s.surfaceId).filter((x): x is string => !!x);
    const threads = await openThreadCounts(db(), orgId(req), surfaceIds);
    return {
      analytics,
      imports,
      ideas,
      comments,
      experiments,
      stepThreads: Object.fromEntries(analytics.steps.map((s) => [s.id, s.surfaceId ? (threads.get(s.surfaceId) ?? 0) : 0])),
    };
  });

  r.get("/v1/flows/:id/steps/:nodeId", async (req) => {
    const { id, nodeId } = z.object({ id: uuid, nodeId: uuid }).parse(req.params);
    const flow = await loadFlow(req, id);
    const q = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }).parse(req.query);
    if (!flowOrder(flow).some((s) => s.id === nodeId)) throw new HttpError(404, "Step not found");
    await ensureSurface(db(), ws(req), nodeId); // comments, ideas and notes hang off the step's surface
    const step = await stepDetail(db(), orgId(req), flow, nodeId, q.days);
    if (!step) throw new HttpError(404, "Step not found");
    const surfaceId = step.surface?.id;
    const [notes, ideas, comments] = surfaceId
      ? await Promise.all([
          listNotes(db(), orgId(req), { surfaceIds: [surfaceId] }),
          listIdeas(db(), orgId(req), { surfaceId }),
          listComments(db(), orgId(req), "surface", surfaceId),
        ])
      : [[], [], []];
    return {
      flow: { id: flow.id, name: flow.name, source: flow.source, mainPath: flow.mainPath, built: flow.built },
      step,
      notes,
      ideas,
      comments,
      experiments: await listExperiments(db(), orgId(req), flow, nodeId),
    };
  });

  /* imports */
  r.post("/v1/flows/:id/imports", { bodyLimit: MAX_UPLOAD }, async (req) => {
    need(req, "editor");
    const flow = await loadFlow(req, (req.params as { id: string }).id);
    const body = z
      .discriminatedUnion("source", [
        z.object({ source: z.literal("csv"), csv: z.string().min(1), fileName: z.string().max(200).optional() }),
        z.object({ source: z.literal("tableau"), viewId: z.string().min(1).max(200), viewName: z.string().max(300).optional() }),
        z.object({ source: z.literal("sheets"), link: z.string().trim().min(1).max(2000) }),
      ])
      .parse(req.body);
    void pruneStaleImports(db()).catch(() => {});
    return { import: await startImport(services(), ws(req), userId(req), flow.id, body) };
  });

  r.get("/v1/imports/:id", async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    const q = z
      .object({ mapping: z.string().max(20_000).optional(), dateFormat: DateFormatIn.optional(), skipTabs: z.string().max(20_000).optional() })
      .parse(req.query);
    let skipTabs: string[] | undefined;
    if (q.skipTabs !== undefined) {
      try {
        skipTabs = z.array(z.string().max(200)).max(500).parse(JSON.parse(q.skipTabs));
      } catch {
        throw new HttpError(400, "Invalid tab list");
      }
    }
    let mapping: ColumnMapping | undefined;
    if (q.mapping) {
      try {
        mapping = ColumnMappingIn.parse(JSON.parse(q.mapping));
      } catch {
        throw new HttpError(400, "Invalid column mapping");
      }
    }
    return { preview: await previewImport(db(), orgId(req), id, { mapping, dateFormat: q.dateFormat, skipTabs }) };
  });

  r.post("/v1/imports/:id/apply", async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { autoSync, ...settings } = z
      .object({
        mapping: ColumnMappingIn,
        dateFormat: DateFormatIn,
        labelMap: z.record(z.string(), z.union([uuid, z.literal(NEW_STEP)]).nullable()),
        skipTabs: z.array(z.string().max(200)).max(500).optional(),
        autoSync: z.boolean().optional(),
      })
      .parse(req.body);
    const res = await applyImport(services(), ws(req), userId(req), id, settings, { autoSync });
    const flow = await getFlow(db(), orgId(req), res.flowId);
    await log(req, `added numbers to ${flow?.name ?? "a flow"} (${res.summary.days} days)`, `/flows/${res.flowId}`);
    return res;
  });

  r.post("/v1/flows/:id/sync-tableau", async (req) => {
    need(req, "editor");
    const flow = await loadFlow(req, (req.params as { id: string }).id);
    const res = await syncTableau(services(), ws(req), userId(req), flow.id);
    await log(req, `synced ${flow.name} from Tableau`, `/flows/${flow.id}`);
    return res;
  });

  r.post("/v1/imports/:id/sync", async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    const res = await syncSheet(services(), ws(req), userId(req), id);
    const flow = await getFlow(db(), orgId(req), res.flowId);
    await log(req, `synced ${flow?.name ?? "a flow"} from ${res.sheetName ?? "Google Sheets"}`, `/flows/${res.flowId}`);
    return res;
  });

  r.patch("/v1/imports/:id", async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { autoSync } = z.object({ autoSync: z.boolean() }).parse(req.body);
    return setSheetAutoSync(db(), orgId(req), id, autoSync);
  });

  r.get("/v1/sheets", async (req) => ({ sheets: await listSheets(db(), orgId(req)) }));

  r.delete("/v1/imports/:id", async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    const gone = await removeSheet(db(), orgId(req), id);
    if (!gone) throw new HttpError(404, "Not found");
    const flow = await getFlow(db(), orgId(req), gone.flowId);
    await log(req, `stopped syncing ${gone.sourceName ?? "a Google Sheet"} into ${flow?.name ?? "a flow"}`, `/flows/${gone.flowId}`);
    return { ok: true };
  });

  /* building flows */
  const StepIn = z.object({ name: z.string().trim().min(1).max(120), figmaNodeId: uuid.nullish() });

  r.get("/v1/figma-screens", async (req) => ({ screens: await listFigmaScreens(db(), orgId(req)) }));

  r.post("/v1/flows", async (req) => {
    need(req, "editor");
    const body = z
      .object({ name: z.string().trim().min(1).max(120), area: z.string().trim().max(80).nullish(), steps: z.array(StepIn).max(60) })
      .parse(req.body);
    const flow = await createFlow(db(), ws(req), userId(req), body);
    await log(req, `created the flow ${body.name}`, `/flows/${flow.id}`);
    return { flow };
  });

  r.patch("/v1/flows/:id", async (req) => {
    need(req, "editor");
    const flow = await loadFlow(req, (req.params as { id: string }).id);
    const body = z.object({ name: z.string().trim().min(1).max(120).optional(), area: z.string().trim().max(80).nullish() }).parse(req.body);
    await updateFlow(db(), orgId(req), flow.id, body);
    return { ok: true };
  });

  r.post("/v1/flows/:id/archive", async (req) => {
    need(req, "editor");
    const flow = await loadFlow(req, (req.params as { id: string }).id);
    const { archived } = z.object({ archived: z.boolean() }).parse(req.body);
    await setFlowArchived(db(), orgId(req), flow.id, archived);
    await log(req, `${archived ? "archived" : "restored"} the flow ${flow.name}`, `/flows/${flow.id}`);
    return { ok: true };
  });

  r.delete("/v1/flows/:id", async (req) => {
    need(req, "editor");
    const flow = await loadFlow(req, (req.params as { id: string }).id);
    const gone = await removeFlow(db(), orgId(req), flow.id);
    await log(req, `deleted the flow ${gone.name}`, "/flows");
    return { ok: true };
  });

  r.post("/v1/flows/:id/copy", async (req) => {
    need(req, "editor");
    const flow = await loadFlow(req, (req.params as { id: string }).id);
    const copy = await copyFlow(db(), ws(req), userId(req), flow.id);
    await log(req, `made an editable copy of ${flow.name}`, `/flows/${copy.id}`);
    return { flow: copy };
  });

  r.post("/v1/flows/:id/steps", async (req) => {
    need(req, "editor");
    const flow = await loadFlow(req, (req.params as { id: string }).id);
    const body = StepIn.extend({ after: uuid.nullish(), branchFrom: uuid.nullish() }).parse(req.body);
    const step = await addStep(db(), ws(req), userId(req), flow.id, { ...body, after: body.after === undefined ? undefined : body.after });
    await log(req, `added the step ${body.name} to ${flow.name}`, `/flows/${flow.id}/edit`);
    return { step };
  });

  r.patch("/v1/flows/:id/steps/:nodeId", async (req) => {
    need(req, "editor");
    const { id, nodeId } = z.object({ id: uuid, nodeId: uuid }).parse(req.params);
    const flow = await loadFlow(req, id);
    const body = z.object({ name: z.string().trim().min(1).max(120).optional(), figmaNodeId: uuid.nullish() }).parse(req.body);
    await updateStep(db(), ws(req), flow.id, nodeId, body);
    return { ok: true };
  });

  r.post("/v1/flows/:id/steps/:nodeId/move", async (req) => {
    need(req, "editor");
    const { id, nodeId } = z.object({ id: uuid, nodeId: uuid }).parse(req.params);
    const flow = await loadFlow(req, id);
    const { to } = z.object({ to: z.union([z.enum(["up", "down", "main"]), z.object({ branchFrom: uuid })]) }).parse(req.body);
    await moveStep(db(), orgId(req), flow.id, nodeId, to);
    return { ok: true };
  });

  r.delete("/v1/flows/:id/steps/:nodeId", async (req) => {
    need(req, "editor");
    const { id, nodeId } = z.object({ id: uuid, nodeId: uuid }).parse(req.params);
    const flow = await loadFlow(req, id);
    await removeStep(db(), orgId(req), flow.id, nodeId);
    return { ok: true };
  });

  /* A/B tests */
  const ExperimentIn = z.object({
    name: z.string().trim().min(1).max(120),
    hypothesis: z.string().trim().max(500).nullish(),
    startedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
    status: z.enum(["running", "ended"]).optional(),
    variants: z.array(z.object({ key: z.string().trim().min(1).max(80), name: z.string().trim().max(80).nullish(), nodeId: uuid.nullish() })).min(2).max(6),
  });

  r.post("/v1/flows/:id/steps/:nodeId/experiments", async (req) => {
    need(req, "editor");
    const { id, nodeId } = z.object({ id: uuid, nodeId: uuid }).parse(req.params);
    const flow = await loadFlow(req, id);
    const body = ExperimentIn.parse(req.body);
    const exp = await createExperiment(db(), ws(req), userId(req), flow.id, nodeId, body);
    await log(req, `started tracking the A/B test “${body.name}”`, `/flows/${flow.id}/steps/${nodeId}`);
    return { experiment: exp };
  });

  r.patch("/v1/experiments/:id", async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    return updateExperiment(db(), orgId(req), id, ExperimentIn.parse(req.body));
  });

  r.delete("/v1/experiments/:id", async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    const gone = await deleteExperiment(db(), orgId(req), id);
    if (!gone) throw new HttpError(404, "Test not found");
    return gone;
  });

  /* paths */
  const PathIn = z.object({
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(300).nullish(),
    segment: z.string().trim().max(120).nullish(),
    nodeIds: z.array(uuid).max(500),
  });

  r.post("/v1/flows/:id/paths", async (req) => {
    need(req, "editor");
    const flow = await loadFlow(req, (req.params as { id: string }).id);
    const path = await createPath(db(), orgId(req), flow.id, PathIn.parse(req.body));
    await log(req, `added the path “${path.name}” to ${flow.name}`, `/flows/${flow.id}?path=${path.id}`);
    return { path };
  });

  r.patch("/v1/paths/:id", async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    return { path: await updatePath(db(), orgId(req), id, PathIn.parse(req.body)) };
  });

  r.delete("/v1/paths/:id", async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    const gone = await deletePath(db(), orgId(req), id);
    if (!gone) throw new HttpError(404, "Path not found");
    await log(req, `removed the path “${gone.name}”`, `/flows/${gone.flowId}`);
    return { ok: true };
  });

  /* step screens */
  r.post("/v1/flows/:id/steps/:nodeId/screens", async (req) => {
    need(req, "editor");
    const { id, nodeId } = z.object({ id: uuid, nodeId: uuid }).parse(req.params);
    const flow = await loadFlow(req, id);
    const step = flowOrder(flow).find((s) => s.id === nodeId);
    if (!step) throw new HttpError(404, "Step not found");
    const body = z.object({ screenNodeId: uuid.nullish(), platform: Platform.default("all"), label: z.string().trim().max(80).nullish() }).parse(req.body);
    await addStepScreen(db(), ws(req), userId(req), nodeId, body);
    await log(req, `added a screen to ${step.name}`, `/flows/${flow.id}/steps/${nodeId}`);
    return { ok: true };
  });

  r.delete("/v1/step-screens/:id", async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await removeStepScreen(db(), orgId(req), id))) throw new HttpError(404, "Screen not found");
    return { ok: true };
  });

  /* ideas */
  const IdeaStatusIn = z.enum(["idea", "designing", "shipped"]);
  const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

  r.post("/v1/flows/:id/steps/:nodeId/ideas", async (req) => {
    need(req, "editor");
    const { id, nodeId } = z.object({ id: uuid, nodeId: uuid }).parse(req.params);
    const flow = await loadFlow(req, id);
    const step = flowOrder(flow).find((s) => s.id === nodeId);
    if (!step) throw new HttpError(404, "Step not found");
    const body = z
      .object({ statement: z.string().trim().min(1).max(1000), expected: z.string().max(500).nullish(), figmaUrl: z.string().max(500).nullish() })
      .parse(req.body);
    const idea = await createIdea(db(), ws(req), userId(req), { flowId: flow.id, nodeId, ...body });
    await log(req, `added an idea for ${step.name}: “${body.statement.slice(0, 80)}”`, `/flows/${flow.id}/steps/${nodeId}`);
    return { idea };
  });

  r.patch("/v1/ideas/:id", async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    const body = z
      .object({
        status: IdeaStatusIn.optional(),
        shippedAt: Day.nullish(),
        statement: z.string().max(1000).optional(),
        expected: z.string().max(500).nullish(),
        figmaUrl: z.string().max(500).nullish(),
        link: AppLink.optional(),
      })
      .parse(req.body);
    const { link, ...input } = body;
    const idea = await updateIdea(db(), orgId(req), id, input);
    if (input.status) {
      const verb = { idea: "moved back to ideas", designing: "started designing", shipped: "shipped" }[input.status];
      await log(req, `${verb} “${idea.statement.slice(0, 80)}”`, link);
    }
    return { idea };
  });

  r.delete("/v1/ideas/:id", async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await deleteIdea(db(), orgId(req), id))) throw new HttpError(404, "Idea not found");
    return { ok: true };
  });

  /* ---------------- research ---------------- */

  r.get("/v1/research", async (req) => {
    const q = z.object({ status: z.enum(["unlinked", "suggested", "confirmed"]).optional() }).parse(req.query);
    const [notes, steps] = await Promise.all([listNotes(db(), orgId(req), { status: q.status }), stepChoices(db(), orgId(req))]);
    return { notes, steps };
  });

  r.post("/v1/research", async (req) => {
    need(req, "editor");
    const body = z.object({ text: z.string().trim().min(1).max(5000), sourceLabel: z.string().max(120).nullish(), nodeId: uuid.nullish() }).parse(req.body);
    const note = await addNote(db(), ws(req), userId(req), body);
    await log(req, "added a research note", "/research");
    return { note };
  });

  r.post("/v1/research/import", { bodyLimit: MAX_UPLOAD }, async (req) => {
    need(req, "editor");
    const body = z.object({ csv: z.string().min(1), source: z.string().max(120).nullish() }).parse(req.body);
    const res = await importNotes(db(), ws(req), userId(req), body.csv, body.source);
    await log(req, `imported ${res.added} research notes`, "/research");
    return res;
  });

  r.post("/v1/research/:id/link", async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { nodeId } = z.object({ nodeId: z.union([uuid, z.literal("keep"), z.null()]) }).parse(req.body);
    await linkNote(db(), ws(req), userId(req), id, nodeId);
    return { ok: true };
  });

  r.delete("/v1/research/:id", async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await deleteNote(db(), orgId(req), id))) throw new HttpError(404, "Note not found");
    return { ok: true };
  });

  /* ---------------- studies and research requests ---------------- */

  const StudyTypeIn = z.enum(["interviews", "usability", "benchmarking", "survey", "field_visit", "analytics", "other"]);
  const StudyStatusIn = z.enum(["planned", "in_progress", "published"]);
  const dateIn = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish();
  const idIn = z.string().max(64).nullish();
  const StudyIn = z.object({
    title: z.string().max(200),
    type: StudyTypeIn,
    status: StudyStatusIn,
    objective: z.string().max(5000).nullish(),
    process: z.string().max(5000).nullish(),
    researcherId: z.string().max(64).nullish(),
    startDate: dateIn,
    endDate: dateIn,
    featureName: z.string().max(120).nullish(),
    links: z.array(z.object({ flowId: uuid, nodeId: uuid.nullish().transform((v) => v ?? null) })).max(100).default([]),
    sources: z
      .array(
        z.object({
          id: idIn,
          kind: z.enum(["video", "audio", "figjam", "sheet", "doc", "slides", "link", "other"]),
          title: z.string().max(300).default(""),
          url: z.string().max(2000).nullish().transform((v) => v ?? null),
          note: z.string().max(300).nullish().transform((v) => v ?? null),
        }),
      )
      .max(100)
      .default([]),
    findings: z
      .array(
        z.object({
          id: idIn,
          statement: z.string().max(1000).default(""),
          detail: z.string().max(5000).nullish().transform((v) => v ?? null),
          flowId: uuid.nullish().transform((v) => v ?? null),
          nodeId: uuid.nullish().transform((v) => v ?? null),
          evidence: z
            .array(z.object({ sourceId: idIn, label: z.string().max(60).nullish(), at: z.string().max(20).nullish(), quote: z.string().max(1500).nullish() }))
            .max(30)
            .default([]),
        }),
      )
      .max(100)
      .default([]),
    suggestions: z
      .array(z.object({ id: idIn, text: z.string().max(1000).default(""), findingId: idIn.transform((v) => v ?? null), status: z.enum(["new", "in_design", "shipped", "dropped"]).default("new") }))
      .max(100)
      .default([]),
    metrics: z
      .array(z.object({ id: idIn, label: z.string().max(120).default(""), value: z.string().max(60).default(""), note: z.string().max(200).nullish().transform((v) => v ?? null) }))
      .max(50)
      .default([]),
  });

  r.get("/v1/studies", async (req) => {
    const q = z.object({ type: StudyTypeIn.optional(), status: StudyStatusIn.optional(), flowId: uuid.optional(), q: z.string().max(200).optional() }).parse(req.query);
    return { studies: await listStudies(db(), orgId(req), q) };
  });

  /** Everything the study editor and request form need to pick from. */
  r.get("/v1/research/options", async (req) => {
    const [steps, members] = await Promise.all([stepChoices(db(), orgId(req)), listMembers(db(), orgId(req))]);
    return { steps, members: members.map((m) => ({ id: m.userId, name: m.name })), ai: aiEnabled(ai) };
  });

  r.get("/v1/studies/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const study = await getStudy(db(), orgId(req), id);
    if (!study) throw new HttpError(404, "Study not found");
    return { study };
  });

  r.post("/v1/studies", { bodyLimit: MAX_UPLOAD }, async (req) => {
    need(req, "editor");
    return { study: await createStudy(db(), ws(req), userId(req), StudyIn.parse(req.body)) };
  });

  r.put("/v1/studies/:id", { bodyLimit: MAX_UPLOAD }, async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    await updateStudy(db(), ws(req), userId(req), id, StudyIn.parse(req.body));
    return { ok: true };
  });

  r.delete("/v1/studies/:id", async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await deleteStudy(db(), orgId(req), id))) throw new HttpError(404, "Study not found");
    return { ok: true };
  });

  r.post("/v1/research/sample", async (req) => {
    need(req, "editor");
    return createSampleResearch(db(), ws(req), req.ctx.user);
  });

  r.get("/v1/flows/:id/steps/:nodeId/research", async (req) => {
    const { nodeId } = z.object({ id: uuid, nodeId: uuid }).parse(req.params);
    return { research: await researchForStep(db(), orgId(req), nodeId) };
  });

  /** Free AI: draft findings from pasted notes or a transcript. Nothing is saved. */
  r.post("/v1/research/draft-findings", { bodyLimit: MAX_UPLOAD }, async (req) => {
    need(req, "editor");
    const body = z.object({ text: z.string().max(100_000), flowIds: z.array(uuid).max(20).default([]) }).parse(req.body);
    const steps = (await stepChoices(db(), orgId(req))).filter((s) => !body.flowIds.length || body.flowIds.includes(s.flowId));
    const draft = await draftFindings(ai, { text: body.text, steps: [...new Set(steps.map((s) => s.name))] });
    const byName = new Map(steps.map((s) => [s.name.toLowerCase(), s]));
    return {
      findings: draft.findings.map((f) => {
        const step = f.step ? byName.get(f.step.toLowerCase()) : undefined;
        return { ...f, flowId: step?.flowId ?? null, nodeId: step?.nodeId ?? null };
      }),
      suggestions: draft.suggestions,
    };
  });

  const RequestTypeIn = z.enum(["usability", "interviews", "benchmarking", "survey", "field_visit", "not_sure"]);
  r.get("/v1/research/requests", async (req) => ({ requests: await listRequests(db(), orgId(req)) }));

  r.post("/v1/research/requests", async (req) => {
    const body = z
      .object({
        type: RequestTypeIn,
        question: z.string().max(500),
        decision: z.string().max(1000).nullish(),
        context: z.string().max(3000).nullish(),
        flowId: uuid.nullish(),
        nodeIds: z.array(uuid).max(50).default([]),
        featureName: z.string().max(120).nullish(),
        neededBy: dateIn,
        priority: z.enum(["low", "normal", "high"]).default("normal"),
      })
      .parse(req.body);
    return { request: await createRequest(db(), ws(req), userId(req), body) };
  });

  r.patch("/v1/research/requests/:id", async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    const body = z
      .object({ status: z.enum(["new", "planned", "in_progress", "done", "declined"]).optional(), assigneeId: z.string().max(64).nullish() })
      .parse(req.body);
    await updateRequest(db(), ws(req), userId(req), id, body);
    return { ok: true };
  });

  r.post("/v1/research/requests/:id/start", async (req) => {
    need(req, "editor");
    const { id } = z.object({ id: uuid }).parse(req.params);
    return { study: await startStudyFromRequest(db(), ws(req), userId(req), id) };
  });

  /* ---------------- Ask Loupe ---------------- */

  r.get("/v1/ask", async (req) => ({ ai: aiEnabled(ai), starters: await askStarters(db(), orgId(req)) }));

  r.post("/v1/ask", async (req) => {
    const { question } = z.object({ question: z.string().max(2000) }).parse(req.body);
    return askLoupe(db(), orgId(req), ai, question);
  });

  /* ---------------- comments ---------------- */

  r.post("/v1/comments", async (req) => {
    const body = z
      .object({
        targetType: z.enum(["flow", "surface"]),
        targetId: uuid,
        parentId: uuid.nullish(),
        body: z.string().trim().min(1).max(4000),
        link: AppLink,
      })
      .parse(req.body);
    let where = "a flow";
    if (body.targetType === "flow") {
      const flow = await getFlow(db(), orgId(req), body.targetId);
      where = flow?.name ?? where;
    } else {
      const [s] = await db()
        .select({ name: schema.productSurfaces.name })
        .from(schema.productSurfaces)
        .where(and(eq(schema.productSurfaces.id, body.targetId), eq(schema.productSurfaces.orgId, orgId(req))));
      where = s?.name ?? "a step";
    }
    const comment = await addComment(db(), ws(req), req.ctx.user, { ...body, where });
    return { comment };
  });

  r.post("/v1/comments/:id/resolve", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { resolved } = z.object({ resolved: z.boolean() }).parse(req.body);
    if (!(await setCommentResolved(db(), orgId(req), id, resolved))) throw new HttpError(404, "Thread not found");
    return { ok: true };
  });

  r.delete("/v1/comments/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await deleteComment(db(), ws(req), userId(req), id))) throw new HttpError(404, "Comment not found");
    return { ok: true };
  });

  /* ---------------- sample data ---------------- */

  r.post("/v1/demo", async (req) => {
    need(req, "editor");
    const res = await createDemoData(db(), ws(req), req.ctx.user);
    return res;
  });

}
