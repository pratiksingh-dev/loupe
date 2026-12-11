/**
 * Funnel numbers on flows.
 *
 * Numbers belong to product surfaces (the stable pivot between design and production), not to
 * flows: a flow is re-read from Figma on every sync, a surface stays. Each step of a flow is a
 * design node; its main mapping (label null) says which surface it is. Extra mappings with a
 * label are other states of the same step (an error state, a sheet).
 */
import { and, asc, desc, eq, gte, inArray, isNull, lte, max, sql } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import type { ReportAdapter } from "@loupe/connectors";
import { UserFacingError } from "./errors.js";
import { findActiveIntegration, getCredentials, type ServiceDeps } from "./integrations.js";
import { computeMainPath, getFlow, type FlowDetail, type FlowStep } from "./flows.js";
import type { Workspace } from "./workspace.js";
import {
  PLATFORM_ORDER,
  addDays,
  biggestLeave,
  buildFunnel,
  collectPoints,
  conversionBetween,
  dailyTrend,
  dailyValues,
  guessMapping,
  markOutliers,
  matchLabels,
  orderedLabels,
  parseCsv,
  round1,
  totalsBetween,
  type ColumnMapping,
  type DateFormat,
  type Funnel,
  type MetricRow,
} from "./funnel-data.js";

const MAX_CSV_BYTES = 8 * 1024 * 1024;

/* ---------------- Surfaces ---------------- */

/** nodeId → surfaceId, from main mappings. */
export async function nodeSurfaces(db: Db, orgId: string, nodeIds: string[]) {
  if (!nodeIds.length) return new Map<string, string>();
  const rows = await db
    .select({ nodeId: schema.mappings.designNodeId, surfaceId: schema.mappings.surfaceId })
    .from(schema.mappings)
    .where(and(eq(schema.mappings.orgId, orgId), inArray(schema.mappings.designNodeId, nodeIds), isNull(schema.mappings.label)))
    .orderBy(asc(schema.mappings.createdAt));
  const out = new Map<string, string>();
  for (const r of rows) if (!out.has(r.nodeId)) out.set(r.nodeId, r.surfaceId);
  return out;
}

/**
 * The surface a design node shows, creating it on first use. A screen with the same name
 * elsewhere in the project shares the surface (DesignNodes map many-to-one onto a Surface).
 */
export async function ensureSurface(db: Db, ws: Pick<Workspace, "orgId" | "projectId">, nodeId: string, confirmedBy?: string) {
  const existing = (await nodeSurfaces(db, ws.orgId, [nodeId])).get(nodeId);
  if (existing) return existing;
  const [node] = await db
    .select({ id: schema.designNodes.id, name: schema.designNodes.name })
    .from(schema.designNodes)
    .where(and(eq(schema.designNodes.id, nodeId), eq(schema.designNodes.orgId, ws.orgId)));
  if (!node) throw new UserFacingError("That screen isn't in this workspace.");
  const name = node.name.trim();
  let [surface] = await db
    .select({ id: schema.productSurfaces.id })
    .from(schema.productSurfaces)
    .where(and(eq(schema.productSurfaces.projectId, ws.projectId), sql`lower(${schema.productSurfaces.name}) = ${name.toLowerCase()}`))
    .limit(1);
  surface ??= (
    await db.insert(schema.productSurfaces).values({ orgId: ws.orgId, projectId: ws.projectId, name }).returning({ id: schema.productSurfaces.id })
  )[0];
  await db
    .insert(schema.mappings)
    .values({
      orgId: ws.orgId,
      designNodeId: nodeId,
      surfaceId: surface!.id,
      confidence: 1,
      source: confirmedBy ? "human" : "auto",
      confirmedBy: confirmedBy ?? null,
    })
    .onConflictDoNothing();
  return surface!.id;
}

/* ---------------- Steps of a flow ---------------- */

export interface PathInfo {
  id: string;
  name: string;
  description: string | null;
  segment: string | null;
  nodeIds: string[];
}

/** Every screen of a flow in reading order: the main path, then the side screens. */
export const flowOrder = (flow: FlowDetail) => [...flow.mainPath, ...flow.sideScreens];

export async function listPaths(db: Db, orgId: string, flowId: string): Promise<PathInfo[]> {
  return db
    .select({
      id: schema.flowPaths.id,
      name: schema.flowPaths.name,
      description: schema.flowPaths.description,
      segment: schema.flowPaths.segment,
      nodeIds: schema.flowPaths.nodeIds,
    })
    .from(schema.flowPaths)
    .where(and(eq(schema.flowPaths.orgId, orgId), eq(schema.flowPaths.flowId, flowId)))
    .orderBy(asc(schema.flowPaths.position), asc(schema.flowPaths.createdAt));
}

export interface PathInput {
  name: string;
  description?: string | null;
  segment?: string | null;
  nodeIds: string[];
}

async function cleanPath(db: Db, orgId: string, flowId: string, input: PathInput) {
  const flow = await getFlow(db, orgId, flowId);
  if (!flow) throw new UserFacingError("Flow not found");
  const order = flowOrder(flow).map((s) => s.id);
  const chosen = new Set(input.nodeIds);
  const nodeIds = order.filter((id) => chosen.has(id));
  if (nodeIds.length < 2) throw new UserFacingError("Pick at least two screens for a path.");
  return {
    name: input.name.trim(),
    description: input.description?.trim() || null,
    segment: input.segment?.trim() || null,
    nodeIds,
  };
}

export async function createPath(db: Db, orgId: string, flowId: string, input: PathInput) {
  const values = await cleanPath(db, orgId, flowId, input);
  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.flowPaths)
    .where(eq(schema.flowPaths.flowId, flowId));
  const [row] = await db.insert(schema.flowPaths).values({ orgId, flowId, position: Number(n), ...values }).returning();
  return row!;
}

export async function updatePath(db: Db, orgId: string, pathId: string, input: PathInput) {
  const [path] = await db.select().from(schema.flowPaths).where(and(eq(schema.flowPaths.id, pathId), eq(schema.flowPaths.orgId, orgId)));
  if (!path) throw new UserFacingError("Path not found");
  const values = await cleanPath(db, orgId, path.flowId, input);
  await db.update(schema.flowPaths).set(values).where(eq(schema.flowPaths.id, pathId));
  return { ...path, ...values };
}

export async function deletePath(db: Db, orgId: string, pathId: string) {
  const res = await db
    .delete(schema.flowPaths)
    .where(and(eq(schema.flowPaths.id, pathId), eq(schema.flowPaths.orgId, orgId)))
    .returning({ id: schema.flowPaths.id, flowId: schema.flowPaths.flowId, name: schema.flowPaths.name });
  return res[0];
}

/* ---------------- Reading numbers ---------------- */

async function latestDay(db: Db, orgId: string, surfaceIds: string[]) {
  if (!surfaceIds.length) return null;
  const [r] = await db
    .select({ d: max(schema.surfaceMetrics.day) })
    .from(schema.surfaceMetrics)
    .where(and(eq(schema.surfaceMetrics.orgId, orgId), inArray(schema.surfaceMetrics.surfaceId, surfaceIds)));
  return r?.d ?? null;
}

async function metricRows(db: Db, orgId: string, surfaceIds: string[], from: string, to: string): Promise<MetricRow[]> {
  if (!surfaceIds.length) return [];
  return db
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
        inArray(schema.surfaceMetrics.surfaceId, surfaceIds),
        gte(schema.surfaceMetrics.day, from),
        lte(schema.surfaceMetrics.day, to),
      ),
    );
}

const sortPlatforms = (ps: Iterable<string>) =>
  [...ps].filter((p) => p !== "all").sort((a, b) => (PLATFORM_ORDER.indexOf(a) + 1 || 99) - (PLATFORM_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));

export interface FlowAnalytics {
  hasData: boolean;
  anchor: string | null;
  from: string | null;
  to: string | null;
  days: number;
  path: PathInfo | null;
  paths: PathInfo[];
  steps: (FlowStep & { surfaceId: string | null })[];
  funnel: Funnel | null;
  platforms: string[];
  byPlatform: Funnel[];
  previousConversion: number | null;
  change: number | null;
  biggestDrop: { key: string; name: string; drop: number } | null;
  outliers: { platform: string; key: string; drop: number; allDrop: number }[];
  trend: { day: string; first: number; last: number; conversion: number }[];
  trendPlatform: string;
  markers: { day: string; ideaId: string; statement: string; stepName: string }[];
  segments: string[];
}

/**
 * Funnel for a flow (or one of its paths) over the last `days` days of data, with the
 * previous period, per-platform comparison, daily trend and shipped-idea markers.
 * Periods end on the latest day that has numbers, so imported history keeps working.
 */
export async function flowAnalytics(
  db: Db,
  orgId: string,
  flow: FlowDetail,
  opts: { days?: number; pathId?: string | null; platform?: string | null } = {},
): Promise<FlowAnalytics> {
  const days = Math.min(Math.max(opts.days ?? 30, 1), 365);
  const paths = await listPaths(db, orgId, flow.id);
  const path = (opts.pathId && paths.find((p) => p.id === opts.pathId)) || null;
  const byId = new Map(flowOrder(flow).map((s) => [s.id, s]));
  const stepNodes = path ? path.nodeIds.map((id) => byId.get(id)).filter((s): s is FlowStep => !!s) : flow.mainPath;
  const surfaceOf = await nodeSurfaces(db, orgId, stepNodes.map((s) => s.id));
  const steps = stepNodes.map((s) => ({ ...s, surfaceId: surfaceOf.get(s.id) ?? null }));
  const surfaceIds = [...new Set(steps.map((s) => s.surfaceId).filter((x): x is string => !!x))];

  const empty: FlowAnalytics = {
    hasData: false, anchor: null, from: null, to: null, days, path, paths, steps, funnel: null, platforms: [], byPlatform: [],
    previousConversion: null, change: null, biggestDrop: null, outliers: [], trend: [], trendPlatform: "all", markers: [], segments: [],
  };
  const anchor = await latestDay(db, orgId, surfaceIds);
  if (!anchor) return empty;

  const from = addDays(anchor, -(days - 1));
  const prevFrom = addDays(from, -days);
  const raw = await metricRows(db, orgId, surfaceIds, prevFrom, anchor);
  const segments = [...new Set(raw.map((r) => r.segment).filter(Boolean))].sort();
  const daily = dailyValues(raw, path?.segment ?? null);
  const totals = totalsBetween(daily, from, anchor);
  const prevTotals = totalsBetween(daily, prevFrom, addDays(from, -1));
  const keyed = steps.map((s) => ({ key: s.id, surfaceId: s.surfaceId }));

  const funnel = buildFunnel(keyed, totals, "all");
  const platforms = sortPlatforms(new Set(daily.filter((r) => r.day >= from).map((r) => r.platform)));
  const byPlatform = platforms.map((p) => buildFunnel(keyed, totals, p));
  const previous = prevTotals.size ? buildFunnel(keyed, prevTotals, "all") : null;
  const change = previous?.conversion != null && funnel.conversion != null ? round1(funnel.conversion - previous.conversion) : null;

  const worst = biggestLeave(funnel);
  const biggestDrop: FlowAnalytics["biggestDrop"] = worst ? { ...worst, name: byId.get(worst.key)?.name ?? "" } : null;

  const measured = funnel.steps.filter((s) => s.users !== null);
  const trendPlatform = opts.platform && platforms.includes(opts.platform) ? opts.platform : "all";
  const trend =
    measured.length > 1 ? dailyTrend(daily, measured[0]!.surfaceId!, measured.at(-1)!.surfaceId!, trendPlatform, from, anchor) : [];

  const shipped = surfaceIds.length
    ? await db
        .select({ id: schema.ideas.id, day: schema.ideas.shippedAt, statement: schema.ideas.statement, surfaceId: schema.ideas.surfaceId })
        .from(schema.ideas)
        .where(and(eq(schema.ideas.orgId, orgId), inArray(schema.ideas.surfaceId, surfaceIds), eq(schema.ideas.status, "shipped")))
    : [];
  const stepBySurface = new Map(steps.filter((s) => s.surfaceId).map((s) => [s.surfaceId!, s.name]));
  const markers = shipped
    .filter((i) => i.day && i.day >= from && i.day <= anchor)
    .map((i) => ({ day: i.day!, ideaId: i.id, statement: i.statement, stepName: stepBySurface.get(i.surfaceId) ?? "" }))
    .sort((a, b) => a.day.localeCompare(b.day));

  return {
    hasData: measured.length > 0,
    anchor,
    from,
    to: anchor,
    days,
    path,
    paths,
    steps,
    funnel,
    platforms,
    byPlatform,
    previousConversion: previous?.conversion ?? null,
    change,
    biggestDrop,
    outliers: markOutliers(funnel, byPlatform),
    trend,
    trendPlatform,
    markers,
    segments,
  };
}

export interface FlowMetricsSummary {
  conversion: number | null;
  change: number | null;
  biggestDrop: { name: string; drop: number } | null;
  anchor: string | null;
}

/** Headline numbers for flow cards: main path, last 30 days of data. */
export async function flowSummaries(db: Db, orgId: string, days = 30): Promise<Record<string, FlowMetricsSummary>> {
  const flows = await db
    .select({ id: schema.flows.id, startNodeId: schema.flows.startNodeId, graph: schema.flows.graph })
    .from(schema.flows)
    .where(eq(schema.flows.orgId, orgId));
  const mains = flows.map((f) => ({ id: f.id, main: computeMainPath(f.startNodeId, (f.graph as { edges: { from: string; to: string }[] }).edges) }));
  const surfaceOf = await nodeSurfaces(db, orgId, [...new Set(mains.flatMap((m) => m.main))]);
  const surfaceIds = [...new Set(surfaceOf.values())];
  const anchor = await latestDay(db, orgId, surfaceIds);
  if (!anchor) return {};
  const from = addDays(anchor, -(days - 1));
  const daily = dailyValues(await metricRows(db, orgId, surfaceIds, addDays(from, -days), anchor), null);
  const totals = totalsBetween(daily, from, anchor);
  const prev = totalsBetween(daily, addDays(from, -days), addDays(from, -1));
  const names = new Map(
    (mains.length
      ? await db
          .select({ id: schema.designNodes.id, name: schema.designNodes.name })
          .from(schema.designNodes)
          .where(eq(schema.designNodes.orgId, orgId))
      : []
    ).map((n) => [n.id, n.name]),
  );
  const out: Record<string, FlowMetricsSummary> = {};
  for (const m of mains) {
    const keyed = m.main.map((id) => ({ key: id, surfaceId: surfaceOf.get(id) ?? null }));
    if (!keyed.some((k) => k.surfaceId && totals.has(`${k.surfaceId}|all`))) continue;
    const f = buildFunnel(keyed, totals, "all");
    const p = buildFunnel(keyed, prev, "all");
    const worst = biggestLeave(f);
    const drop = worst ? { name: names.get(worst.key) ?? "", drop: worst.drop } : null;
    out[m.id] = {
      conversion: f.conversion,
      change: f.conversion != null && p.conversion != null ? round1(f.conversion - p.conversion) : null,
      biggestDrop: drop,
      anchor,
    };
  }
  return out;
}

/* ---------------- Imports ---------------- */

export interface ImportSettings {
  mapping: ColumnMapping;
  dateFormat: DateFormat;
  /** Step label in the data → design node id (null = ignore). */
  labelMap: Record<string, string | null>;
}

export interface ImportSummary {
  rows: number;
  saved: number;
  days: number;
  from: string | null;
  to: string | null;
  platforms: string[];
  segments: string[];
  unmatched: string[];
  skippedDates: number;
}

async function loadImport(db: Db, orgId: string, importId: string) {
  const [row] = await db
    .select()
    .from(schema.metricImports)
    .where(and(eq(schema.metricImports.id, importId), eq(schema.metricImports.orgId, orgId)));
  if (!row) throw new UserFacingError("Import not found");
  return row;
}

function checkCsv(csv: string) {
  if (Buffer.byteLength(csv) > MAX_CSV_BYTES) throw new UserFacingError("That file is over 8 MB. Export fewer days or fewer columns.");
  if (!parseCsv(csv.slice(0, 200_000)).length) throw new UserFacingError("The file has no rows under its header line.");
}

/** Keep a CSV (uploaded, or downloaded from a Tableau view) until its columns are mapped. */
export async function startImport(
  deps: ServiceDeps,
  ws: Workspace,
  userId: string,
  flowId: string,
  input: { source: "csv"; csv: string; fileName?: string } | { source: "tableau"; viewId: string; viewName?: string },
) {
  const flow = await getFlow(deps.db, ws.orgId, flowId);
  if (!flow) throw new UserFacingError("Flow not found");
  let csv: string;
  if (input.source === "csv") csv = input.csv;
  else csv = await downloadTableauView(deps, ws.orgId, input.viewId);
  checkCsv(csv);
  const [row] = await deps.db
    .insert(schema.metricImports)
    .values({
      orgId: ws.orgId,
      flowId,
      source: input.source,
      sourceRef: input.source === "tableau" ? input.viewId : (input.fileName ?? null),
      sourceName: input.source === "tableau" ? (input.viewName ?? null) : (input.fileName ?? "CSV file"),
      pendingCsv: csv,
      createdBy: userId,
    })
    .returning({ id: schema.metricImports.id });
  return row!;
}

async function tableauDeps(deps: ServiceDeps, orgId: string) {
  const integration = await findActiveIntegration(deps.db, orgId, "tableau");
  if (!integration) throw new UserFacingError("Connect Tableau first (Integrations → Tableau).");
  const creds = await getCredentials(deps, integration.id, orgId);
  return { adapter: deps.registry.get<ReportAdapter>("tableau"), creds };
}

export async function listTableauViews(deps: ServiceDeps, orgId: string) {
  const { adapter, creds } = await tableauDeps(deps, orgId);
  return adapter.listViews(creds);
}

async function downloadTableauView(deps: ServiceDeps, orgId: string, viewId: string) {
  const { adapter, creds } = await tableauDeps(deps, orgId);
  return adapter.viewCsv(creds, viewId);
}

export interface ImportPreview {
  id: string;
  flowId: string;
  source: "csv" | "tableau";
  sourceName: string | null;
  status: "pending" | "done" | "error";
  headers: string[];
  sample: Record<string, string>[];
  total: number;
  settings: ImportSettings;
  labels: { label: string; users: number; nodeId: string | null }[];
  screens: { id: string; name: string }[];
  platforms: string[];
  segments: string[];
  from: string | null;
  to: string | null;
  badDates: string[];
}

/** Headers, a sample, the guessed (or given) mapping and which screen each step label goes to. */
export async function previewImport(
  db: Db,
  orgId: string,
  importId: string,
  override: Partial<Pick<ImportSettings, "mapping" | "dateFormat">> = {},
): Promise<ImportPreview> {
  const imp = await loadImport(db, orgId, importId);
  if (!imp.pendingCsv) throw new UserFacingError("This import was already applied.");
  const flow = await getFlow(db, orgId, imp.flowId);
  if (!flow) throw new UserFacingError("Flow not found");
  const rows = parseCsv(imp.pendingCsv);
  const headers = rows.length ? Object.keys(rows[0]!) : [];
  const stored = imp.settings as ImportSettings | null;
  const mapping = sanitizeMapping(override.mapping ?? stored?.mapping ?? guessMapping(headers, rows), headers);
  const dateFormat = override.dateFormat ?? stored?.dateFormat ?? "auto";
  const { points, badDates } = collectPoints(rows, mapping, { dateFormat });
  const labels = orderedLabels(points, mapping);
  const screens = flowOrder(flow).map((s) => ({ id: s.id, name: s.name }));
  const guessed = matchLabels(labels, screens);
  const labelMap = Object.fromEntries(labels.map((l) => [l, stored?.labelMap && l in stored.labelMap ? stored.labelMap[l]! : guessed[l]!]));
  const users = new Map<string, number>();
  for (const p of points) users.set(p.label, (users.get(p.label) ?? 0) + p.users);
  const daysSorted = [...new Set(points.map((p) => p.day))].sort();
  return {
    id: imp.id,
    flowId: imp.flowId,
    source: imp.source,
    sourceName: imp.sourceName,
    status: imp.status,
    headers,
    sample: rows.slice(0, 8),
    total: rows.length,
    settings: { mapping, dateFormat, labelMap },
    labels: labels.map((l) => ({ label: l, users: users.get(l) ?? 0, nodeId: labelMap[l] ?? null })),
    screens,
    platforms: sortPlatforms(new Set(points.map((p) => p.platform))).concat(points.some((p) => p.platform === "all") ? ["all"] : []),
    segments: [...new Set(points.map((p) => p.segment).filter(Boolean))].sort(),
    from: daysSorted[0] ?? null,
    to: daysSorted.at(-1) ?? null,
    badDates: badDates.slice(0, 5),
  };
}

/** Drop column names the file doesn't have (a stale mapping after the view changed). */
function sanitizeMapping(m: ColumnMapping, headers: string[]): ColumnMapping {
  const ok = (h?: string | null) => (h && headers.includes(h) ? h : null);
  if (m.format === "long") {
    return { format: "long", step: ok(m.step) ?? headers[0] ?? "", value: ok(m.value) ?? headers[1] ?? "", date: ok(m.date), platform: ok(m.platform), segment: ok(m.segment) };
  }
  return { format: "wide", steps: m.steps.filter((s) => headers.includes(s)), date: ok(m.date), platform: ok(m.platform), segment: ok(m.segment) };
}

async function writePoints(
  deps: Pick<ServiceDeps, "db">,
  ws: Workspace,
  userId: string | undefined,
  csv: string,
  settings: ImportSettings,
): Promise<ImportSummary> {
  const rows = parseCsv(csv);
  const headers = rows.length ? Object.keys(rows[0]!) : [];
  const mapping = sanitizeMapping(settings.mapping, headers);
  if (mapping.format === "long" ? !mapping.step || !mapping.value : !mapping.steps.length) {
    throw new UserFacingError("Choose which columns hold the steps and the number of users.");
  }
  const { points, badDates } = collectPoints(rows, mapping, { dateFormat: settings.dateFormat });
  if (!points.length) {
    throw new UserFacingError(
      badDates.length ? `No dates could be read, for example “${badDates[0]}”. Try another date format.` : "No numbers found in the chosen columns.",
    );
  }
  const surfaceByLabel = new Map<string, string>();
  for (const [label, nodeId] of Object.entries(settings.labelMap)) {
    if (nodeId) surfaceByLabel.set(label, await ensureSurface(deps.db, ws, nodeId, userId));
  }
  const values = points
    .filter((p) => surfaceByLabel.has(p.label))
    .map((p) => ({ orgId: ws.orgId, surfaceId: surfaceByLabel.get(p.label)!, platform: p.platform, segment: p.segment, day: p.day, users: p.users }));
  // Two labels mapped onto one surface add up.
  const merged = new Map<string, (typeof values)[number]>();
  for (const v of values) {
    const k = `${v.surfaceId}|${v.platform}|${v.segment}|${v.day}`;
    const cur = merged.get(k);
    if (cur) cur.users += v.users;
    else merged.set(k, { ...v });
  }
  const list = [...merged.values()];
  for (let i = 0; i < list.length; i += 500) {
    await deps.db
      .insert(schema.surfaceMetrics)
      .values(list.slice(i, i + 500))
      .onConflictDoUpdate({
        target: [schema.surfaceMetrics.surfaceId, schema.surfaceMetrics.platform, schema.surfaceMetrics.day, schema.surfaceMetrics.segment],
        set: { users: sql.raw("excluded.users") },
      });
  }
  const days = [...new Set(list.map((v) => v.day))].sort();
  const labels = [...new Set(points.map((p) => p.label))];
  return {
    rows: rows.length,
    saved: list.length,
    days: days.length,
    from: days[0] ?? null,
    to: days.at(-1) ?? null,
    platforms: [...new Set(list.map((v) => v.platform))],
    segments: [...new Set(list.map((v) => v.segment).filter(Boolean))].sort(),
    unmatched: labels.filter((l) => !surfaceByLabel.has(l)),
    skippedDates: badDates.length,
  };
}

/** Save the numbers with the chosen columns and screens. */
export async function applyImport(deps: Pick<ServiceDeps, "db">, ws: Workspace, userId: string, importId: string, settings: ImportSettings) {
  const imp = await loadImport(deps.db, ws.orgId, importId);
  if (!imp.pendingCsv) throw new UserFacingError("This import was already applied.");
  const flow = await getFlow(deps.db, ws.orgId, imp.flowId);
  if (!flow) throw new UserFacingError("Flow not found");
  const valid = new Set(flowOrder(flow).map((s) => s.id));
  const labelMap = Object.fromEntries(Object.entries(settings.labelMap).map(([l, n]) => [l, n && valid.has(n) ? n : null]));
  if (!Object.values(labelMap).some(Boolean)) throw new UserFacingError("Match at least one step in the data to a screen.");
  const clean = { ...settings, labelMap };
  const summary = await writePoints(deps, ws, userId, imp.pendingCsv, clean);
  await deps.db
    .update(schema.metricImports)
    .set({ status: "done", settings: clean, summary, pendingCsv: null, appliedAt: new Date() })
    .where(eq(schema.metricImports.id, imp.id));
  return { flowId: imp.flowId, summary };
}

/** Download the flow's Tableau view again and apply it with the saved mapping. */
export async function syncTableau(deps: ServiceDeps, ws: Workspace, userId: string, flowId: string) {
  const [last] = await deps.db
    .select()
    .from(schema.metricImports)
    .where(
      and(
        eq(schema.metricImports.orgId, ws.orgId),
        eq(schema.metricImports.flowId, flowId),
        eq(schema.metricImports.source, "tableau"),
        eq(schema.metricImports.status, "done"),
      ),
    )
    .orderBy(desc(schema.metricImports.appliedAt))
    .limit(1);
  if (!last?.sourceRef || !last.settings) throw new UserFacingError("Import a Tableau view for this flow first.");
  const csv = await downloadTableauView(deps, ws.orgId, last.sourceRef);
  checkCsv(csv);
  const summary = await writePoints(deps, ws, userId, csv, last.settings as ImportSettings);
  await deps.db.update(schema.metricImports).set({ summary, appliedAt: new Date() }).where(eq(schema.metricImports.id, last.id));
  return { summary, viewName: last.sourceName };
}

export async function listImports(db: Db, orgId: string, flowId: string) {
  return db
    .select({
      id: schema.metricImports.id,
      source: schema.metricImports.source,
      sourceName: schema.metricImports.sourceName,
      status: schema.metricImports.status,
      summary: schema.metricImports.summary,
      appliedAt: schema.metricImports.appliedAt,
      createdAt: schema.metricImports.createdAt,
      by: schema.users.name,
    })
    .from(schema.metricImports)
    .leftJoin(schema.users, eq(schema.users.id, schema.metricImports.createdBy))
    .where(and(eq(schema.metricImports.orgId, orgId), eq(schema.metricImports.flowId, flowId), eq(schema.metricImports.status, "done")))
    .orderBy(desc(schema.metricImports.appliedAt))
    .limit(20) as Promise<
    {
      id: string;
      source: "csv" | "tableau";
      sourceName: string | null;
      status: string;
      summary: ImportSummary | null;
      appliedAt: Date | null;
      createdAt: Date;
      by: string | null;
    }[]
  >;
}

/** Imports that were started but never mapped, older than a day: dropped to keep the table small. */
export async function pruneStaleImports(db: Db) {
  await db
    .delete(schema.metricImports)
    .where(and(eq(schema.metricImports.status, "pending"), lte(schema.metricImports.createdAt, new Date(Date.now() - 864e5))));
}

/* ---------------- One step ---------------- */

export interface StepScreen {
  mappingId: string | null;
  nodeId: string;
  name: string;
  thumbnailUrl: string | null;
  platform: string;
  label: string | null;
}

export interface StepNumbers {
  anchor: string | null;
  from: string | null;
  days: number;
  /** Users per platform ("all" first) and the share who go on to the next step. */
  rows: { platform: string; users: number; next: number | null; rate: number | null }[];
  nextName: string | null;
}

/** One step of a flow: its screens (main, per platform, states), numbers and neighbours. */
export async function stepDetail(db: Db, orgId: string, flow: FlowDetail, nodeId: string, days = 30) {
  const order = flowOrder(flow);
  const step = order.find((s) => s.id === nodeId);
  if (!step) return undefined;
  const mainIdx = flow.mainPath.findIndex((s) => s.id === nodeId);
  const prev = mainIdx > 0 ? flow.mainPath[mainIdx - 1]! : null;
  const next = mainIdx >= 0 && mainIdx < flow.mainPath.length - 1 ? flow.mainPath[mainIdx + 1]! : null;

  const surfaceOf = await nodeSurfaces(db, orgId, [nodeId, ...(next ? [next.id] : [])]);
  const surfaceId = surfaceOf.get(nodeId) ?? null;
  let surface: { id: string; name: string } | null = null;
  let screens: StepScreen[] = [{ mappingId: null, nodeId: step.id, name: step.name, thumbnailUrl: step.thumbnailUrl, platform: "all", label: null }];
  if (surfaceId) {
    [surface = null] = await db
      .select({ id: schema.productSurfaces.id, name: schema.productSurfaces.name })
      .from(schema.productSurfaces)
      .where(eq(schema.productSurfaces.id, surfaceId));
    const rows = await db
      .select({
        mappingId: schema.mappings.id,
        nodeId: schema.designNodes.id,
        name: schema.designNodes.name,
        thumbnailUrl: schema.designNodes.thumbnailUrl,
        platform: schema.mappings.platform,
        label: schema.mappings.label,
      })
      .from(schema.mappings)
      .innerJoin(schema.designNodes, eq(schema.designNodes.id, schema.mappings.designNodeId))
      .where(and(eq(schema.mappings.surfaceId, surfaceId), eq(schema.mappings.orgId, orgId)))
      .orderBy(asc(schema.mappings.createdAt));
    // This flow's screen first; other flows' screens of the same surface are shown as states too.
    const own = rows.find((r) => r.nodeId === nodeId && r.label === null);
    screens = [
      ...(own ? [own] : screens),
      ...rows.filter((r) => r !== own && (r.label !== null || r.platform !== "all")),
    ];
  }

  const numbers: StepNumbers = { anchor: null, from: null, days, rows: [], nextName: next?.name ?? null };
  const nextSurface = next ? (surfaceOf.get(next.id) ?? null) : null;
  if (surfaceId) {
    const anchor = await latestDay(db, orgId, [surfaceId]);
    if (anchor) {
      const from = addDays(anchor, -(days - 1));
      const daily = dailyValues(await metricRows(db, orgId, [surfaceId, ...(nextSurface ? [nextSurface] : [])], from, anchor), null);
      const totals = totalsBetween(daily, from, anchor);
      const platforms = ["all", ...sortPlatforms(new Set(daily.map((r) => r.platform)))];
      numbers.anchor = anchor;
      numbers.from = from;
      numbers.rows = platforms
        .filter((p) => totals.has(`${surfaceId}|${p}`))
        .map((p) => {
          const users = totals.get(`${surfaceId}|${p}`) ?? 0;
          const n = nextSurface ? (totals.get(`${nextSurface}|${p}`) ?? null) : null;
          return { platform: p, users, next: n, rate: n !== null && users ? round1((100 * n) / users) : null };
        });
    }
  }

  const otherFrames = await db
    .select({ id: schema.designNodes.id, name: schema.designNodes.name, pageName: schema.designNodes.pageName })
    .from(schema.designNodes)
    .where(and(eq(schema.designNodes.orgId, orgId), eq(schema.designNodes.sourceId, flow.source.id)))
    .orderBy(asc(schema.designNodes.pageName), asc(schema.designNodes.name));

  return {
    step,
    onMainPath: mainIdx >= 0,
    position: mainIdx >= 0 ? mainIdx + 1 : null,
    prev,
    next,
    surface,
    screens,
    numbers,
    frames: otherFrames.filter((f) => !screens.some((s) => s.nodeId === f.id)),
  };
}

/** Attach another screen to a step: a platform's version of it, or a state such as an error. */
export async function addStepScreen(
  db: Db,
  ws: Workspace,
  userId: string,
  nodeId: string,
  input: { screenNodeId: string; platform: string; label?: string | null },
) {
  const surfaceId = await ensureSurface(db, ws, nodeId, userId);
  const [node] = await db
    .select({ id: schema.designNodes.id })
    .from(schema.designNodes)
    .where(and(eq(schema.designNodes.id, input.screenNodeId), eq(schema.designNodes.orgId, ws.orgId)));
  if (!node) throw new UserFacingError("That screen isn't in this workspace.");
  const label = input.label?.trim() || null;
  if (!label && input.platform === "all") throw new UserFacingError("Name the state (e.g. “Error”), or pick the platform this screen is for.");
  if (input.screenNodeId === nodeId && !label) throw new UserFacingError("That's already the main screen of this step.");
  await db
    .insert(schema.mappings)
    .values({ orgId: ws.orgId, designNodeId: input.screenNodeId, surfaceId, confidence: 1, source: "human", confirmedBy: userId, platform: input.platform, label: label ?? input.platform })
    .onConflictDoUpdate({
      target: [schema.mappings.designNodeId, schema.mappings.surfaceId],
      set: { platform: input.platform, label: label ?? input.platform, confirmedBy: userId },
    });
  return surfaceId;
}

export async function removeStepScreen(db: Db, orgId: string, mappingId: string) {
  const res = await db
    .delete(schema.mappings)
    .where(and(eq(schema.mappings.id, mappingId), eq(schema.mappings.orgId, orgId), sql`${schema.mappings.label} is not null`))
    .returning({ id: schema.mappings.id });
  return res.length > 0;
}
