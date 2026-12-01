/**
 * Postgres schema. Every tenant-owned table carries org_id (row-level security later).
 * Mirrors the canonical model in @loupe/core.
 */
import {
  boolean, doublePrecision, index, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const orgId = () => uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date());

export const orgs = pgTable("orgs", {
  id: id(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

export const projects = pgTable("projects", {
  id: id(),
  orgId: orgId(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

/** A connected external tool. Credentials are encrypted at rest (app-level). */
export const integrations = pgTable("integrations", {
  id: id(),
  orgId: orgId(),
  adapterId: text("adapter_id").notNull(), // "figma", "amplitude"
  credentialsEnc: text("credentials_enc").notNull(),
  /** The vendor account this connection belongs to (e.g. Figma user id). */
  externalAccountId: text("external_account_id").notNull(),
  displayName: text("display_name"),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("integrations_org_adapter_account").on(t.orgId, t.adapterId, t.externalAccountId)]);

export const syncStatus = pgEnum("sync_status", ["pending", "syncing", "ok", "error"]);

export const designSources = pgTable("design_sources", {
  id: id(),
  orgId: orgId(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  integrationId: uuid("integration_id").notNull().references(() => integrations.id),
  externalKey: text("external_key").notNull(), // Figma file key
  name: text("name").notNull(),
  /** Vendor file version at last successful sync. */
  version: text("version"),
  syncStatus: syncStatus("sync_status").notNull().default("pending"),
  syncError: text("sync_error"),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("design_sources_project_key").on(t.projectId, t.externalKey)]);

export const designNodes = pgTable("design_nodes", {
  id: id(),
  orgId: orgId(),
  sourceId: uuid("source_id").notNull().references(() => designSources.id, { onDelete: "cascade" }),
  externalId: text("external_id").notNull(),
  name: text("name").notNull(),
  pageName: text("page_name"),
  /** File version this node was last seen in. History/versioning comes later. */
  version: text("version").notNull(),
  thumbnailUrl: text("thumbnail_url"),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("design_nodes_source_ext").on(t.sourceId, t.externalId)]);

export const flows = pgTable("flows", {
  id: id(),
  orgId: orgId(),
  sourceId: uuid("source_id").notNull().references(() => designSources.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  startNodeId: uuid("start_node_id").notNull().references(() => designNodes.id, { onDelete: "cascade" }),
  /** { nodeIds: string[], edges: {from,to,trigger}[] } */
  graph: jsonb("graph").notNull(),
});

/** The stable pivot between design and production. */
export const productSurfaces = pgTable("product_surfaces", {
  id: id(),
  orgId: orgId(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  route: text("route"),
});

export const eventSignatures = pgTable("event_signatures", {
  id: id(),
  orgId: orgId(),
  surfaceId: uuid("surface_id").notNull().references(() => productSurfaces.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  eventName: text("event_name").notNull(),
  properties: jsonb("properties").notNull().default({}),
});

export const mappingSource = pgEnum("mapping_source", ["auto", "human"]);
export const mappings = pgTable("mappings", {
  id: id(),
  orgId: orgId(),
  designNodeId: uuid("design_node_id").notNull().references(() => designNodes.id, { onDelete: "cascade" }),
  surfaceId: uuid("surface_id").notNull().references(() => productSurfaces.id, { onDelete: "cascade" }),
  confidence: doublePrecision("confidence").notNull(),
  source: mappingSource("source").notNull(),
  confirmedBy: text("confirmed_by"),
  createdAt: createdAt(),
}, (t) => [index("mappings_surface").on(t.surfaceId)]);

export const metricSnapshots = pgTable("metric_snapshots", {
  id: id(),
  orgId: orgId(),
  definition: jsonb("definition").notNull(), // MetricDefinition
  definitionHash: text("definition_hash").notNull(),
  windowFrom: timestamp("window_from", { withTimezone: true }).notNull(),
  windowTo: timestamp("window_to", { withTimezone: true }).notNull(),
  value: doublePrecision("value").notNull(),
  sampleSize: doublePrecision("sample_size"),
  fetchedAt: createdAt(),
}, (t) => [index("metric_snapshots_def_window").on(t.definitionHash, t.windowTo)]);
