import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";

interface Graph {
  nodeIds: string[];
  edges: { from: string; to: string; trigger?: string }[];
}

export interface FlowStep {
  id: string;
  name: string;
  thumbnailUrl: string | null;
}

export interface FlowSummary {
  id: string;
  name: string;
  source: { id: string; name: string; externalKey: string; lastSyncedAt: Date | null };
  screens: number;
  branches: number;
  preview: FlowStep[]; // first few steps for the card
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

async function nodesById(db: Db, ids: string[]) {
  if (!ids.length) return new Map<string, FlowStep>();
  const rows = await db
    .select({ id: schema.designNodes.id, name: schema.designNodes.name, thumbnailUrl: schema.designNodes.thumbnailUrl })
    .from(schema.designNodes)
    .where(inArray(schema.designNodes.id, ids));
  return new Map(rows.map((r) => [r.id, r]));
}

const branchesOf = (g: Graph) => Math.max(g.edges.length - Math.max(g.nodeIds.length - 1, 0), 0);

/** Every flow in the workspace, newest files first, with preview thumbnails. */
export async function listFlows(db: Db, orgId: string, previewSize = 4): Promise<FlowSummary[]> {
  const rows = await db
    .select({ flow: schema.flows, source: schema.designSources })
    .from(schema.flows)
    .innerJoin(schema.designSources, eq(schema.designSources.id, schema.flows.sourceId))
    .where(eq(schema.flows.orgId, orgId))
    .orderBy(desc(schema.designSources.lastSyncedAt), asc(schema.flows.name));

  const graphs = rows.map((r) => r.flow.graph as Graph);
  const byId = await nodesById(db, [...new Set(graphs.flatMap((g) => g.nodeIds.slice(0, previewSize)))]);

  return rows.map(({ flow, source }, i) => {
    const g = graphs[i]!;
    return {
      id: flow.id,
      name: flow.name,
      source: { id: source.id, name: source.name, externalKey: source.externalKey, lastSyncedAt: source.lastSyncedAt },
      screens: g.nodeIds.length,
      branches: branchesOf(g),
      preview: g.nodeIds.slice(0, previewSize).map((id) => byId.get(id)).filter((s): s is FlowStep => !!s),
    };
  });
}

export async function getFlow(db: Db, orgId: string, flowId: string): Promise<FlowDetail | undefined> {
  const [row] = await db
    .select({ flow: schema.flows, source: schema.designSources })
    .from(schema.flows)
    .innerJoin(schema.designSources, eq(schema.designSources.id, schema.flows.sourceId))
    .where(and(eq(schema.flows.id, flowId), eq(schema.flows.orgId, orgId)));
  if (!row) return undefined;
  const g = row.flow.graph as Graph;
  const byId = await nodesById(db, g.nodeIds);
  const main = computeMainPath(row.flow.startNodeId, g.edges);
  const onMain = new Set(main);
  const pick = (ids: string[]) => ids.map((id) => byId.get(id)).filter((s): s is FlowStep => !!s);
  return {
    mainPath: pick(main),
    sideScreens: pick(g.nodeIds.filter((id) => !onMain.has(id))),
    id: row.flow.id,
    name: row.flow.name,
    source: { id: row.source.id, name: row.source.name, externalKey: row.source.externalKey, lastSyncedAt: row.source.lastSyncedAt },
    screens: g.nodeIds.length,
    branches: branchesOf(g),
    steps: g.nodeIds.map((id) => byId.get(id)).filter((s): s is FlowStep => !!s),
    edges: g.edges,
  };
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
