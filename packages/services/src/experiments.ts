/**
 * A/B tests on a step. The data's variant column feeds them (segment "ab:<key>"); results
 * compare each variant with the control on reaching the next step and finishing the flow.
 */
import { and, asc, eq, gte, inArray, lte, max } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { nodeSurfaces } from "./analytics.js";
import { getFlow, nodesById, type FlowDetail } from "./flows.js";
import { UserFacingError } from "./errors.js";
import { dailyValues, round1, twoProportionP, VARIANT_PREFIX, type MetricRow } from "./funnel-data.js";
import type { Workspace } from "./workspace.js";

export interface VariantInput {
  key: string;
  name?: string | null;
  nodeId?: string | null;
}

export interface ExperimentInput {
  name: string;
  hypothesis?: string | null;
  startedAt: string;
  endedAt?: string | null;
  status?: "running" | "ended";
  variants: VariantInput[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

async function clean(db: Db, orgId: string, input: ExperimentInput) {
  const name = input.name.trim();
  if (!name) throw new UserFacingError("Name the test.");
  if (!DAY.test(input.startedAt)) throw new UserFacingError("Pick the day the test started.");
  if (input.endedAt && (!DAY.test(input.endedAt) || input.endedAt < input.startedAt)) throw new UserFacingError("The end day must be after the start day.");
  const seen = new Set<string>();
  const variants = [];
  for (const v of input.variants) {
    const key = v.key.trim();
    if (!key || seen.has(key.toLowerCase())) continue;
    seen.add(key.toLowerCase());
    variants.push({ key, name: v.name?.trim() || key, nodeId: v.nodeId || null });
  }
  if (variants.length < 2) throw new UserFacingError("Add at least two variants: the control and one change.");
  const screens = variants.map((v) => v.nodeId).filter((x): x is string => !!x);
  if (screens.length) {
    const found = await db.select({ id: schema.designNodes.id }).from(schema.designNodes).where(and(eq(schema.designNodes.orgId, orgId), inArray(schema.designNodes.id, screens)));
    if (found.length !== new Set(screens).size) throw new UserFacingError("One of those screens isn't in this workspace.");
  }
  return {
    name: name.slice(0, 120),
    hypothesis: input.hypothesis?.trim() || null,
    startedAt: input.startedAt,
    endedAt: input.endedAt || null,
    status: input.status ?? (input.endedAt ? "ended" : "running"),
    variants,
  } as const;
}

export async function createExperiment(db: Db, ws: Workspace, userId: string, flowId: string, nodeId: string, input: ExperimentInput) {
  const flow = await getFlow(db, ws.orgId, flowId);
  if (!flow || ![...flow.mainPath, ...flow.sideScreens].some((s) => s.id === nodeId)) throw new UserFacingError("Step not found");
  const values = await clean(db, ws.orgId, input);
  const [row] = await db
    .insert(schema.experiments)
    .values({ orgId: ws.orgId, flowId, nodeId, createdBy: userId, ...values, variants: [...values.variants] })
    .returning({ id: schema.experiments.id });
  return row!;
}

export async function updateExperiment(db: Db, orgId: string, id: string, input: ExperimentInput) {
  const values = await clean(db, orgId, input);
  const res = await db
    .update(schema.experiments)
    .set({ ...values, variants: [...values.variants] })
    .where(and(eq(schema.experiments.id, id), eq(schema.experiments.orgId, orgId)))
    .returning({ flowId: schema.experiments.flowId, nodeId: schema.experiments.nodeId });
  if (!res.length) throw new UserFacingError("Test not found");
  return res[0]!;
}

export async function deleteExperiment(db: Db, orgId: string, id: string) {
  const res = await db
    .delete(schema.experiments)
    .where(and(eq(schema.experiments.id, id), eq(schema.experiments.orgId, orgId)))
    .returning({ flowId: schema.experiments.flowId, nodeId: schema.experiments.nodeId, name: schema.experiments.name });
  return res[0];
}

export interface VariantResult {
  key: string;
  name: string;
  nodeId: string | null;
  thumbnailUrl: string | null;
  users: number;
  next: number | null;
  rate: number | null;
  finished: number | null;
  finishRate: number | null;
  /** Points vs the control (first variant). */
  lift: number | null;
  /** Two-sided p-value of the next-step rate vs the control. */
  p: number | null;
}

export interface ExperimentResult {
  id: string;
  name: string;
  hypothesis: string | null;
  status: "running" | "ended";
  startedAt: string;
  endedAt: string | null;
  nodeId: string;
  stepName: string;
  nextName: string | null;
  endName: string | null;
  from: string;
  to: string | null;
  variants: VariantResult[];
  /** A variant clearly ahead of the control (p < 0.05), if any. */
  leader: string | null;
  hasData: boolean;
}

/** Every test on a flow (or one step), with its numbers. */
export async function listExperiments(db: Db, orgId: string, flow: FlowDetail, nodeId?: string): Promise<ExperimentResult[]> {
  const rows = await db
    .select()
    .from(schema.experiments)
    .where(and(eq(schema.experiments.orgId, orgId), eq(schema.experiments.flowId, flow.id), ...(nodeId ? [eq(schema.experiments.nodeId, nodeId)] : [])))
    .orderBy(asc(schema.experiments.status), asc(schema.experiments.startedAt));
  if (!rows.length) return [];
  const main = flow.mainPath;
  const names = new Map([...flow.mainPath, ...flow.sideScreens].map((s) => [s.id, s.name]));
  const thumbs = await nodesById(db, rows.flatMap((r) => r.variants.map((v) => v.nodeId).filter((x): x is string => !!x)));
  const out: ExperimentResult[] = [];
  for (const e of rows) {
    const i = main.findIndex((s) => s.id === e.nodeId);
    const next = i >= 0 && i < main.length - 1 ? main[i + 1]! : null;
    const end = i >= 0 && i < main.length - 1 ? main.at(-1)! : null;
    const surfaceOf = await nodeSurfaces(db, orgId, [e.nodeId, ...(next ? [next.id] : []), ...(end ? [end.id] : [])]);
    const sStep = surfaceOf.get(e.nodeId);
    const sNext = next ? surfaceOf.get(next.id) : undefined;
    const sEnd = end ? surfaceOf.get(end.id) : undefined;
    const surfaces = [sStep, sNext, sEnd].filter((x): x is string => !!x);
    let to = e.endedAt;
    if (!to && surfaces.length) {
      const [m] = await db.select({ d: max(schema.surfaceMetrics.day) }).from(schema.surfaceMetrics).where(and(eq(schema.surfaceMetrics.orgId, orgId), inArray(schema.surfaceMetrics.surfaceId, surfaces)));
      to = m?.d ?? null;
    }
    const raw: MetricRow[] =
      surfaces.length && to
        ? await db
            .select({ surfaceId: schema.surfaceMetrics.surfaceId, platform: schema.surfaceMetrics.platform, segment: schema.surfaceMetrics.segment, day: schema.surfaceMetrics.day, users: schema.surfaceMetrics.users })
            .from(schema.surfaceMetrics)
            .where(
              and(
                eq(schema.surfaceMetrics.orgId, orgId),
                inArray(schema.surfaceMetrics.surfaceId, surfaces),
                inArray(schema.surfaceMetrics.segment, e.variants.map((v) => `${VARIANT_PREFIX}${v.key}`)),
                gte(schema.surfaceMetrics.day, e.startedAt),
                lte(schema.surfaceMetrics.day, to),
              ),
            )
        : [];
    const total = (seg: string, sid?: string) => {
      if (!sid) return null;
      const rows = dailyValues(raw, seg).filter((r) => r.surfaceId === sid);
      // Per-platform rows win over an "all" row for the same day, as everywhere else.
      const days = new Map<string, { all: number | null; split: number }>();
      for (const r of rows) {
        const d = days.get(r.day) ?? { all: null, split: 0 };
        if (r.platform === "all") d.all = (d.all ?? 0) + r.users;
        else d.split += r.users;
        days.set(r.day, d);
      }
      if (!days.size) return null;
      return [...days.values()].reduce((n, d) => n + (d.split || d.all || 0), 0);
    };
    const variants: VariantResult[] = e.variants.map((v) => {
      const seg = `${VARIANT_PREFIX}${v.key}`;
      const users = total(seg, sStep) ?? 0;
      const n = total(seg, sNext);
      const f = total(seg, sEnd);
      return {
        key: v.key,
        name: v.name,
        nodeId: v.nodeId,
        thumbnailUrl: v.nodeId ? (thumbs.get(v.nodeId)?.thumbnailUrl ?? null) : null,
        users,
        next: n,
        rate: n !== null && users ? round1((100 * n) / users) : null,
        finished: f,
        finishRate: f !== null && users ? round1((100 * f) / users) : null,
        lift: null,
        p: null,
      };
    });
    const control = variants[0]!;
    for (const v of variants.slice(1)) {
      if (v.rate !== null && control.rate !== null) v.lift = round1(v.rate - control.rate);
      if (v.next !== null && control.next !== null) v.p = twoProportionP(control.users, control.next, v.users, v.next);
    }
    const winners = variants.slice(1).filter((v) => v.p !== null && v.p < 0.05 && (v.lift ?? 0) > 0);
    out.push({
      id: e.id,
      name: e.name,
      hypothesis: e.hypothesis,
      status: e.status,
      startedAt: e.startedAt,
      endedAt: e.endedAt,
      nodeId: e.nodeId,
      stepName: names.get(e.nodeId) ?? "",
      nextName: next?.name ?? null,
      endName: end?.name ?? null,
      from: e.startedAt,
      to,
      variants,
      leader: winners.sort((a, b) => (b.lift ?? 0) - (a.lift ?? 0))[0]?.name ?? null,
      hasData: variants.some((v) => v.users > 0),
    });
  }
  return out;
}
