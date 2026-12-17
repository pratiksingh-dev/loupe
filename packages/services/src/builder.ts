/**
 * Flows built in Loupe: a designer lists the steps of a production journey (in funnel order),
 * shows a Figma frame for any step, and adds side steps (a persona's own screen, an error
 * screen). Steps live on the project's board; a step's identity never changes, so swapping
 * its Figma frame keeps its numbers, ideas, notes and comments.
 */
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { BOARD_KEY, createBoardNode, ensureBoard, getFlow, type Graph } from "./flows.js";
import { ensureSurface, flowOrder } from "./analytics.js";
import { UserFacingError } from "./errors.js";
import type { Workspace } from "./workspace.js";

export interface StepInput {
  name: string;
  /** A Figma frame (design node) to show for this step. */
  figmaNodeId?: string | null;
}

const cleanName = (s: string, what = "step") => {
  const n = s.trim().replace(/\s+/g, " ");
  if (!n) throw new UserFacingError(`Give the ${what} a name.`);
  if (n.length > 120) throw new UserFacingError(`That ${what} name is too long.`);
  return n;
};

/** Figma frames anyone in the workspace can put on a step, grouped by file. */
export async function listFigmaScreens(db: Db, orgId: string) {
  return db
    .select({
      id: schema.designNodes.id,
      name: schema.designNodes.name,
      pageName: schema.designNodes.pageName,
      thumbnailUrl: schema.designNodes.thumbnailUrl,
      sourceId: schema.designSources.id,
      sourceName: schema.designSources.name,
      /** Null until the file is synced again: its screens then can't be put in canvas order. */
      position: schema.designNodes.position,
    })
    .from(schema.designNodes)
    .innerJoin(schema.designSources, eq(schema.designSources.id, schema.designNodes.sourceId))
    .where(and(eq(schema.designNodes.orgId, orgId), ne(schema.designSources.externalKey, BOARD_KEY)))
    // One file at a time (a copy or branch of a file has the same name), each in canvas reading
    // order: left to right along a section. Screens not synced since then follow, by name.
    .orderBy(
      asc(schema.designSources.name),
      asc(schema.designSources.createdAt),
      asc(schema.designSources.id),
      sql`${schema.designNodes.position} asc nulls last`,
      asc(schema.designNodes.pageName),
      asc(schema.designNodes.name),
    );
}

async function checkFigmaNode(db: Db, orgId: string, nodeId: string | null | undefined) {
  if (!nodeId) return null;
  const [n] = await db
    .select({ id: schema.designNodes.id, key: schema.designSources.externalKey })
    .from(schema.designNodes)
    .innerJoin(schema.designSources, eq(schema.designSources.id, schema.designNodes.sourceId))
    .where(and(eq(schema.designNodes.id, nodeId), eq(schema.designNodes.orgId, orgId)));
  if (!n || n.key === BOARD_KEY) throw new UserFacingError("That Figma screen isn't in this workspace.");
  return n.id;
}

async function builtFlow(db: Db, orgId: string, flowId: string) {
  const [row] = await db
    .select({ flow: schema.flows, key: schema.designSources.externalKey })
    .from(schema.flows)
    .innerJoin(schema.designSources, eq(schema.designSources.id, schema.flows.sourceId))
    .where(and(eq(schema.flows.id, flowId), eq(schema.flows.orgId, orgId), isNull(schema.flows.deletedAt)));
  if (!row) throw new UserFacingError("Flow not found");
  if (row.key !== BOARD_KEY) throw new UserFacingError("This flow comes from a Figma file. Make an editable copy to change its steps.");
  const g = row.flow.graph as Graph;
  return { flow: row.flow, graph: { nodeIds: [...g.nodeIds], edges: [...g.edges], main: [...(g.main ?? [])] } };
}

/** Main steps link one after another; side steps keep their link from the step they branch off. */
async function saveGraph(db: Db, flowId: string, g: Required<Graph>) {
  if (!g.main.length) throw new UserFacingError("A flow needs at least one step in its main path.");
  const nodes = new Set(g.nodeIds);
  const main = g.main.filter((id) => nodes.has(id));
  const onMain = new Set(main);
  const chain = main.slice(1).map((to, i) => ({ from: main[i]!, to }));
  const side = g.edges.filter((e) => !onMain.has(e.to) && nodes.has(e.from) && nodes.has(e.to));
  const graph: Graph = { nodeIds: [...main, ...g.nodeIds.filter((id) => !onMain.has(id))], edges: [...chain, ...side], main };
  await db.update(schema.flows).set({ graph, startNodeId: main[0]! }).where(eq(schema.flows.id, flowId));
  // Paths only keep steps that still exist.
  const paths = await db.select({ id: schema.flowPaths.id, nodeIds: schema.flowPaths.nodeIds }).from(schema.flowPaths).where(eq(schema.flowPaths.flowId, flowId));
  for (const p of paths) {
    const kept = p.nodeIds.filter((id) => nodes.has(id));
    if (kept.length !== p.nodeIds.length) await db.update(schema.flowPaths).set({ nodeIds: kept }).where(eq(schema.flowPaths.id, p.id));
  }
  return graph;
}

export async function createFlow(
  db: Db,
  ws: Workspace,
  userId: string,
  input: { name: string; area?: string | null; steps: StepInput[] },
) {
  const name = cleanName(input.name, "flow");
  const steps = input.steps.map((s) => ({ name: cleanName(s.name), figmaNodeId: s.figmaNodeId ?? null })).slice(0, 60);
  if (!steps.length) throw new UserFacingError("Add at least one step (one per line), in funnel order.");
  const sourceId = await ensureBoard(db, ws);
  const ids: string[] = [];
  for (const s of steps) {
    const id = await createBoardNode(db, ws, s.name, await checkFigmaNode(db, ws.orgId, s.figmaNodeId));
    await ensureSurface(db, ws, id, userId);
    ids.push(id);
  }
  const graph: Graph = { nodeIds: ids, edges: ids.slice(1).map((to, i) => ({ from: ids[i]!, to })), main: ids };
  const [flow] = await db
    .insert(schema.flows)
    .values({ orgId: ws.orgId, sourceId, name, startNodeId: ids[0]!, graph, area: input.area?.trim() || null })
    .returning({ id: schema.flows.id });
  return { id: flow!.id };
}

/** An editable copy of a Figma flow: same steps (sharing numbers by name), each showing its frame. */
export async function copyFlow(db: Db, ws: Workspace, userId: string, flowId: string) {
  const flow = await getFlow(db, ws.orgId, flowId);
  if (!flow) throw new UserFacingError("Flow not found");
  const sourceId = await ensureBoard(db, ws);
  const idOf = new Map<string, string>();
  for (const s of flowOrder(flow)) {
    const id = await createBoardNode(db, ws, s.name, flow.built ? (s.linkedNodeId ?? null) : s.id);
    // Share the original screen's surface, so the numbers carry over.
    const surfaceId = await ensureSurface(db, ws, s.id, userId);
    await db.insert(schema.mappings).values({ orgId: ws.orgId, designNodeId: id, surfaceId, confidence: 1, source: "human", confirmedBy: userId }).onConflictDoNothing();
    idOf.set(s.id, id);
  }
  const main = flow.mainPath.map((s) => idOf.get(s.id)!);
  const sideEdges = flow.edges
    .filter((e) => idOf.has(e.from) && idOf.has(e.to) && !flow.mainPath.some((m) => m.id === e.to))
    .map((e) => ({ from: idOf.get(e.from)!, to: idOf.get(e.to)!, trigger: e.trigger }));
  const nodeIds = [...idOf.values()];
  const [row] = await db
    .insert(schema.flows)
    .values({ orgId: ws.orgId, sourceId, name: `${flow.name} (editable)`, startNodeId: main[0]!, graph: { nodeIds, edges: [], main }, area: flow.area })
    .returning({ id: schema.flows.id });
  await saveGraph(db, row!.id, { nodeIds, edges: sideEdges, main });
  // Personas come along too.
  const paths = await db.select().from(schema.flowPaths).where(eq(schema.flowPaths.flowId, flowId)).orderBy(asc(schema.flowPaths.position));
  for (const p of paths) {
    await db.insert(schema.flowPaths).values({
      orgId: ws.orgId,
      flowId: row!.id,
      name: p.name,
      description: p.description,
      segment: p.segment,
      position: p.position,
      nodeIds: p.nodeIds.map((id) => idOf.get(id)).filter((x): x is string => !!x),
    });
  }
  return { id: row!.id };
}

export async function updateFlow(db: Db, orgId: string, flowId: string, input: { name?: string; area?: string | null }) {
  const set: Partial<typeof schema.flows.$inferInsert> = {};
  if (input.name !== undefined) set.name = cleanName(input.name, "flow");
  if (input.area !== undefined) set.area = input.area?.trim() || null;
  const res = await db
    .update(schema.flows)
    .set(set)
    .where(and(eq(schema.flows.id, flowId), eq(schema.flows.orgId, orgId)))
    .returning({ id: schema.flows.id });
  if (!res.length) throw new UserFacingError("Flow not found");
}

/** Delete a flow built in Loupe. Its steps' numbers stay on their surfaces. */
/**
 * Delete a flow. A flow built in Loupe is removed with its own steps (numbers stay on their screens).
 * A Figma flow is hidden for good: a marker stays so re-syncing the file doesn't bring it back.
 */
export async function removeFlow(db: Db, orgId: string, flowId: string) {
  const [row] = await db
    .select({ name: schema.flows.name, key: schema.designSources.externalKey })
    .from(schema.flows)
    .innerJoin(schema.designSources, eq(schema.designSources.id, schema.flows.sourceId))
    .where(and(eq(schema.flows.id, flowId), eq(schema.flows.orgId, orgId), isNull(schema.flows.deletedAt)));
  if (!row) throw new UserFacingError("Flow not found");
  if (row.key === BOARD_KEY) return deleteFlow(db, orgId, flowId);
  await db.update(schema.flows).set({ deletedAt: new Date(), archivedAt: null }).where(eq(schema.flows.id, flowId));
  await db.delete(schema.flowPaths).where(eq(schema.flowPaths.flowId, flowId));
  await db.delete(schema.experiments).where(eq(schema.experiments.flowId, flowId));
  await db.update(schema.metricImports).set({ autoSync: false }).where(eq(schema.metricImports.flowId, flowId));
  return { name: row.name };
}

export async function deleteFlow(db: Db, orgId: string, flowId: string) {
  const { flow, graph } = await builtFlow(db, orgId, flowId);
  await db.delete(schema.flows).where(eq(schema.flows.id, flow.id));
  // Board steps no other flow uses go too (their mappings cascade; surfaces and numbers stay).
  const others = await db.select({ graph: schema.flows.graph }).from(schema.flows).where(and(eq(schema.flows.orgId, orgId), eq(schema.flows.sourceId, flow.sourceId)));
  const used = new Set(others.flatMap((o) => (o.graph as Graph).nodeIds));
  const orphan = graph.nodeIds.filter((id) => !used.has(id));
  if (orphan.length) await db.delete(schema.designNodes).where(and(inArray(schema.designNodes.id, orphan), eq(schema.designNodes.sourceId, flow.sourceId)));
  return { name: flow.name };
}

export async function addStep(
  db: Db,
  ws: Workspace,
  userId: string,
  flowId: string,
  input: StepInput & {
    /** Main path: insert after this step (null = first, undefined = last). */
    after?: string | null;
    /** Side step (only some people see it): the step it branches from. */
    branchFrom?: string | null;
  },
) {
  const { graph } = await builtFlow(db, ws.orgId, flowId);
  const figma = await checkFigmaNode(db, ws.orgId, input.figmaNodeId);
  const id = await createBoardNode(db, ws, cleanName(input.name), figma);
  await ensureSurface(db, ws, id, userId);
  graph.nodeIds.push(id);
  if (input.branchFrom) {
    if (!graph.nodeIds.includes(input.branchFrom)) throw new UserFacingError("That step isn't in this flow.");
    graph.edges.push({ from: input.branchFrom, to: id });
  } else {
    const at = input.after === undefined ? graph.main.length : input.after === null ? 0 : graph.main.indexOf(input.after) + 1;
    if (at <= 0 && input.after) throw new UserFacingError("That step isn't on the main path.");
    graph.main.splice(at, 0, id);
  }
  await saveGraph(db, flowId, graph);
  return { id };
}

/** Rename a step, or show another Figma frame for it (null = none). */
export async function updateStep(db: Db, ws: Workspace, flowId: string, nodeId: string, input: { name?: string; figmaNodeId?: string | null }) {
  const { graph } = await builtFlow(db, ws.orgId, flowId);
  if (!graph.nodeIds.includes(nodeId)) throw new UserFacingError("That step isn't in this flow.");
  const set: Partial<typeof schema.designNodes.$inferInsert> = {};
  if (input.name !== undefined) set.name = cleanName(input.name);
  if (input.figmaNodeId !== undefined) set.linkedNodeId = await checkFigmaNode(db, ws.orgId, input.figmaNodeId);
  if (!Object.keys(set).length) return;
  await db.update(schema.designNodes).set(set).where(and(eq(schema.designNodes.id, nodeId), eq(schema.designNodes.orgId, ws.orgId)));
  if (set.name) {
    // Rename the step's surface too when no other screen shares it.
    const [m] = await db
      .select({ surfaceId: schema.mappings.surfaceId })
      .from(schema.mappings)
      .where(and(eq(schema.mappings.designNodeId, nodeId), isNull(schema.mappings.label)));
    if (m) {
      const [{ n } = { n: 0 }] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.mappings)
        .where(and(eq(schema.mappings.surfaceId, m.surfaceId), isNull(schema.mappings.label)));
      if (Number(n) === 1) await db.update(schema.productSurfaces).set({ name: set.name }).where(eq(schema.productSurfaces.id, m.surfaceId));
      else {
        // Shared with another step (e.g. both were added under the same name): renamed, it becomes a step of its own.
        const [fresh] = await db
          .insert(schema.productSurfaces)
          .values({ orgId: ws.orgId, projectId: ws.projectId, name: set.name })
          .returning({ id: schema.productSurfaces.id });
        await db
          .update(schema.mappings)
          .set({ surfaceId: fresh!.id })
          .where(and(eq(schema.mappings.designNodeId, nodeId), eq(schema.mappings.surfaceId, m.surfaceId)));
      }
    }
  }
}

/** Move a main-path step earlier (-1) or later (+1); or turn a side step into a main one and back. */
export async function moveStep(db: Db, orgId: string, flowId: string, nodeId: string, to: "up" | "down" | "main" | { branchFrom: string }) {
  const { graph } = await builtFlow(db, orgId, flowId);
  if (!graph.nodeIds.includes(nodeId)) throw new UserFacingError("That step isn't in this flow.");
  const i = graph.main.indexOf(nodeId);
  if (to === "up" || to === "down") {
    if (i < 0) throw new UserFacingError("Only main-path steps can be reordered.");
    const j = to === "up" ? i - 1 : i + 1;
    if (j < 0 || j >= graph.main.length) return;
    [graph.main[i], graph.main[j]] = [graph.main[j]!, graph.main[i]!];
  } else if (to === "main") {
    if (i >= 0) return;
    const parent = graph.edges.find((e) => e.to === nodeId)?.from;
    const at = parent ? graph.main.indexOf(parent) + 1 : graph.main.length;
    graph.main.splice(at > 0 ? at : graph.main.length, 0, nodeId);
    graph.edges = graph.edges.filter((e) => e.to !== nodeId);
  } else {
    if (to.branchFrom === nodeId || !graph.nodeIds.includes(to.branchFrom)) throw new UserFacingError("Pick another step to branch from.");
    if (i >= 0) graph.main.splice(i, 1);
    graph.edges = graph.edges.filter((e) => e.to !== nodeId && e.from !== nodeId);
    graph.edges.push({ from: to.branchFrom, to: nodeId });
  }
  await saveGraph(db, flowId, graph);
}

export async function removeStep(db: Db, orgId: string, flowId: string, nodeId: string) {
  const { flow, graph } = await builtFlow(db, orgId, flowId);
  if (!graph.nodeIds.includes(nodeId)) throw new UserFacingError("That step isn't in this flow.");
  if (graph.main.length === 1 && graph.main[0] === nodeId) throw new UserFacingError("A flow needs at least one step. Delete the flow instead.");
  // Side steps that hung off it move up to its parent (or onto the main path's start).
  const parent = graph.edges.find((e) => e.to === nodeId)?.from ?? graph.main[graph.main.indexOf(nodeId) - 1] ?? null;
  graph.edges = graph.edges.flatMap((e) => (e.to === nodeId ? [] : e.from === nodeId ? (parent ? [{ ...e, from: parent }] : []) : [e]));
  graph.nodeIds = graph.nodeIds.filter((id) => id !== nodeId);
  graph.main = graph.main.filter((id) => id !== nodeId);
  await saveGraph(db, flowId, graph);
  const others = await db.select({ graph: schema.flows.graph }).from(schema.flows).where(and(eq(schema.flows.orgId, orgId), eq(schema.flows.sourceId, flow.sourceId)));
  if (!others.some((o) => (o.graph as Graph).nodeIds.includes(nodeId))) {
    await db.delete(schema.designNodes).where(and(eq(schema.designNodes.id, nodeId), eq(schema.designNodes.sourceId, flow.sourceId)));
  }
}
