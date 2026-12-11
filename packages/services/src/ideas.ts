import { and, desc, eq, gte, inArray, lte, max } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { UserFacingError } from "./errors.js";
import { ensureSurface, nodeSurfaces } from "./analytics.js";
import { getFlow } from "./flows.js";
import { addDays, conversionBetween, dailyValues, round1 } from "./funnel-data.js";
import type { Workspace } from "./workspace.js";

export type IdeaStatus = "idea" | "designing" | "shipped";

const WINDOW = 14;
const figmaUrl = (u?: string | null) => {
  const s = u?.trim();
  if (!s) return null;
  if (!/^https:\/\/([\w-]+\.)?figma\.com\//.test(s)) throw new UserFacingError("The design link must be a figma.com link.");
  return s;
};

export async function createIdea(
  db: Db,
  ws: Workspace,
  userId: string,
  input: { flowId: string; nodeId: string; statement: string; expected?: string | null; figmaUrl?: string | null },
) {
  const statement = input.statement.trim();
  if (!statement) throw new UserFacingError("Describe the idea first.");
  const surfaceId = await ensureSurface(db, ws, input.nodeId, userId);
  const [row] = await db
    .insert(schema.ideas)
    .values({
      orgId: ws.orgId,
      surfaceId,
      flowId: input.flowId,
      statement: statement.slice(0, 1000),
      expected: input.expected?.trim().slice(0, 500) || null,
      figmaUrl: figmaUrl(input.figmaUrl),
      createdBy: userId,
    })
    .returning();
  return row!;
}

export async function updateIdea(
  db: Db,
  orgId: string,
  ideaId: string,
  input: { status?: IdeaStatus; shippedAt?: string | null; statement?: string; expected?: string | null; figmaUrl?: string | null },
) {
  const [idea] = await db.select().from(schema.ideas).where(and(eq(schema.ideas.id, ideaId), eq(schema.ideas.orgId, orgId)));
  if (!idea) throw new UserFacingError("Idea not found");
  const set: Partial<typeof schema.ideas.$inferInsert> = {};
  if (input.statement !== undefined) set.statement = input.statement.trim().slice(0, 1000) || idea.statement;
  if (input.expected !== undefined) set.expected = input.expected?.trim().slice(0, 500) || null;
  if (input.figmaUrl !== undefined) set.figmaUrl = figmaUrl(input.figmaUrl);
  if (input.status) {
    set.status = input.status;
    set.shippedAt = input.status === "shipped" ? (input.shippedAt || idea.shippedAt || new Date().toISOString().slice(0, 10)) : null;
  } else if (input.shippedAt && idea.status === "shipped") set.shippedAt = input.shippedAt;
  const [row] = await db.update(schema.ideas).set(set).where(eq(schema.ideas.id, ideaId)).returning();
  return row!;
}

export async function deleteIdea(db: Db, orgId: string, ideaId: string) {
  const res = await db
    .delete(schema.ideas)
    .where(and(eq(schema.ideas.id, ideaId), eq(schema.ideas.orgId, orgId)))
    .returning({ id: schema.ideas.id, statement: schema.ideas.statement });
  return res[0];
}

export interface IdeaResult {
  /** Share of people at the step who reach the next step, before and after shipping. */
  before: { rate: number; users: number; from: string; to: string } | null;
  after: { rate: number; users: number; from: string; to: string } | null;
  change: number | null;
  nextName: string | null;
  note: string | null;
}

export interface IdeaView {
  id: string;
  statement: string;
  expected: string | null;
  figmaUrl: string | null;
  status: IdeaStatus;
  shippedAt: string | null;
  by: string | null;
  createdAt: Date;
  flowId: string | null;
  result: IdeaResult | null;
}

/**
 * Before/after for a shipped idea: conversion from its step to the next step of the flow's
 * main path, in the 14 days before shipping vs the (up to) 14 days after.
 */
async function measure(db: Db, orgId: string, idea: typeof schema.ideas.$inferSelect): Promise<IdeaResult> {
  const none = (note: string, nextName: string | null = null): IdeaResult => ({ before: null, after: null, change: null, nextName, note });
  if (!idea.shippedAt || !idea.flowId) return none("Mark the day it shipped to measure it.");
  const flow = await getFlow(db, orgId, idea.flowId);
  if (!flow) return none("Its flow is gone.");
  const surfaceOf = await nodeSurfaces(db, orgId, flow.mainPath.map((s) => s.id));
  const i = flow.mainPath.findIndex((s) => surfaceOf.get(s.id) === idea.surfaceId);
  const next = i >= 0 ? flow.mainPath[i + 1] : undefined;
  const nextSurface = next ? surfaceOf.get(next.id) : undefined;
  if (!next || !nextSurface) return none("Measured as conversion to the next step, and this step has none on the main path.");
  const [{ d: anchor } = { d: null }] = await db
    .select({ d: max(schema.surfaceMetrics.day) })
    .from(schema.surfaceMetrics)
    .where(and(eq(schema.surfaceMetrics.orgId, orgId), inArray(schema.surfaceMetrics.surfaceId, [idea.surfaceId, nextSurface])));
  if (!anchor) return none("No numbers yet for this step.", next.name);
  const bFrom = addDays(idea.shippedAt, -WINDOW);
  const bTo = addDays(idea.shippedAt, -1);
  const aFrom = idea.shippedAt;
  const aTo = [addDays(idea.shippedAt, WINDOW - 1), anchor].sort()[0]!;
  const rows = await db
    .select({
      surfaceId: schema.surfaceMetrics.surfaceId,
      platform: schema.surfaceMetrics.platform,
      segment: schema.surfaceMetrics.segment,
      day: schema.surfaceMetrics.day,
      users: schema.surfaceMetrics.users,
    })
    .from(schema.surfaceMetrics)
    .where(
      and(
        eq(schema.surfaceMetrics.orgId, orgId),
        inArray(schema.surfaceMetrics.surfaceId, [idea.surfaceId, nextSurface]),
        gte(schema.surfaceMetrics.day, bFrom),
        lte(schema.surfaceMetrics.day, aTo),
      ),
    );
  const daily = dailyValues(rows, null);
  const b = conversionBetween(daily, bFrom, bTo, idea.surfaceId, nextSurface);
  const a = aFrom <= anchor ? conversionBetween(daily, aFrom, aTo, idea.surfaceId, nextSurface) : null;
  return {
    before: b ? { rate: b.rate, users: b.users, from: bFrom, to: bTo } : null,
    after: a ? { rate: a.rate, users: a.users, from: aFrom, to: aTo } : null,
    change: a && b ? round1(a.rate - b.rate) : null,
    nextName: next.name,
    note: !a ? "Waiting for numbers from after it shipped." : !b ? "No numbers from before it shipped." : null,
  };
}

export async function listIdeas(db: Db, orgId: string, filter: { surfaceId?: string; flowId?: string } = {}): Promise<IdeaView[]> {
  const rows = await db
    .select({ idea: schema.ideas, by: schema.users.name })
    .from(schema.ideas)
    .leftJoin(schema.users, eq(schema.users.id, schema.ideas.createdBy))
    .where(
      and(
        eq(schema.ideas.orgId, orgId),
        filter.surfaceId ? eq(schema.ideas.surfaceId, filter.surfaceId) : undefined,
        filter.flowId ? eq(schema.ideas.flowId, filter.flowId) : undefined,
      ),
    )
    .orderBy(desc(schema.ideas.createdAt));
  return Promise.all(
    rows.map(async ({ idea, by }) => ({
      id: idea.id,
      statement: idea.statement,
      expected: idea.expected,
      figmaUrl: idea.figmaUrl,
      status: idea.status,
      shippedAt: idea.shippedAt,
      by,
      createdAt: idea.createdAt,
      flowId: idea.flowId,
      result: idea.status === "shipped" ? await measure(db, orgId, idea) : null,
    })),
  );
}
