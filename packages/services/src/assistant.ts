/**
 * Read-only views of a workspace for AI assistants (the MCP server, later an in-app chat).
 * Each returns compact, JSON-friendly data with links back into Loupe, scoped to one org.
 */
import { and, desc, eq, ilike, or } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { flowAnalytics, flowSummaries, stepDetail } from "./analytics.js";
import { getFlow, listFlows, type FlowDetail } from "./flows.js";
import { listNotes } from "./research.js";
import { listIdeas } from "./ideas.js";
import { listExperiments } from "./experiments.js";
import { listActivity } from "./collab.js";

export interface AssistantCtx {
  db: Db;
  orgId: string;
  /** Base URL of the Loupe web app, for links. */
  webUrl: string;
}

const flowLink = (c: AssistantCtx, id: string) => `${c.webUrl}/flows/${id}`;
const stepLink = (c: AssistantCtx, flowId: string, nodeId: string) => `${c.webUrl}/flows/${flowId}/steps/${encodeURIComponent(nodeId)}`;

async function flowOrThrow(c: AssistantCtx, flowId: string): Promise<FlowDetail> {
  const flow = await getFlow(c.db, c.orgId, flowId).catch(() => undefined);
  if (!flow) throw new Error(`No flow with id "${flowId}". Call list_flows to see the flows in this workspace.`);
  return flow;
}

export async function assistantListFlows(c: AssistantCtx, opts: { includeArchived?: boolean } = {}) {
  const [flows, metrics] = await Promise.all([listFlows(c.db, c.orgId, 0), flowSummaries(c.db, c.orgId)]);
  return flows
    .filter((f) => opts.includeArchived || !f.archivedAt)
    .map((f) => {
      const m = metrics[f.id];
      return {
        id: f.id,
        name: f.name,
        area: f.area,
        source: f.built ? "built in Loupe" : `Figma: ${f.source.name}`,
        screens: f.screens,
        archived: !!f.archivedAt,
        last30Days: m?.anchor
          ? { conversionPct: m.conversion, changePts: m.change, biggestDrop: m.biggestDrop, dataUpTo: m.anchor }
          : null,
        url: flowLink(c, f.id),
      };
    });
}

/** Structure of a flow: main path in order, side screens, saved paths. */
export async function assistantGetFlow(c: AssistantCtx, flowId: string) {
  const flow = await flowOrThrow(c, flowId);
  const a = await flowAnalytics(c.db, c.orgId, flow, { days: 30 });
  return {
    id: flow.id,
    name: flow.name,
    area: flow.area,
    source: flow.built ? "built in Loupe" : `Figma: ${flow.source.name}`,
    archived: !!flow.archivedAt,
    mainPath: flow.mainPath.map((s, i) => ({ position: i + 1, stepId: s.id, name: s.name })),
    sideScreens: flow.sideScreens.map((s) => ({ stepId: s.id, name: s.name })),
    paths: a.paths.map((p) => ({ id: p.id, name: p.name, segment: p.segment, description: p.description, steps: p.nodeIds.length })),
    platforms: a.platforms,
    segments: a.segments,
    hasNumbers: a.hasData,
    url: flowLink(c, flow.id),
  };
}

/** Step-by-step funnel for a period, by platform, with trend, drop-offs and shipped changes. */
export async function assistantGetFunnel(
  c: AssistantCtx,
  input: { flowId: string; days?: number; month?: string | null; platform?: string | null; pathId?: string | null },
) {
  const flow = await flowOrThrow(c, input.flowId);
  const a = await flowAnalytics(c.db, c.orgId, flow, { days: input.days ?? 30, month: input.month, platform: input.platform, pathId: input.pathId });
  const name = new Map(a.steps.map((s) => [s.id, s.name]));
  const funnel = (f: NonNullable<typeof a.funnel>) => ({
    platform: f.platform,
    conversionPct: f.conversion,
    steps: f.steps.map((s) => ({
      stepId: s.key,
      name: name.get(s.key) ?? s.key,
      users: s.users,
      pctOfFirst: s.pct,
      dropFromPrevPct: s.dropFromPrev,
      leaveHerePct: s.leave,
      ...(s.rise != null
        ? { warning: `${s.rise}% more people than the step before: the steps' order or the data mapped to this step is off.` }
        : {}),
    })),
  });
  const pct = (v: number | null) => (v == null ? null : Math.round(v * 10000) / 100);
  const metrics = a.metrics.map((m) => ({
    name: m.name,
    unit: m.unit === "percent" ? "%" : m.unit === "money" ? "amount" : "count",
    value: m.unit === "percent" ? pct(m.value) : m.value,
    previousPeriod: m.unit === "percent" ? pct(m.previous) : m.previous,
    step: m.nodeId ? (flow.steps.find((s) => s.id === m.nodeId)?.name ?? null) : null,
    history: m.series.map((p) => ({ period: p.day, value: m.unit === "percent" ? pct(p.value) : p.value })),
  }));
  if (!a.hasData) {
    return {
      flow: flow.name,
      hasNumbers: false,
      note: "No numbers for this flow yet. Numbers come from a CSV, a Google Sheet or a reporting connector mapped to its steps in Loupe.",
      url: flowLink(c, flow.id),
    };
  }
  return {
    flow: flow.name,
    hasNumbers: true,
    period: {
      from: a.from,
      to: a.to,
      granularity: a.granularity,
      days: a.days,
      months: a.months,
      ...(a.granularity === "month"
        ? { monthsWithNumbers: a.monthsAvailable.map((m) => m.slice(0, 7)), monthStillFillingUp: a.partialMonth?.slice(0, 7) ?? null }
        : {}),
    },
    otherNumbers: metrics,
    path: a.path ? a.path.name : "Main path",
    funnel: a.funnel ? funnel(a.funnel) : null,
    byPlatform: a.byPlatform.map(funnel),
    previousPeriodConversionPct: a.previousConversion,
    changePts: a.change,
    biggestDrop: a.biggestDrop,
    platformOutliers: a.outliers.map((o) => ({ ...o, step: name.get(o.key) ?? o.key })),
    trend: a.trend.map((t) => ({ period: t.day, conversionPct: t.conversion, first: t.first, last: t.last })),
    trendPlatform: a.trendPlatform,
    shippedChanges: a.markers.map((m) => ({ date: m.day, change: m.statement, step: m.stepName })),
    url: flowLink(c, flow.id),
  };
}

/** One step: states and screens, numbers, ideas, research notes and tests. */
export async function assistantGetStep(c: AssistantCtx, input: { flowId: string; stepId: string; days?: number }) {
  const flow = await flowOrThrow(c, input.flowId);
  const d = await stepDetail(c.db, c.orgId, flow, input.stepId, input.days ?? 30);
  if (!d) throw new Error(`No step "${input.stepId}" in ${flow.name}. Call get_flow to see its steps.`);
  const surfaceIds = d.surface ? [d.surface.id] : [];
  const [notes, ideas, tests] = await Promise.all([
    listNotes(c.db, c.orgId, { surfaceIds }),
    d.surface ? listIdeas(c.db, c.orgId, { surfaceId: d.surface.id }) : Promise.resolve([]),
    listExperiments(c.db, c.orgId, flow, input.stepId),
  ]);
  return {
    flow: flow.name,
    step: d.step.name,
    stepId: d.step.id,
    position: d.position,
    onMainPath: d.onMainPath,
    previous: d.prev?.name ?? null,
    next: d.next?.name ?? null,
    screens: d.screens.map((s) => ({ name: s.name, state: s.label, platform: s.platform })),
    numbers: d.numbers.anchor
      ? {
          from: d.numbers.from,
          to: d.numbers.anchor,
          nextStep: d.numbers.nextName,
          rows: d.numbers.rows.map((r) => ({ platform: r.platform, users: r.users, reachedNext: r.next, toNextPct: r.rate })),
        }
      : null,
    ideas: ideas.map((i) => ({
      statement: i.statement,
      expected: i.expected,
      status: i.status,
      shippedAt: i.shippedAt,
      result: i.result,
      by: i.by,
    })),
    research: notes.map((n) => ({ text: n.text, source: n.sourceLabel, status: n.status, by: n.by })),
    tests: tests.map(compactTest),
    url: stepLink(c, flow.id, d.step.id),
  };
}

function compactTest(t: Awaited<ReturnType<typeof listExperiments>>[number]) {
  return {
    name: t.name,
    hypothesis: t.hypothesis,
    status: t.status,
    step: t.stepName,
    measuredTo: t.nextName,
    period: { from: t.from, to: t.to },
    leader: t.leader,
    hasNumbers: t.hasData,
    variants: t.variants.map((v) => ({
      name: v.name,
      users: v.users,
      toNextPct: v.rate,
      finishedPct: v.finishRate,
      liftPts: v.lift,
      pValue: v.p,
    })),
  };
}

export async function assistantListExperiments(c: AssistantCtx, input: { flowId?: string }) {
  const flows = input.flowId ? [await flowOrThrow(c, input.flowId)] : await allFlows(c);
  const out = [];
  for (const flow of flows) {
    for (const t of await listExperiments(c.db, c.orgId, flow)) out.push({ flow: flow.name, ...compactTest(t), url: stepLink(c, flow.id, t.nodeId) });
  }
  return out;
}

async function allFlows(c: AssistantCtx) {
  const list = (await listFlows(c.db, c.orgId, 0)).filter((f) => !f.archivedAt);
  const out: FlowDetail[] = [];
  for (const f of list) {
    const d = await getFlow(c.db, c.orgId, f.id);
    if (d) out.push(d);
  }
  return out;
}

/** Research notes and ideas containing a phrase (or the latest ones, with no query). */
export async function assistantSearchResearch(c: AssistantCtx, input: { query?: string; limit?: number }) {
  const limit = Math.min(Math.max(input.limit ?? 25, 1), 100);
  const q = input.query?.trim();
  const like = q ? `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%` : null;
  const notes = await listNotes(c.db, c.orgId);
  const matchedNotes = notes.filter((n) => !q || n.text.toLowerCase().includes(q.toLowerCase()) || n.sourceLabel?.toLowerCase().includes(q.toLowerCase()));
  const ideaRows = await c.db
    .select({ id: schema.ideas.id, statement: schema.ideas.statement, expected: schema.ideas.expected, status: schema.ideas.status })
    .from(schema.ideas)
    .where(and(eq(schema.ideas.orgId, c.orgId), like ? or(ilike(schema.ideas.statement, like), ilike(schema.ideas.expected, like)) : undefined))
    .orderBy(desc(schema.ideas.createdAt))
    .limit(limit);
  return {
    notes: matchedNotes.slice(0, limit).map((n) => ({
      text: n.text,
      source: n.sourceLabel,
      status: n.status,
      step: n.step ? { flow: n.step.flowName, step: n.step.name, url: stepLink(c, n.step.flowId, n.step.nodeId) } : null,
      by: n.by,
      added: n.createdAt,
    })),
    ideas: ideaRows,
  };
}

export async function assistantRecentActivity(c: AssistantCtx, input: { limit?: number }) {
  const rows = await listActivity(c.db, c.orgId, Math.min(Math.max(input.limit ?? 30, 1), 100));
  return rows.map((r) => ({
    when: r.createdAt,
    who: r.actor?.name ?? null,
    what: r.summary,
    url: r.link ? (r.link.startsWith("/") ? `${c.webUrl}${r.link}` : r.link) : null,
  }));
}



