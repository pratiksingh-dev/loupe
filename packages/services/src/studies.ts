/**
 * Research studies (objective → process → data points → findings → suggestions → associated data)
 * and research requests from PMs and designers. Studies are written by researchers; a finding
 * can point at a flow step, so steps show the research about them.
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  schema,
  type Db,
  type StudyEvidence,
  type StudyFinding,
  type StudyLink,
  type StudyMetric,
  type StudySource,
  type StudySuggestion,
} from "@loupe/db";
import { UserFacingError } from "./errors.js";
import { logActivity, notify } from "./collab.js";
import { stepChoices } from "./research.js";
import type { Workspace } from "./workspace.js";

export type StudyType = (typeof schema.studyType.enumValues)[number];
export type StudyStatus = (typeof schema.studyStatus.enumValues)[number];
export type RequestType = (typeof schema.researchRequestType.enumValues)[number];
export type RequestStatus = (typeof schema.researchRequestStatus.enumValues)[number];

export const STUDY_TYPE_LABEL: Record<StudyType, string> = {
  interviews: "User interviews",
  usability: "Usability test",
  benchmarking: "Benchmarking",
  survey: "Survey / NPS",
  field_visit: "Field visit",
  analytics: "Data deep-dive",
  other: "Other research",
};

/** What a researcher sends when saving a study. Ids are optional; new items get one. */
export interface StudyInput {
  title: string;
  type: StudyType;
  status: StudyStatus;
  objective?: string | null;
  process?: string | null;
  researcherId?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  featureName?: string | null;
  links?: StudyLink[];
  sources?: (Omit<StudySource, "id"> & { id?: string | null })[];
  findings?: (Omit<StudyFinding, "id" | "evidence"> & { id?: string | null; evidence?: Partial<StudyEvidence>[] })[];
  suggestions?: (Omit<StudySuggestion, "id"> & { id?: string | null })[];
  metrics?: (Omit<StudyMetric, "id"> & { id?: string | null })[];
}

const trimOrNull = (v: string | null | undefined, max = 5000) => {
  const s = (v ?? "").trim();
  return s ? s.slice(0, max) : null;
};
const newId = () => crypto.randomUUID();

/** Clean a study: give items ids, drop empty rows, and keep only links to this workspace's flows and steps. */
async function normalize(db: Db, orgId: string, input: StudyInput) {
  const title = trimOrNull(input.title, 200);
  if (!title) throw new UserFacingError("Give the study a title.");
  const choices = await stepChoices(db, orgId);
  const flowIds = new Set(choices.map((c) => c.flowId));
  const stepInFlow = new Set(choices.map((c) => `${c.flowId}|${c.nodeId}`));
  const nodeFlow = new Map(choices.map((c) => [c.nodeId, c.flowId]));
  const validLink = (flowId: string | null | undefined, nodeId: string | null | undefined) =>
    !!flowId && flowIds.has(flowId) && (!nodeId || stepInFlow.has(`${flowId}|${nodeId}`));

  const seen = new Set<string>();
  const links: StudyLink[] = [];
  for (const l of input.links ?? []) {
    const nodeId = l.nodeId || null;
    if (!validLink(l.flowId, nodeId)) continue;
    const key = `${l.flowId}|${nodeId ?? ""}`;
    if (!seen.has(key)) links.push({ flowId: l.flowId, nodeId }), seen.add(key);
  }

  const sources: StudySource[] = (input.sources ?? [])
    .map((s) => ({
      id: s.id || newId(),
      kind: s.kind,
      title: trimOrNull(s.title, 300) ?? "",
      url: safeUrl(s.url),
      note: trimOrNull(s.note, 300),
    }))
    .filter((s) => s.title || s.url)
    .map((s) => ({ ...s, title: s.title || hostOf(s.url) }));
  const sourceIds = new Set(sources.map((s) => s.id));

  const findings: StudyFinding[] = (input.findings ?? [])
    .map((f) => {
      const nodeId = f.nodeId || null;
      const flowId = f.flowId || (nodeId ? nodeFlow.get(nodeId) ?? null : null);
      const ok = validLink(flowId, nodeId);
      return {
        id: f.id || newId(),
        statement: trimOrNull(f.statement, 1000) ?? "",
        detail: trimOrNull(f.detail, 5000),
        flowId: ok ? flowId : null,
        nodeId: ok ? nodeId : null,
        evidence: (f.evidence ?? [])
          .map((e) => ({
            sourceId: e.sourceId && sourceIds.has(e.sourceId) ? e.sourceId : null,
            label: trimOrNull(e.label, 60),
            at: trimOrNull(e.at, 20),
            quote: trimOrNull(e.quote, 1500),
          }))
          .filter((e) => e.sourceId || e.label || e.at || e.quote),
      };
    })
    .filter((f) => f.statement);
  const findingIds = new Set(findings.map((f) => f.id));

  const suggestions: StudySuggestion[] = (input.suggestions ?? [])
    .map((s) => ({
      id: s.id || newId(),
      text: trimOrNull(s.text, 1000) ?? "",
      findingId: s.findingId && findingIds.has(s.findingId) ? s.findingId : null,
      status: s.status ?? "new",
    }))
    .filter((s) => s.text);

  const metrics: StudyMetric[] = (input.metrics ?? [])
    .map((m) => ({ id: m.id || newId(), label: trimOrNull(m.label, 120) ?? "", value: trimOrNull(m.value, 60) ?? "", note: trimOrNull(m.note, 200) }))
    .filter((m) => m.label && m.value);

  // Findings about a step also tag the study with that step.
  for (const f of findings) {
    if (!f.flowId) continue;
    const key = `${f.flowId}|${f.nodeId ?? ""}`;
    if (!seen.has(key)) links.push({ flowId: f.flowId, nodeId: f.nodeId }), seen.add(key);
  }

  return {
    title,
    type: input.type,
    status: input.status,
    objective: trimOrNull(input.objective),
    process: trimOrNull(input.process),
    researcherId: input.researcherId || null,
    startDate: input.startDate || null,
    endDate: input.endDate || null,
    featureName: trimOrNull(input.featureName, 120),
    links,
    sources,
    findings,
    suggestions,
    metrics,
  };
}

function safeUrl(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}
const hostOf = (url: string | null) => {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, "") : "Link";
  } catch {
    return "Link";
  }
};

async function assertMember(db: Db, orgId: string, userId: string | null) {
  if (!userId) return;
  const [m] = await db
    .select({ id: schema.memberships.id })
    .from(schema.memberships)
    .where(and(eq(schema.memberships.orgId, orgId), eq(schema.memberships.userId, userId)));
  if (!m) throw new UserFacingError("The researcher has to be a member of this workspace.");
}

export async function createStudy(db: Db, ws: Workspace, userId: string, input: StudyInput, opts: { requestId?: string; isSample?: boolean } = {}) {
  const data = await normalize(db, ws.orgId, input);
  await assertMember(db, ws.orgId, data.researcherId);
  const [row] = await db
    .insert(schema.studies)
    .values({ ...data, orgId: ws.orgId, createdBy: userId, isSample: !!opts.isSample })
    .returning({ id: schema.studies.id });
  if (opts.requestId) {
    await db
      .update(schema.researchRequests)
      .set({ studyId: row!.id, status: data.status === "published" ? "done" : "in_progress" })
      .where(and(eq(schema.researchRequests.id, opts.requestId), eq(schema.researchRequests.orgId, ws.orgId)));
  }
  if (!opts.isSample) await logActivity(db, ws.orgId, userId, `started the study “${data.title}”`, `/research/studies/${row!.id}`);
  return row!;
}

export async function updateStudy(db: Db, ws: Workspace, userId: string, studyId: string, input: StudyInput) {
  const [before] = await db
    .select({ status: schema.studies.status, title: schema.studies.title })
    .from(schema.studies)
    .where(and(eq(schema.studies.id, studyId), eq(schema.studies.orgId, ws.orgId)));
  if (!before) throw new UserFacingError("Study not found");
  const data = await normalize(db, ws.orgId, input);
  await assertMember(db, ws.orgId, data.researcherId);
  await db.update(schema.studies).set(data).where(eq(schema.studies.id, studyId));

  if (data.status === "published" && before.status !== "published") {
    await logActivity(db, ws.orgId, userId, `published the study “${data.title}”`, `/research/studies/${studyId}`);
    // Close the request it answers and tell whoever asked.
    const reqs = await db
      .update(schema.researchRequests)
      .set({ status: "done" })
      .where(and(eq(schema.researchRequests.orgId, ws.orgId), eq(schema.researchRequests.studyId, studyId)))
      .returning({ requestedBy: schema.researchRequests.requestedBy });
    await notify(
      db,
      ws.orgId,
      reqs.map((r) => r.requestedBy).filter((u): u is string => !!u && u !== userId),
      `The research you asked for is published: “${data.title}”`,
      `/research/studies/${studyId}`,
    );
  }
}

export async function deleteStudy(db: Db, orgId: string, studyId: string) {
  const res = await db
    .delete(schema.studies)
    .where(and(eq(schema.studies.id, studyId), eq(schema.studies.orgId, orgId)))
    .returning({ id: schema.studies.id });
  return res.length > 0;
}

export interface StudySummary {
  id: string;
  title: string;
  type: StudyType;
  status: StudyStatus;
  startDate: string | null;
  endDate: string | null;
  featureName: string | null;
  researcher: { id: string; name: string } | null;
  flows: { id: string; name: string }[];
  counts: { sources: number; findings: number; suggestions: number };
  topFindings: string[];
  isSample: boolean;
  updatedAt: Date;
}

/** The research library: newest first, filtered by type, status, flow and words. */
export async function listStudies(
  db: Db,
  orgId: string,
  filter: { type?: StudyType; status?: StudyStatus; flowId?: string; q?: string } = {},
): Promise<StudySummary[]> {
  const conds = [eq(schema.studies.orgId, orgId)];
  if (filter.type) conds.push(eq(schema.studies.type, filter.type));
  if (filter.status) conds.push(eq(schema.studies.status, filter.status));
  if (filter.flowId) conds.push(sql`${schema.studies.links} @> ${JSON.stringify([{ flowId: filter.flowId }])}::jsonb`);
  const q = filter.q?.trim();
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    conds.push(
      sql`(${schema.studies.title} ilike ${like} or ${schema.studies.objective} ilike ${like} or ${schema.studies.featureName} ilike ${like} or ${schema.studies.findings}::text ilike ${like})`,
    );
  }
  const rows = await db
    .select({ s: schema.studies, researcherName: schema.users.name })
    .from(schema.studies)
    .leftJoin(schema.users, eq(schema.users.id, schema.studies.researcherId))
    .where(and(...conds))
    .orderBy(desc(schema.studies.updatedAt));
  const flowNames = await flowNameMap(db, orgId, rows.flatMap((r) => r.s.links.map((l) => l.flowId)));
  return rows.map(({ s, researcherName }) => ({
    id: s.id,
    title: s.title,
    type: s.type,
    status: s.status,
    startDate: s.startDate,
    endDate: s.endDate,
    featureName: s.featureName,
    researcher: s.researcherId && researcherName ? { id: s.researcherId, name: researcherName } : null,
    flows: [...new Set(s.links.map((l) => l.flowId))].map((id) => ({ id, name: flowNames.get(id) ?? "Flow" })),
    counts: { sources: s.sources.length, findings: s.findings.length, suggestions: s.suggestions.length },
    topFindings: s.findings.slice(0, 2).map((f) => f.statement),
    isSample: s.isSample,
    updatedAt: s.updatedAt,
  }));
}

async function flowNameMap(db: Db, orgId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map<string, string>();
  const rows = await db
    .select({ id: schema.flows.id, name: schema.flows.name })
    .from(schema.flows)
    .where(and(eq(schema.flows.orgId, orgId), inArray(schema.flows.id, unique)));
  return new Map(rows.map((r) => [r.id, r.name]));
}

async function nodeNameMap(db: Db, orgId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map<string, string>();
  const rows = await db
    .select({ id: schema.designNodes.id, name: schema.designNodes.name })
    .from(schema.designNodes)
    .where(and(eq(schema.designNodes.orgId, orgId), inArray(schema.designNodes.id, unique)));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** A full study with flow/step names, the researcher, and the request it answers. */
export async function getStudy(db: Db, orgId: string, studyId: string) {
  const [row] = await db
    .select({ s: schema.studies, researcherName: schema.users.name })
    .from(schema.studies)
    .leftJoin(schema.users, eq(schema.users.id, schema.studies.researcherId))
    .where(and(eq(schema.studies.id, studyId), eq(schema.studies.orgId, orgId)));
  if (!row) return undefined;
  const s = row.s;
  const flowNames = await flowNameMap(db, orgId, [...s.links.map((l) => l.flowId), ...s.findings.map((f) => f.flowId).filter((x): x is string => !!x)]);
  const nodeNames = await nodeNameMap(db, orgId, [
    ...s.links.map((l) => l.nodeId).filter((x): x is string => !!x),
    ...s.findings.map((f) => f.nodeId).filter((x): x is string => !!x),
  ]);
  const [request] = await db
    .select({ id: schema.researchRequests.id, question: schema.researchRequests.question, requestedBy: schema.users.name })
    .from(schema.researchRequests)
    .leftJoin(schema.users, eq(schema.users.id, schema.researchRequests.requestedBy))
    .where(and(eq(schema.researchRequests.orgId, orgId), eq(schema.researchRequests.studyId, s.id)))
    .limit(1);
  const linkView = (flowId: string | null, nodeId: string | null) =>
    flowId ? { flowId, flowName: flowNames.get(flowId) ?? "Flow", nodeId, nodeName: nodeId ? (nodeNames.get(nodeId) ?? null) : null } : null;
  return {
    ...s,
    researcher: s.researcherId && row.researcherName ? { id: s.researcherId, name: row.researcherName } : null,
    request: request ?? null,
    linkViews: s.links.map((l) => linkView(l.flowId, l.nodeId)!),
    findingSteps: Object.fromEntries(s.findings.map((f) => [f.id, linkView(f.flowId, f.nodeId)])),
  };
}

/** Research about one flow step: findings pointing at it, and studies tagged with it. */
export async function researchForStep(db: Db, orgId: string, nodeId: string) {
  const rows = await db
    .select({ id: schema.studies.id, title: schema.studies.title, type: schema.studies.type, status: schema.studies.status, findings: schema.studies.findings, endDate: schema.studies.endDate })
    .from(schema.studies)
    .where(
      and(
        eq(schema.studies.orgId, orgId),
        sql`(${schema.studies.links} @> ${JSON.stringify([{ nodeId }])}::jsonb or ${schema.studies.findings} @> ${JSON.stringify([{ nodeId }])}::jsonb)`,
      ),
    )
    .orderBy(desc(schema.studies.updatedAt));
  return rows.map((r) => ({
    studyId: r.id,
    title: r.title,
    type: r.type,
    status: r.status,
    endDate: r.endDate,
    findings: r.findings.filter((f) => f.nodeId === nodeId).map((f) => ({ id: f.id, statement: f.statement, quote: f.evidence.find((e) => e.quote)?.quote ?? null })),
  }));
}

/* ---------------- Requests ---------------- */

export const REQUEST_TYPE_LABEL: Record<RequestType, string> = {
  usability: "Usability test",
  interviews: "User interviews",
  benchmarking: "Benchmarking",
  survey: "Survey",
  field_visit: "Field visit",
  not_sure: "Not sure — help me decide",
};

export interface RequestInput {
  type: RequestType;
  question: string;
  decision?: string | null;
  context?: string | null;
  flowId?: string | null;
  nodeIds?: string[];
  featureName?: string | null;
  neededBy?: string | null;
  priority?: "low" | "normal" | "high";
}

export async function createRequest(db: Db, ws: Workspace, userId: string, input: RequestInput) {
  const question = trimOrNull(input.question, 500);
  if (!question) throw new UserFacingError("Say what you want to learn.");
  const choices = await stepChoices(db, ws.orgId);
  const flowId = input.flowId && choices.some((c) => c.flowId === input.flowId) ? input.flowId : null;
  const nodeIds = flowId ? (input.nodeIds ?? []).filter((n) => choices.some((c) => c.flowId === flowId && c.nodeId === n)) : [];
  const featureName = trimOrNull(input.featureName, 120);
  if (!flowId && !featureName) throw new UserFacingError("Pick the flow it's about, or name the new feature.");
  const [row] = await db
    .insert(schema.researchRequests)
    .values({
      orgId: ws.orgId,
      type: input.type,
      question,
      decision: trimOrNull(input.decision, 1000),
      context: trimOrNull(input.context, 3000),
      flowId,
      nodeIds,
      featureName,
      neededBy: input.neededBy || null,
      priority: input.priority ?? "normal",
      requestedBy: userId,
    })
    .returning({ id: schema.researchRequests.id });
  await logActivity(db, ws.orgId, userId, `asked for research: “${question}”`, `/research/requests`);
  return row!;
}

export async function listRequests(db: Db, orgId: string) {
  const assignee = sql<string | null>`(select name from users where users.id = ${schema.researchRequests.assigneeId})`;
  const rows = await db
    .select({ r: schema.researchRequests, requesterName: schema.users.name, assigneeName: assignee, studyTitle: schema.studies.title })
    .from(schema.researchRequests)
    .leftJoin(schema.users, eq(schema.users.id, schema.researchRequests.requestedBy))
    .leftJoin(schema.studies, eq(schema.studies.id, schema.researchRequests.studyId))
    .where(eq(schema.researchRequests.orgId, orgId))
    .orderBy(desc(schema.researchRequests.createdAt));
  const flowNames = await flowNameMap(db, orgId, rows.map((r) => r.r.flowId).filter((x): x is string => !!x));
  const nodeNames = await nodeNameMap(db, orgId, rows.flatMap((r) => r.r.nodeIds));
  return rows.map(({ r, requesterName, assigneeName, studyTitle }) => ({
    ...r,
    requester: requesterName,
    assignee: assigneeName,
    flowName: r.flowId ? (flowNames.get(r.flowId) ?? null) : null,
    stepNames: r.nodeIds.map((n) => nodeNames.get(n)).filter((x): x is string => !!x),
    studyTitle,
  }));
}

export async function updateRequest(
  db: Db,
  ws: Workspace,
  userId: string,
  requestId: string,
  patch: { status?: RequestStatus; assigneeId?: string | null },
) {
  const [r] = await db
    .select()
    .from(schema.researchRequests)
    .where(and(eq(schema.researchRequests.id, requestId), eq(schema.researchRequests.orgId, ws.orgId)));
  if (!r) throw new UserFacingError("Request not found");
  if (patch.assigneeId) await assertMember(db, ws.orgId, patch.assigneeId);
  await db
    .update(schema.researchRequests)
    .set({ ...(patch.status ? { status: patch.status } : {}), ...(patch.assigneeId !== undefined ? { assigneeId: patch.assigneeId } : {}) })
    .where(eq(schema.researchRequests.id, r.id));
  if (patch.status && patch.status !== r.status && r.requestedBy && r.requestedBy !== userId) {
    const word = { new: "reopened", planned: "planned", in_progress: "started", done: "finished", declined: "declined" }[patch.status];
    await notify(db, ws.orgId, [r.requestedBy], `Your research request was ${word}: “${r.question}”`, `/research/requests`);
  }
}

/** Turn a request into a planned study, pre-filled from what was asked. */
export async function startStudyFromRequest(db: Db, ws: Workspace, userId: string, requestId: string) {
  const [r] = await db
    .select()
    .from(schema.researchRequests)
    .where(and(eq(schema.researchRequests.id, requestId), eq(schema.researchRequests.orgId, ws.orgId)));
  if (!r) throw new UserFacingError("Request not found");
  if (r.studyId) return { id: r.studyId };
  const type: StudyType = r.type === "not_sure" ? "other" : r.type;
  const links: StudyLink[] = r.flowId ? (r.nodeIds.length ? r.nodeIds.map((n) => ({ flowId: r.flowId!, nodeId: n })) : [{ flowId: r.flowId, nodeId: null }]) : [];
  const study = await createStudy(
    db,
    ws,
    userId,
    {
      title: r.question.length > 80 ? `${r.question.slice(0, 77)}…` : r.question,
      type,
      status: "in_progress",
      objective: [r.question, r.decision ? `Decision it informs: ${r.decision}` : null].filter(Boolean).join("\n\n"),
      researcherId: userId,
      featureName: r.featureName,
      links,
    },
    { requestId: r.id },
  );
  if (r.assigneeId !== userId) await db.update(schema.researchRequests).set({ assigneeId: userId }).where(eq(schema.researchRequests.id, r.id));
  return study;
}
