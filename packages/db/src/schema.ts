/**
 * Postgres schema. Every tenant-owned table carries org_id (row-level security later).
 * Mirrors the canonical model in @loupe/core.
 */
import {
  type AnyPgColumn, boolean, date, doublePrecision, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid,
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
  /** Where the frame sits in its file, in reading order (page, then section rows left to right). */
  position: integer("position"),
  /** Steps built in Loupe can show a Figma frame as their design; swapping it keeps the step (and its numbers). */
  linkedNodeId: uuid("linked_node_id").references((): AnyPgColumn => designNodes.id, { onDelete: "set null" }),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("design_nodes_source_ext").on(t.sourceId, t.externalId)]);

export const flows = pgTable("flows", {
  id: id(),
  orgId: orgId(),
  sourceId: uuid("source_id").notNull().references(() => designSources.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  startNodeId: uuid("start_node_id").notNull().references(() => designNodes.id, { onDelete: "cascade" }),
  /** { nodeIds: string[], edges: {from,to,trigger}[], main?: string[] } — main is set for flows built in Loupe. */
  graph: jsonb("graph").notNull(),
  /** Groups flows on the Flows page (e.g. Onboarding, Payments). */
  area: text("area"),
  /** Archived flows leave the Flows page and Home but keep everything; they can be restored. */
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  /** A Figma flow someone deleted: kept as a marker so re-syncing the file doesn't bring it back. */
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (t) => [index("flows_source").on(t.sourceId)]);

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
  /** Platform this screen is shown on ("all", "android", "ios", "web"). */
  platform: text("platform").notNull().default("all"),
  /** Set for extra states of a step (an error state, a sheet); null for the main screen. */
  label: text("label"),
  createdAt: createdAt(),
}, (t) => [index("mappings_surface").on(t.surfaceId), uniqueIndex("mappings_node_surface").on(t.designNodeId, t.surfaceId)]);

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

/* ---------------- Auth (Better Auth core tables) ---------------- */

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("sessions_user").on(t.userId)]);

/** Login methods linked to a user (email+password, Google, Figma…). */
export const accounts = pgTable("accounts", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
  scope: text("scope"),
  password: text("password"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("accounts_user").on(t.userId)]);

export const verifications = pgTable("verifications", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/* ---------------- Workspaces ---------------- */

/** "member" is the legacy name for editor. */
export const memberRole = pgEnum("member_role", ["owner", "member", "admin", "editor", "viewer"]);

/** Which users belong to which workspace (org). One personal workspace per user for now. */
export const memberships = pgTable("memberships", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  orgId: orgId(),
  role: memberRole("role").notNull().default("owner"),
  /** The workspace a user is in is the one they used last. */
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("memberships_user_org").on(t.userId, t.orgId), index("memberships_org").on(t.orgId)]);

/** Invite links an admin copies and sends. */
export const invites = pgTable("invites", {
  id: id(),
  orgId: orgId(),
  token: text("token").notNull().unique(),
  role: memberRole("role").notNull(),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  acceptedBy: text("accepted_by").references(() => users.id, { onDelete: "set null" }),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index("invites_org").on(t.orgId)]);

/* ---------------- Funnel numbers ---------------- */

/**
 * Users who reached a surface, per day, platform and segment ("" = everyone).
 * Filled from CSV files and Tableau views.
 */
export const surfaceMetrics = pgTable("surface_metrics", {
  orgId: orgId(),
  surfaceId: uuid("surface_id").notNull().references(() => productSurfaces.id, { onDelete: "cascade" }),
  platform: text("platform").notNull(),
  segment: text("segment").notNull().default(""),
  day: date("day", { mode: "string" }).notNull(),
  users: integer("users").notNull(),
}, (t) => [primaryKey({ columns: [t.surfaceId, t.platform, t.day, t.segment] }), index("surface_metrics_org").on(t.orgId)]);

export const importSource = pgEnum("import_source", ["csv", "tableau", "sheets"]);
export const importStatus = pgEnum("import_status", ["pending", "done", "error"]);

/** A file or Tableau view of funnel numbers for a flow; kept so "Sync from Tableau" can repeat it. */
export const metricImports = pgTable("metric_imports", {
  id: id(),
  orgId: orgId(),
  flowId: uuid("flow_id").notNull().references(() => flows.id, { onDelete: "cascade" }),
  source: importSource("source").notNull(),
  /** Tableau view id, Google spreadsheet id, or the uploaded file name. */
  sourceRef: text("source_ref"),
  sourceName: text("source_name"),
  /** The raw CSV while it waits for column mapping; cleared once applied. */
  pendingCsv: text("pending_csv"),
  /** Column mapping, date format and label → design node choices. */
  settings: jsonb("settings"),
  status: importStatus("status").notNull().default("pending"),
  summary: jsonb("summary"),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  appliedAt: timestamp("applied_at", { withTimezone: true }),
  /** Google Sheets: re-read the sheet every few hours (new monthly tabs are picked up too). */
  autoSync: boolean("auto_sync").notNull().default(false),
  lastSyncError: text("last_sync_error"),
}, (t) => [index("metric_imports_flow").on(t.flowId, t.createdAt)]);

export const experimentStatus = pgEnum("experiment_status", ["running", "ended"]);

/**
 * An A/B test on one step of a flow. Its numbers come from the data's variant column
 * (stored in surface_metrics with segment "ab:<variant key>").
 */
export const experiments = pgTable("experiments", {
  id: id(),
  orgId: orgId(),
  flowId: uuid("flow_id").notNull().references(() => flows.id, { onDelete: "cascade" }),
  /** The step the test changes. */
  nodeId: uuid("node_id").notNull().references(() => designNodes.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  hypothesis: text("hypothesis"),
  status: experimentStatus("status").notNull().default("running"),
  startedAt: date("started_at", { mode: "string" }).notNull(),
  endedAt: date("ended_at", { mode: "string" }),
  /** [{ key: value in the data, name, nodeId?: screen }] — the first is the control. */
  variants: jsonb("variants").$type<{ key: string; name: string; nodeId: string | null }[]>().notNull(),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [index("experiments_flow").on(t.flowId)]);

/** A version of a flow one kind of user goes through (persona, new vs repeat, KYC route). */
export const flowPaths = pgTable("flow_paths", {
  id: id(),
  orgId: orgId(),
  flowId: uuid("flow_id").notNull().references(() => flows.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  /** Value of the data's segment column; null = everyone. */
  segment: text("segment"),
  /** Ordered design node ids. */
  nodeIds: jsonb("node_ids").$type<string[]>().notNull(),
  position: integer("position").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index("flow_paths_flow").on(t.flowId, t.position)]);

/* ---------------- Research, ideas, discussion ---------------- */

export const noteStatus = pgEnum("note_status", ["unlinked", "suggested", "confirmed"]);

export const researchNotes = pgTable("research_notes", {
  id: id(),
  orgId: orgId(),
  surfaceId: uuid("surface_id").references(() => productSurfaces.id, { onDelete: "set null" }),
  text: text("text").notNull(),
  sourceLabel: text("source_label"),
  status: noteStatus("status").notNull().default("unlinked"),
  /** Words that led to the suggestion. */
  matched: jsonb("matched").$type<string[]>(),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [index("research_notes_org").on(t.orgId, t.createdAt), index("research_notes_surface").on(t.surfaceId)]);

export const ideaStatus = pgEnum("idea_status", ["idea", "designing", "shipped"]);

/** A change to a step: idea → designing → shipped, measured before/after once shipped. */
export const ideas = pgTable("ideas", {
  id: id(),
  orgId: orgId(),
  surfaceId: uuid("surface_id").notNull().references(() => productSurfaces.id, { onDelete: "cascade" }),
  flowId: uuid("flow_id").references(() => flows.id, { onDelete: "set null" }),
  statement: text("statement").notNull(),
  expected: text("expected"),
  figmaUrl: text("figma_url"),
  status: ideaStatus("status").notNull().default("idea"),
  shippedAt: date("shipped_at", { mode: "string" }),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [index("ideas_surface").on(t.surfaceId), index("ideas_flow").on(t.flowId)]);

export const commentTarget = pgEnum("comment_target", ["flow", "surface"]);

export const comments = pgTable("comments", {
  id: id(),
  orgId: orgId(),
  targetType: commentTarget("target_type").notNull(),
  targetId: uuid("target_id").notNull(),
  parentId: uuid("parent_id"),
  body: text("body").notNull(),
  authorId: text("author_id").references(() => users.id, { onDelete: "set null" }),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index("comments_target").on(t.targetType, t.targetId)]);

export const activity = pgTable("activity", {
  id: id(),
  orgId: orgId(),
  actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
  summary: text("summary").notNull(),
  link: text("link"),
  createdAt: createdAt(),
}, (t) => [index("activity_org").on(t.orgId, t.createdAt)]);

export const notifications = pgTable("notifications", {
  id: id(),
  orgId: orgId(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  link: text("link"),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index("notifications_user").on(t.userId, t.createdAt)]);

/* ---------- Loupe as an OAuth server, for MCP clients such as Claude ---------- */

/** Apps that registered themselves (OAuth dynamic client registration), e.g. Claude. */
export const oauthClients = pgTable("oauth_clients", {
  id: text("id").primaryKey(), // the client_id handed out
  name: text("name").notNull(),
  redirectUris: jsonb("redirect_uris").notNull(), // string[]
  createdAt: createdAt(),
});

/** One-time authorization codes, valid for minutes. Only their hash is stored. */
export const oauthCodes = pgTable("oauth_codes", {
  codeHash: text("code_hash").primaryKey(),
  clientId: text("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  orgId: orgId(),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  resource: text("resource"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

/** A connected app: an access token (short-lived) and a refresh token, both stored hashed. */
export const oauthTokens = pgTable("oauth_tokens", {
  id: id(),
  clientId: text("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  orgId: orgId(),
  accessHash: text("access_hash").notNull(),
  accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }).notNull(),
  refreshHash: text("refresh_hash").notNull(),
  refreshExpiresAt: timestamp("refresh_expires_at", { withTimezone: true }).notNull(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index("oauth_tokens_access").on(t.accessHash), index("oauth_tokens_refresh").on(t.refreshHash), index("oauth_tokens_user").on(t.userId)]);

/** The Loupe Figma plugin asking to connect: approved in the browser, then collected by the plugin. */
export const pluginPairings = pgTable("plugin_pairings", {
  /** sha256 of the secret only the plugin knows (it polls with it). */
  deviceHash: text("device_hash").primaryKey(),
  /** Short code in the approval link. */
  userCode: text("user_code").notNull(),
  userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
  orgId: uuid("org_id").references(() => orgs.id, { onDelete: "cascade" }),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("plugin_pairings_user_code").on(t.userCode)]);

/**
 * Numbers in a flow's data that aren't people on a step: average ticket size, fee %, a side
 * ratio such as "Experian / Reg Done". One value per day (monthly sheets: the 1st of the month).
 */
export const flowMetrics = pgTable("flow_metrics", {
  importId: uuid("import_id").notNull().references(() => metricImports.id, { onDelete: "cascade" }),
  orgId: orgId(),
  flowId: uuid("flow_id").notNull().references(() => flows.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** "money", "percent" (stored as a fraction) or "number". */
  unit: text("unit").notNull(),
  /** The step it describes (by its design node), when the name points at one. */
  nodeId: uuid("node_id"),
  position: integer("position").notNull().default(0),
  day: date("day", { mode: "string" }).notNull(),
  value: doublePrecision("value").notNull(),
}, (t) => [primaryKey({ columns: [t.importId, t.name, t.day] }), index("flow_metrics_flow").on(t.flowId)]);

/* ---------------- Research: studies and requests ---------------- */

export const studyType = pgEnum("study_type", ["interviews", "usability", "benchmarking", "survey", "field_visit", "analytics", "other"]);
export const studyStatus = pgEnum("study_status", ["planned", "in_progress", "published"]);

/** Where a study's material lives: interview videos, audio, FigJam boards, sheets, docs… */
export interface StudySource {
  id: string;
  kind: "video" | "audio" | "figjam" | "sheet" | "doc" | "slides" | "link" | "other";
  title: string;
  url: string | null;
  /** e.g. "8 videos, 5h 40m", "142 stickies" */
  note: string | null;
}
/** A moment in the material that backs a finding: "P4 at 14:32", a quote, a FigJam cluster. */
export interface StudyEvidence {
  sourceId: string | null;
  label: string | null;
  at: string | null;
  quote: string | null;
}
export interface StudyFinding {
  id: string;
  statement: string;
  detail: string | null;
  flowId: string | null;
  nodeId: string | null;
  evidence: StudyEvidence[];
}
export interface StudySuggestion {
  id: string;
  text: string;
  findingId: string | null;
  status: "new" | "in_design" | "shipped" | "dropped";
}
export interface StudyMetric {
  id: string;
  label: string;
  value: string;
  note: string | null;
}
/** A flow (and optionally one step of it) a study is about. */
export interface StudyLink {
  flowId: string;
  nodeId: string | null;
}

/**
 * One piece of research, written up the same way whatever the method:
 * objective → process → data points (links to the real material) → findings → suggestions → associated data.
 */
export const studies = pgTable("studies", {
  id: id(),
  orgId: orgId(),
  title: text("title").notNull(),
  type: studyType("type").notNull(),
  status: studyStatus("status").notNull().default("planned"),
  objective: text("objective"),
  process: text("process"),
  researcherId: text("researcher_id").references(() => users.id, { onDelete: "set null" }),
  startDate: date("start_date", { mode: "string" }),
  endDate: date("end_date", { mode: "string" }),
  /** For research about something not built yet. */
  featureName: text("feature_name"),
  links: jsonb("links").$type<StudyLink[]>().notNull().default([]),
  sources: jsonb("sources").$type<StudySource[]>().notNull().default([]),
  findings: jsonb("findings").$type<StudyFinding[]>().notNull().default([]),
  suggestions: jsonb("suggestions").$type<StudySuggestion[]>().notNull().default([]),
  metrics: jsonb("metrics").$type<StudyMetric[]>().notNull().default([]),
  isSample: boolean("is_sample").notNull().default(false),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("studies_org").on(t.orgId, t.updatedAt)]);

export const researchRequestType = pgEnum("research_request_type", ["usability", "interviews", "benchmarking", "survey", "field_visit", "not_sure"]);
export const researchRequestStatus = pgEnum("research_request_status", ["new", "planned", "in_progress", "done", "declined"]);

/** A PM or designer asking the research team for a study. */
export const researchRequests = pgTable("research_requests", {
  id: id(),
  orgId: orgId(),
  type: researchRequestType("type").notNull(),
  question: text("question").notNull(),
  decision: text("decision"),
  context: text("context"),
  flowId: uuid("flow_id").references(() => flows.id, { onDelete: "set null" }),
  nodeIds: jsonb("node_ids").$type<string[]>().notNull().default([]),
  featureName: text("feature_name"),
  neededBy: date("needed_by", { mode: "string" }),
  priority: text("priority").notNull().default("normal"),
  status: researchRequestStatus("status").notNull().default("new"),
  requestedBy: text("requested_by").references(() => users.id, { onDelete: "set null" }),
  assigneeId: text("assignee_id").references(() => users.id, { onDelete: "set null" }),
  studyId: uuid("study_id").references(() => studies.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("research_requests_org").on(t.orgId, t.status)]);
