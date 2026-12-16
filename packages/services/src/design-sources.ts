import { and, asc, desc, eq, inArray, isNull, ne, notInArray, sql } from "drizzle-orm";
import { schema } from "@loupe/db";
import { IntegrationError, type DesignAdapter } from "@loupe/connectors";
import { findActiveIntegration, getCredentials, type ServiceDeps } from "./integrations.js";
import { isPluginAdapter } from "./figma-plugin.js";
import { UserFacingError } from "./errors.js";
import { BOARD_KEY } from "./flows.js";

/** Screens per file that get a picture on each sync (Figma renders 50 per request: 2 requests). */
const MAX_THUMBNAILS = 100;

/** Sample files made by Loupe itself (no design tool behind them). */
export const DEMO_FILE_PREFIX = "LoupeDemo";

export interface AddSourceInput {
  orgId: string;
  projectId: string;
  integrationId: string;
  adapterId: string;
  /** File URL or raw key. */
  file: string;
}

/** Register a design file (idempotent per project + file). Does not sync. */
export async function addDesignSource(deps: ServiceDeps, input: AddSourceInput) {
  const adapter = deps.registry.get<DesignAdapter>(input.adapterId);
  const key = adapter.parseFileKey(input.file);
  if (!key) throw new UserFacingError(`That doesn't look like a ${adapter.meta.name} design file link.`);

  const [row] = await deps.db
    .insert(schema.designSources)
    .values({
      orgId: input.orgId,
      projectId: input.projectId,
      integrationId: input.integrationId,
      externalKey: key,
      name: key, // replaced with the real file name on first sync
    })
    .onConflictDoUpdate({
      target: [schema.designSources.projectId, schema.designSources.externalKey],
      set: { integrationId: input.integrationId },
    })
    .returning();
  if (!row) throw new Error("Failed to add design source");
  return row;
}

export interface SyncResult {
  sourceId: string;
  name: string;
  version: string;
  frames: number;
  flows: number;
}

/** Pull the latest file from the design tool and upsert frames + flows. */
export async function syncDesignSource(deps: ServiceDeps, sourceId: string, orgId: string): Promise<SyncResult> {
  const { db } = deps;
  const [source] = await db
    .select({ s: schema.designSources, adapterId: schema.integrations.adapterId })
    .from(schema.designSources)
    .innerJoin(schema.integrations, eq(schema.integrations.id, schema.designSources.integrationId))
    .where(and(eq(schema.designSources.id, sourceId), eq(schema.designSources.orgId, orgId)));
  if (!source) throw new UserFacingError("Design file not found");
  const src = source.s;
  if (src.externalKey.startsWith(DEMO_FILE_PREFIX)) throw new UserFacingError("This is a sample file, so there's nothing to sync.");
  if (src.externalKey === BOARD_KEY) throw new UserFacingError("Flows built in Loupe have nothing to sync.");
  // Sent from the Figma plugin: read it through a Figma connection if there is one, else ask
  // for the plugin again.
  let adapterId = source.adapterId;
  if (isPluginAdapter(adapterId)) {
    const figma = src.externalKey.startsWith("plugin:") ? undefined : await findActiveIntegration(db, orgId, "figma");
    if (!figma) {
      throw new UserFacingError("This file was sent from the Loupe plugin in Figma. To update it, select the section in Figma and click Send to Loupe again.");
    }
    await db.update(schema.designSources).set({ integrationId: figma.id }).where(eq(schema.designSources.id, src.id));
    src.integrationId = figma.id;
    adapterId = "figma";
  }

  await db
    .update(schema.designSources)
    .set({ syncStatus: "syncing", syncError: null })
    .where(eq(schema.designSources.id, src.id));

  try {
    const adapter = deps.registry.get<DesignAdapter>(adapterId);
    const creds = await getCredentials(deps, src.integrationId, orgId);
    const snap = await adapter.getSnapshot(creds, src.externalKey);

    // Thumbnails, best effort and capped to keep API calls few: prototype flow screens first,
    // then screens shown in flows built in Loupe. Other screens keep the picture they have.
    const used = await db
      .selectDistinct({ externalId: schema.designNodes.externalId })
      .from(schema.designNodes)
      .where(
        and(
          eq(schema.designNodes.sourceId, src.id),
          inArray(
            schema.designNodes.id,
            db
              .select({ id: sql<string>`${schema.designNodes.linkedNodeId}` })
              .from(schema.designNodes)
              .where(and(eq(schema.designNodes.orgId, orgId), sql`${schema.designNodes.linkedNodeId} is not null`)),
          ),
        ),
      );
    // Figma's image API is rate-limited per account: only screens people see in flows.
    const thumbIds = [...new Set([...snap.flows.flatMap((f) => f.frameExternalIds), ...used.map((u) => u.externalId)])].slice(0, MAX_THUMBNAILS);
    const thumbs = thumbIds.length
      ? await adapter.getThumbnails(creds, src.externalKey, thumbIds).catch(() => ({}) as Record<string, string>)
      : {};

    const result = await db.transaction(async (tx) => {
      const extIds = snap.frames.map((f) => f.externalId);

      // Frames removed from the file disappear (their flows cascade). History comes with versioning.
      await tx
        .delete(schema.designNodes)
        .where(
          extIds.length
            ? and(eq(schema.designNodes.sourceId, src.id), notInArray(schema.designNodes.externalId, extIds))
            : eq(schema.designNodes.sourceId, src.id),
        );

      const idByExt = new Map<string, string>();
      for (let i = 0; i < snap.frames.length; i += 500) {
        const batch = snap.frames.slice(i, i + 500);
        const rows = await tx
          .insert(schema.designNodes)
          .values(
            batch.map((f, j) => ({
              orgId,
              position: i + j,
              sourceId: src.id,
              externalId: f.externalId,
              name: f.name,
              pageName: f.pageName,
              version: snap.version,
              thumbnailUrl: thumbs[f.externalId] ?? null,
            })),
          )
          .onConflictDoUpdate({
            target: [schema.designNodes.sourceId, schema.designNodes.externalId],
            set: {
              name: sqlExcluded("name"),
              pageName: sqlExcluded("page_name"),
              version: sqlExcluded("version"),
              position: sqlExcluded("position"),
              // Keep the last picture when this sync didn't fetch one.
              thumbnailUrl: sql`coalesce(excluded.thumbnail_url, ${schema.designNodes.thumbnailUrl})`,
            },
          })
          .returning({ id: schema.designNodes.id, externalId: schema.designNodes.externalId });
        for (const r of rows) idByExt.set(r.externalId, r.id);
      }

      // Flows keep their id across syncs (matched by name), so numbers, paths and ideas stay attached.
      const existing = await tx
        .select({ id: schema.flows.id, name: schema.flows.name })
        .from(schema.flows)
        .where(eq(schema.flows.sourceId, src.id))
        .orderBy(asc(schema.flows.name), asc(schema.flows.id));
      const unused = [...existing];
      let flowCount = 0;
      for (const flow of snap.flows) {
        const start = idByExt.get(flow.startExternalId);
        if (!start) continue;
        const nodeIds = flow.frameExternalIds.map((e) => idByExt.get(e)).filter((x): x is string => !!x);
        const edges = flow.edges
          .map((e) => ({ from: idByExt.get(e.from), to: idByExt.get(e.to), trigger: e.trigger }))
          .filter((e): e is { from: string; to: string; trigger: string | undefined } => !!e.from && !!e.to);
        const values = { name: flow.name, startNodeId: start, graph: { nodeIds, edges } };
        const i = unused.findIndex((f) => f.name === flow.name);
        if (i >= 0) {
          await tx.update(schema.flows).set(values).where(eq(schema.flows.id, unused[i]!.id));
          unused.splice(i, 1);
        } else {
          await tx.insert(schema.flows).values({ orgId, sourceId: src.id, ...values });
        }
        flowCount++;
      }
      if (unused.length) await tx.delete(schema.flows).where(inArray(schema.flows.id, unused.map((f) => f.id)));

      await tx
        .update(schema.designSources)
        .set({ name: snap.name, version: snap.version, syncStatus: "ok", syncError: null, lastSyncedAt: new Date() })
        .where(eq(schema.designSources.id, src.id));

      return { sourceId: src.id, name: snap.name, version: snap.version, frames: snap.frames.length, flows: flowCount };
    });
    return result;
  } catch (e) {
    await db
      .update(schema.designSources)
      .set({
        syncStatus: "error",
        syncError: (e instanceof IntegrationError ? e.userMessage : (e as Error).message).slice(0, 500),
      })
      .where(eq(schema.designSources.id, src.id));
    throw e;
  }
}

/** `excluded.<col>` for ON CONFLICT DO UPDATE. */
function sqlExcluded(column: string) {
  return sql.raw(`excluded.${column}`);
}

export async function listDesignSources(deps: Pick<ServiceDeps, "db">, orgId: string) {
  return deps.db
    .select()
    .from(schema.designSources)
    .where(and(eq(schema.designSources.orgId, orgId), ne(schema.designSources.externalKey, BOARD_KEY)))
    .orderBy(desc(schema.designSources.createdAt));
}

export interface FlowView {
  id: string;
  name: string;
  steps: { id: string; name: string; thumbnailUrl: string | null }[];
  edges: { from: string; to: string; trigger?: string }[];
}

/** A source with its flows, nodes resolved to names/thumbnails, in BFS order. */
export async function getDesignSource(deps: Pick<ServiceDeps, "db">, sourceId: string, orgId: string) {
  const { db } = deps;
  const [source] = await db
    .select()
    .from(schema.designSources)
    .where(and(eq(schema.designSources.id, sourceId), eq(schema.designSources.orgId, orgId)));
  if (!source) return undefined;

  const flowRows = await db
    .select()
    .from(schema.flows)
    .where(and(eq(schema.flows.sourceId, source.id), isNull(schema.flows.deletedAt)))
    .orderBy(asc(schema.flows.name));
  const graphs = flowRows.map((f) => f.graph as { nodeIds: string[]; edges: FlowView["edges"] });
  const allNodeIds = [...new Set(graphs.flatMap((g) => g.nodeIds))];
  const nodes = allNodeIds.length
    ? await db
        .select({ id: schema.designNodes.id, name: schema.designNodes.name, thumbnailUrl: schema.designNodes.thumbnailUrl })
        .from(schema.designNodes)
        .where(inArray(schema.designNodes.id, allNodeIds))
    : [];
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const flows: FlowView[] = flowRows.map((f, i) => {
    const g = graphs[i]!;
    return {
      id: f.id,
      name: f.name,
      steps: g.nodeIds.map((id) => byId.get(id)).filter((n): n is NonNullable<typeof n> => !!n),
      edges: g.edges,
    };
  });
  return { source, flows };
}
