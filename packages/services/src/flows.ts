import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { randomUUID } from "node:crypto";
import { schema, type Db } from "@loupe/db";

export interface Graph {
  nodeIds: string[];
  edges: { from: string; to: string; trigger?: string }[];
  /** Flows built in Loupe keep their step order here; Figma flows derive it from prototype links. */
  main?: string[];
}

/** Design source that holds the flows and steps people build in Loupe (one per project). */
export const BOARD_KEY = "LoupeBoard";

export interface FlowStep {
  id: string;
  name: string;
  thumbnailUrl: string | null;
  /** The Figma frame shown for a step built in Loupe. */
  linkedNodeId?: string | null;
}

/** The happy path of a flow: stored for built flows, else derived from prototype links. */
export const mainPathOf = (startNodeId: string, g: Graph) =>
  g.main?.length ? g.main.filter((id) => g.nodeIds.includes(id)) : computeMainPath(startNodeId, g.edges);

export interface FlowSummary {
  id: string;
  name: string;
  area: string | null;
  /** Built in Loupe (editable) rather than read from a Figma file. */
  built: boolean;
  source: { id: string; name: string; externalKey: string; lastSyncedAt: Date | null };
  screens: number;
  branches: number;
  preview: FlowStep[]; // first few steps for the card
  archivedAt: Date | null;
}

export interface FlowDetail extends Omit<FlowSummary, "preview"> {
  steps: FlowStep[];
  edges: Graph["edges"];
  /** The happy path: follows real prototype links from the start screen. */
  mainPath: FlowStep[];
  /** Screens reachable in the flow but not on the main path (sheets, error states…). */
  sideScreens: FlowStep[];
}

/**
 * Main path = the longest chain of real prototype links starting at the flow's start
 * screen (ties go to prototype link order). Side sheets and back links fall off it.
 * Exact search for normal-sized flows; greedy "first unvisited link" for huge ones.
 */
export function computeMainPath(startId: string, edges: Graph["edges"], exactLimit = 40): string[] {
  const out = new Map<string, string[]>();
  for (const e of edges) out.set(e.from, [...(out.get(e.from) ?? []), e.to]);

  if (new Set(edges.flatMap((e) => [e.from, e.to])).size > exactLimit) {
    const path = [startId];
    const seen = new Set(path);
    for (let cur = startId; ; ) {
      const next = (out.get(cur) ?? []).find((t) => !seen.has(t));
      if (!next) return path;
      path.push(next);
      seen.add(next);
      cur = next;
    }
  }

  let best: string[] = [startId];
  const path = [startId];
  const seen = new Set(path);
  let budget = 50_000; // guards pathological graphs
  const dfs = (cur: string) => {
    if (--budget < 0) return;
    if (path.length > best.length) best = [...path];
    for (const next of out.get(cur) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      path.push(next);
      dfs(next);
      path.pop();
      seen.delete(next);
    }
  };
  dfs(startId);
  return best;
}

export async function nodesById(db: Db, ids: string[]) {
  if (!ids.length) return new Map<string, FlowStep>();
  const linked = alias(schema.designNodes, "linked");
  const rows = await db
    .select({
      id: schema.designNodes.id,
      name: schema.designNodes.name,
      own: schema.designNodes.thumbnailUrl,
      linkedNodeId: schema.designNodes.linkedNodeId,
      linkedThumb: linked.thumbnailUrl,
    })
    .from(schema.designNodes)
    .leftJoin(linked, eq(linked.id, schema.designNodes.linkedNodeId))
    .where(inArray(schema.designNodes.id, ids));
  return new Map(rows.map((r) => [r.id, { id: r.id, name: r.name, thumbnailUrl: r.linkedThumb ?? r.own, linkedNodeId: r.linkedNodeId }]));
}

const branchesOf = (g: Graph) => Math.max(g.edges.length - Math.max(g.nodeIds.length - 1, 0), 0);

/** Every flow in the workspace, newest files first, with preview thumbnails. */
export async function listFlows(db: Db, orgId: string, previewSize = 4): Promise<FlowSummary[]> {
  const rows = await db
    .select({ flow: schema.flows, source: schema.designSources })
    .from(schema.flows)
    .innerJoin(schema.designSources, eq(schema.designSources.id, schema.flows.sourceId))
    .where(and(eq(schema.flows.orgId, orgId), isNull(schema.flows.deletedAt)))
    .orderBy(desc(schema.designSources.lastSyncedAt), asc(schema.flows.name));

  const graphs = rows.map((r) => r.flow.graph as Graph);
  const order = (i: number) => {
    const g = graphs[i]!;
    const main = mainPathOf(rows[i]!.flow.startNodeId, g);
    return [...main, ...g.nodeIds.filter((id) => !main.includes(id))];
  };
  const byId = await nodesById(db, [...new Set(rows.flatMap((_, i) => order(i).slice(0, previewSize)))]);

  return rows.map(({ flow, source }, i) => {
    const g = graphs[i]!;
    return {
      id: flow.id,
      name: flow.name,
      area: flow.area,
      built: source.externalKey === BOARD_KEY,
      source: { id: source.id, name: source.name, externalKey: source.externalKey, lastSyncedAt: source.lastSyncedAt },
      screens: g.nodeIds.length,
      branches: branchesOf(g),
      preview: order(i).slice(0, previewSize).map((id) => byId.get(id)).filter((s): s is FlowStep => !!s),
      archivedAt: flow.archivedAt,
    };
  });
}

export async function getFlow(db: Db, orgId: string, flowId: string): Promise<FlowDetail | undefined> {
  const [row] = await db
    .select({ flow: schema.flows, source: schema.designSources })
    .from(schema.flows)
    .innerJoin(schema.designSources, eq(schema.designSources.id, schema.flows.sourceId))
    .where(and(eq(schema.flows.id, flowId), eq(schema.flows.orgId, orgId), isNull(schema.flows.deletedAt)));
  if (!row) return undefined;
  const g = row.flow.graph as Graph;
  const byId = await nodesById(db, g.nodeIds);
  const main = mainPathOf(row.flow.startNodeId, g);
  const onMain = new Set(main);
  const pick = (ids: string[]) => ids.map((id) => byId.get(id)).filter((s): s is FlowStep => !!s);
  return {
    mainPath: pick(main),
    sideScreens: pick(g.nodeIds.filter((id) => !onMain.has(id))),
    id: row.flow.id,
    name: row.flow.name,
    area: row.flow.area,
    built: row.source.externalKey === BOARD_KEY,
    source: { id: row.source.id, name: row.source.name, externalKey: row.source.externalKey, lastSyncedAt: row.source.lastSyncedAt },
    screens: g.nodeIds.length,
    branches: branchesOf(g),
    steps: g.nodeIds.map((id) => byId.get(id)).filter((s): s is FlowStep => !!s),
    edges: g.edges,
    archivedAt: row.flow.archivedAt,
  };
}

/** Archive (hide from lists, keep everything) or restore a flow. */
export async function setFlowArchived(db: Db, orgId: string, flowId: string, archived: boolean) {
  const [row] = await db
    .update(schema.flows)
    .set({ archivedAt: archived ? new Date() : null })
    .where(and(eq(schema.flows.id, flowId), eq(schema.flows.orgId, orgId), isNull(schema.flows.deletedAt)))
    .returning({ name: schema.flows.name });
  return row;
}

export async function deleteDesignSource(db: Db, orgId: string, sourceId: string) {
  const res = await db
    .delete(schema.designSources)
    .where(and(eq(schema.designSources.id, sourceId), eq(schema.designSources.orgId, orgId)))
    .returning({ id: schema.designSources.id });
  return res.length > 0;
}

export async function disconnectIntegration(db: Db, orgId: string, integrationId: string) {
  // Files imported through it stay (they're the user's data); syncing needs a reconnect.
  const res = await db
    .update(schema.integrations)
    .set({ active: false, credentialsEnc: "" })
    .where(and(eq(schema.integrations.id, integrationId), eq(schema.integrations.orgId, orgId)))
    .returning({ id: schema.integrations.id });
  return res.length > 0;
}

/** The project's board: a design source for flows and steps built in Loupe (never synced). */
export async function ensureBoard(db: Db, ws: { orgId: string; projectId: string }) {
  const [existing] = await db
    .select({ id: schema.designSources.id })
    .from(schema.designSources)
    .where(and(eq(schema.designSources.projectId, ws.projectId), eq(schema.designSources.externalKey, BOARD_KEY)));
  if (existing) return existing.id;
  const [integration] = await db
    .insert(schema.integrations)
    .values({ orgId: ws.orgId, adapterId: "loupe", externalAccountId: "loupe-board", displayName: "Built in Loupe", credentialsEnc: "", active: false })
    .onConflictDoUpdate({
      target: [schema.integrations.orgId, schema.integrations.adapterId, schema.integrations.externalAccountId],
      set: { displayName: "Built in Loupe" },
    })
    .returning({ id: schema.integrations.id });
  const [source] = await db
    .insert(schema.designSources)
    .values({ orgId: ws.orgId, projectId: ws.projectId, integrationId: integration!.id, externalKey: BOARD_KEY, name: "Built in Loupe", version: "1", syncStatus: "ok", lastSyncedAt: new Date() })
    .onConflictDoNothing()
    .returning({ id: schema.designSources.id });
  if (source) return source.id;
  const [again] = await db
    .select({ id: schema.designSources.id })
    .from(schema.designSources)
    .where(and(eq(schema.designSources.projectId, ws.projectId), eq(schema.designSources.externalKey, BOARD_KEY)));
  return again!.id;
}

/** A node on the board (a step, or a state with no Figma frame yet). */
export async function createBoardNode(db: Db, ws: { orgId: string; projectId: string }, name: string, figmaNodeId: string | null, kind = "step") {
  const sourceId = await ensureBoard(db, ws);
  const [node] = await db
    .insert(schema.designNodes)
    .values({ orgId: ws.orgId, sourceId, externalId: `${kind}:${randomUUID()}`, name, pageName: null, version: "1", linkedNodeId: figmaNodeId })
    .returning({ id: schema.designNodes.id });
  return node!.id;
}

