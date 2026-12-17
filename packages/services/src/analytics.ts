/**
 * Funnel numbers on flows.
 *
 * Numbers belong to product surfaces (the stable pivot between design and production), not to
 * flows: a flow is re-read from Figma on every sync, a surface stays. Each step of a flow is a
 * design node; its main mapping (label null) says which surface it is. Extra mappings with a
 * label are other states of the same step (an error state, a sheet).
 */
import { and, asc, desc, eq, gte, inArray, isNull, lte, max, ne, sql } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import type { ReportAdapter, SheetAdapter, SheetWorkbookDTO } from "@loupe/connectors";
import { UserFacingError } from "./errors.js";
import { DEMO_FILE_PREFIX } from "./design-sources.js";
import { findActiveIntegration, getCredentials, type ServiceDeps } from "./integrations.js";
import { BOARD_KEY, createBoardNode, getFlow, mainPathOf, type FlowDetail, type FlowStep, type Graph } from "./flows.js";
import { alias } from "drizzle-orm/pg-core";
import type { Workspace } from "./workspace.js";
import {
  PLATFORM_ORDER,
  addDays,
  biggestLeave,
  buildFunnel,
  collectPoints,
  expandRateColumns,
  conversionBetween,
  dailyTrend,
  dailyValues,
  guessMapping,
  markOutliers,
  matchLabels,
  orderedLabels,
  parseCsv,
  periodWindow,
  isVariantSegment,
  looksMonthly,
  metricValue,
  parseDay,
  sheetMetrics,
  type MetricUnit,
  monthAnchor,
  round1,
  TAB_COLUMN,
  toCsv,
  totalsBetween,
  type ColumnMapping,
  type Granularity,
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
    .select({ id: schema.designNodes.id, name: schema.designNodes.name, linkedNodeId: schema.designNodes.linkedNodeId })
    .from(schema.designNodes)
    .where(and(eq(schema.designNodes.id, nodeId), eq(schema.designNodes.orgId, ws.orgId)));
  if (!node) throw new UserFacingError("That screen isn't in this workspace.");
  const name = node.name.trim();
  // Sample screens never share numbers with real ones, whatever their names.
  const sample = await isSampleNode(db, node.id, node.linkedNodeId);
  const board = await isBoardNode(db, node.id);
  let [surface] = sample
    ? []
    : await db
        .select({ id: schema.productSurfaces.id })
        .from(schema.productSurfaces)
        .where(
          and(
            eq(schema.productSurfaces.projectId, ws.projectId),
            sql`lower(${schema.productSurfaces.name}) = ${name.toLowerCase()}`,
            sql`not exists (
              select 1 from ${schema.mappings} m
              join ${schema.designNodes} n on n.id = m.design_node_id
              left join ${schema.designNodes} l on l.id = n.linked_node_id
              join ${schema.designSources} s on s.id = n.source_id
              left join ${schema.designSources} ls on ls.id = l.source_id
              where m.surface_id = ${schema.productSurfaces.id}
                and (s.external_key like ${`${DEMO_FILE_PREFIX}%`} or ls.external_key like ${`${DEMO_FILE_PREFIX}%`}))`,
            // Steps built in Loupe are each their own step: one never takes over another's numbers by name.
            ...(board
              ? [sql`not exists (
              select 1 from ${schema.mappings} m
              join ${schema.designNodes} n on n.id = m.design_node_id
              join ${schema.designSources} s on s.id = n.source_id
              where m.surface_id = ${schema.productSurfaces.id} and m.label is null and s.external_key = ${BOARD_KEY})`]
              : []),
          ),
        )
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

async function isBoardNode(db: Db, nodeId: string) {
  const [row] = await db
    .select({ key: schema.designSources.externalKey })
    .from(schema.designNodes)
    .innerJoin(schema.designSources, eq(schema.designSources.id, schema.designNodes.sourceId))
    .where(eq(schema.designNodes.id, nodeId));
  return row?.key === BOARD_KEY;
}

/** A screen of the sample data, or a step that shows one. */
async function isSampleNode(db: Db, nodeId: string, linkedNodeId: string | null) {
  const ids = [nodeId, ...(linkedNodeId ? [linkedNodeId] : [])];
  const rows = await db
    .select({ key: schema.designSources.externalKey })
    .from(schema.designNodes)
    .innerJoin(schema.designSources, eq(schema.designSources.id, schema.designNodes.sourceId))
    .where(inArray(schema.designNodes.id, ids));
  return rows.some((r) => r.key.startsWith(DEMO_FILE_PREFIX));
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

/**
 * Screens in the order a person meets them: each side screen (a persona's own step, an error
 * screen) right after the screen it branches from. Paths are kept in this order.
 */
export function readingOrder(flow: Pick<FlowDetail, "mainPath" | "sideScreens" | "edges">): string[] {
  const side = flow.sideScreens.map((s) => s.id);
  const out: string[] = [];
  const placed = new Set<string>();
  const visit = (id: string) => {
    out.push(id);
    placed.add(id);
    for (const c of side) if (!placed.has(c) && flow.edges.some((e) => e.from === id && e.to === c)) visit(c);
  };
  for (const m of flow.mainPath) if (!placed.has(m.id)) visit(m.id);
  for (const s of side) if (!placed.has(s)) visit(s);
  return out;
}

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
  const order = readingOrder(flow);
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

/** The months with numbers when the data is monthly, else null. */
async function monthlyDays(db: Db, orgId: string, surfaceIds: string[], anchor: string): Promise<string[] | null> {
  if (!anchor.endsWith("-01") || !surfaceIds.length) return null;
  const rows = await db
    .selectDistinct({ day: schema.surfaceMetrics.day })
    .from(schema.surfaceMetrics)
    .where(and(eq(schema.surfaceMetrics.orgId, orgId), inArray(schema.surfaceMetrics.surfaceId, surfaceIds), gte(schema.surfaceMetrics.day, addDays(anchor, -1100))))
    .limit(60);
  const days = rows.map((r) => r.day);
  return looksMonthly(days) ? days.sort() : null;
}

export interface PeriodOpts {
  days?: number;
  /** Monthly data: one month, "YYYY-MM". */
  month?: string | null;
  today?: string;
}

/** The period to show: the latest data, or for monthly data the latest whole month (or the one asked for). */
async function resolvePeriod(db: Db, orgId: string, surfaceIds: string[], opts: PeriodOpts) {
  const days = Math.min(Math.max(opts.days ?? 30, 1), 365);
  const latest = await latestDay(db, orgId, surfaceIds);
  if (!latest) return null;
  const months = await monthlyDays(db, orgId, surfaceIds, latest);
  if (!months) return { anchor: latest, granularity: "day" as Granularity, ...periodWindow(latest, "day", days), monthList: [] as string[], partial: null, picked: false };
  const m = monthAnchor(months, opts.today ?? new Date().toISOString().slice(0, 10), opts.month);
  return { anchor: m.anchor, granularity: "month" as Granularity, ...periodWindow(m.anchor, "month", m.picked ? 30 : days), monthList: months, partial: m.partial, picked: m.picked };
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
  /** "month" when the numbers come one per month (monthly sheet tabs); periods are then whole months. */
  granularity: Granularity;
  months: number | null;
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
  /** Monthly data: the months with numbers, newest first ("YYYY-MM-01"). */
  monthsAvailable: string[];
  /** Monthly data: the current calendar month, still filling up. */
  partialMonth: string | null;
  /** Monthly data: the single month shown ("YYYY-MM"), when the period is one month. */
  month: string | null;
  /** Numbers that aren't people on a step: ticket sizes, fee %, side ratios. */
  metrics: FlowMetric[];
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
  opts: PeriodOpts & { pathId?: string | null; platform?: string | null } = {},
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
    hasData: false, anchor: null, from: null, to: null, days, granularity: "day", months: null, path, paths, steps, funnel: null, platforms: [], byPlatform: [],
    previousConversion: null, change: null, biggestDrop: null, outliers: [], trend: [], trendPlatform: "all", markers: [], segments: [],
    monthsAvailable: [], partialMonth: null, month: null, metrics: [],
  };
  const period = await resolvePeriod(db, orgId, surfaceIds, opts);
  if (!period) return { ...empty, metrics: await flowMetricsFor(db, orgId, flow.id, null) };
  const { anchor, granularity, from, prevFrom, prevTo, months } = period;
  const raw = await metricRows(db, orgId, surfaceIds, prevFrom, anchor);
  const segments = [...new Set(raw.map((r) => r.segment).filter((x) => x && !isVariantSegment(x)))].sort();
  const daily = dailyValues(raw, path?.segment ?? null);
  const totals = totalsBetween(daily, from, anchor);
  const prevTotals = totalsBetween(daily, prevFrom, prevTo);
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
    granularity,
    months,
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
    monthsAvailable: [...period.monthList].reverse(),
    partialMonth: period.partial,
    month: granularity === "month" && months === 1 ? anchor.slice(0, 7) : null,
    metrics: await flowMetricsFor(db, orgId, flow.id, { granularity, from, to: anchor, prevFrom, prevTo }),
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
    .where(and(eq(schema.flows.orgId, orgId), isNull(schema.flows.deletedAt), isNull(schema.flows.archivedAt)));
  const mains = flows.map((f) => ({ id: f.id, main: mainPathOf(f.startNodeId, f.graph as Graph) }));
  const surfaceOf = await nodeSurfaces(db, orgId, [...new Set(mains.flatMap((m) => m.main))]);
  if (!surfaceOf.size) return {};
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
    // Each flow's period ends on its own latest data (flows fed by different sheets differ).
    const surfaceIds = [...new Set(keyed.map((k) => k.surfaceId).filter((x): x is string => !!x))];
    const w = await resolvePeriod(db, orgId, surfaceIds, { days });
    if (!w) continue;
    const anchor = w.anchor;
    const daily = dailyValues(await metricRows(db, orgId, surfaceIds, w.prevFrom, anchor), null);
    const totals = totalsBetween(daily, w.from, anchor);
    const prev = totalsBetween(daily, w.prevFrom, w.prevTo);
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
  /** Google Sheets: tabs to leave out. Every other tab is read, including tabs added later. */
  skipTabs?: string[];
}

export interface ImportSummary {
  rows: number;
  saved: number;
  days: number;
  from: string | null;
  to: string | null;
  platforms: string[];
  segments: string[];
  /** A/B test variants found in the data's variant column. */
  variants?: string[];
  unmatched: string[];
  skippedDates: number;
  /** Google Sheets: the tabs read. */
  tabs?: string[];
  /** Other numbers found (ticket sizes, fee %, side ratios). */
  metrics?: string[];
}

async function loadImport(db: Db, orgId: string, importId: string) {
  const [row] = await db
    .select()
    .from(schema.metricImports)
    .where(and(eq(schema.metricImports.id, importId), eq(schema.metricImports.orgId, orgId)));
  if (!row) throw new UserFacingError("Import not found");
  return row;
}

/** Rows of an import; a sheet of step-to-step rates becomes counts per step. */
const readRows = (csv: string) => expandRateColumns(parseCsv(csv));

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
  input:
    | { source: "csv"; csv: string; fileName?: string }
    | { source: "tableau"; viewId: string; viewName?: string }
    | { source: "sheets"; link: string },
) {
  const flow = await getFlow(deps.db, ws.orgId, flowId);
  if (!flow) throw new UserFacingError("Flow not found");
  let csv: string;
  let ref: string | null = null;
  let name: string | null = null;
  if (input.source === "csv") {
    csv = input.csv;
    ref = input.fileName ?? null;
    name = input.fileName ?? "CSV file";
  } else if (input.source === "tableau") {
    csv = await downloadTableauView(deps, ws.orgId, input.viewId);
    ref = input.viewId;
    name = input.viewName ?? null;
  } else {
    const wb = await readSheet(deps, ws.orgId, input.link);
    csv = workbookCsv(wb, []);
    ref = wb.id;
    name = wb.title ?? "Google Sheet";
  }
  checkCsv(csv);
  const [row] = await deps.db
    .insert(schema.metricImports)
    .values({
      orgId: ws.orgId,
      flowId,
      source: input.source,
      sourceRef: ref,
      sourceName: name,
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

/** labelMap value that turns a step label in the data into a new step (built flows). */
export const NEW_STEP = "new";

/* ---------------- Google Sheets ---------------- */

/** Read a sheet with the workspace's Google connection, or as a link-shared sheet without one. */
async function readSheet(deps: ServiceDeps, orgId: string, linkOrId: string): Promise<SheetWorkbookDTO> {
  const adapter = deps.registry.get<SheetAdapter>("google-sheets");
  const id = adapter.parseSpreadsheetId(linkOrId);
  if (!id) throw new UserFacingError("Paste the link of a Google Sheet (it looks like docs.google.com/spreadsheets/d/…).");
  const integration = await findActiveIntegration(deps.db, orgId, "google-sheets");
  const creds = integration ? await getCredentials(deps, integration.id, orgId) : null;
  try {
    return await adapter.readWorkbook(creds, id);
  } catch (e) {
    // A connected account that can't see the sheet: a link-shared sheet may still open.
    if (creds) return adapter.readWorkbook(null, id).catch(() => Promise.reject(e));
    throw e;
  }
}

/**
 * Every tab as one table: each tab's first row with two or more filled cells is its header,
 * and a "Sheet tab" column says where each row came from (monthly tabs date their rows).
 */
export function workbookCsv(wb: Pick<SheetWorkbookDTO, "tabs">, skipTabs: string[]): string {
  const skip = new Set(skipTabs);
  const headers: string[] = [];
  const rows: Record<string, string>[] = [];
  for (const tab of wb.tabs) {
    if (skip.has(tab.title)) continue;
    const h = tab.rows.findIndex((r) => r.filter((c) => c.trim()).length >= 2);
    if (h < 0) continue;
    const seen = new Map<string, number>();
    const keys = tab.rows[h]!.map((c, i) => {
      let k = c.trim() || `Column ${i + 1}`;
      if (k === TAB_COLUMN) k = `${k} (data)`;
      const n = (seen.get(k) ?? 0) + 1;
      seen.set(k, n);
      return n > 1 ? `${k} ${n}` : k;
    });
    for (const k of keys) if (!headers.includes(k)) headers.push(k);
    for (const r of tab.rows.slice(h + 1)) {
      if (!r.some((c) => c.trim())) continue;
      const row: Record<string, string> = { [TAB_COLUMN]: tab.title };
      keys.forEach((k, i) => (row[k] = (r[i] ?? "").trim()));
      rows.push(row);
    }
  }
  if (!rows.length) throw new UserFacingError("No tab in that sheet has a header row and data under it.");
  return toCsv([TAB_COLUMN, ...headers], rows);
}

/** Rows from the tabs that aren't skipped. */
const keepTabs = (rows: Record<string, string>[], skipTabs?: string[]) =>
  skipTabs?.length ? rows.filter((r) => !skipTabs.includes(r[TAB_COLUMN] ?? "")) : rows;

/** Read the sheet again and apply it with the saved mapping (new monthly tabs come in too). */
export async function syncSheet(deps: ServiceDeps, ws: Pick<Workspace, "orgId" | "projectId">, userId: string | undefined, importId: string) {
  const imp = await loadImport(deps.db, ws.orgId, importId);
  if (imp.source !== "sheets" || !imp.sourceRef || !imp.settings) throw new UserFacingError("Connect a Google Sheet to this flow first.");
  try {
    const wb = await readSheet(deps, ws.orgId, `https://docs.google.com/spreadsheets/d/${imp.sourceRef}`);
    const settings = imp.settings as ImportSettings;
    const csv = workbookCsv(wb, settings.skipTabs ?? []);
    checkCsv(csv);
    const summary = await writePoints(deps, ws as Workspace, userId, csv, settings, { importId: imp.id, flowId: imp.flowId });
    await deps.db
      .update(schema.metricImports)
      .set({ summary, appliedAt: new Date(), lastSyncError: null, sourceName: wb.title ?? imp.sourceName })
      .where(eq(schema.metricImports.id, imp.id));
    return { summary, flowId: imp.flowId, sheetName: wb.title ?? imp.sourceName };
  } catch (e) {
    const msg = e instanceof UserFacingError ? e.message : ((e as { userMessage?: string }).userMessage ?? "Could not read the sheet.");
    await deps.db.update(schema.metricImports).set({ lastSyncError: msg.slice(0, 300) }).where(eq(schema.metricImports.id, imp.id));
    throw e;
  }
}

export async function setSheetAutoSync(db: Db, orgId: string, importId: string, autoSync: boolean) {
  const res = await db
    .update(schema.metricImports)
    .set({ autoSync })
    .where(and(eq(schema.metricImports.id, importId), eq(schema.metricImports.orgId, orgId), eq(schema.metricImports.source, "sheets")))
    .returning({ flowId: schema.metricImports.flowId });
  if (!res.length) throw new UserFacingError("Sheet not found");
  return res[0]!;
}

/** Background: sync every auto-syncing sheet last read more than `everyMs` ago. */
export async function syncDueSheets(deps: ServiceDeps, everyMs = 6 * 3600_000) {
  const due = await deps.db
    .select({ id: schema.metricImports.id, orgId: schema.metricImports.orgId, projectId: schema.designSources.projectId })
    .from(schema.metricImports)
    .innerJoin(schema.flows, eq(schema.flows.id, schema.metricImports.flowId))
    .innerJoin(schema.designSources, eq(schema.designSources.id, schema.flows.sourceId))
    .where(
      and(
        eq(schema.metricImports.source, "sheets"),
        eq(schema.metricImports.status, "done"),
        eq(schema.metricImports.autoSync, true),
        isNull(schema.flows.archivedAt),
        isNull(schema.flows.deletedAt),
        lte(schema.metricImports.appliedAt, new Date(Date.now() - everyMs)),
      ),
    )
    .limit(50);
  let ok = 0;
  for (const d of due) {
    try {
      await syncSheet(deps, { orgId: d.orgId, projectId: d.projectId }, undefined, d.id);
      ok++;
    } catch {
      /* recorded on the import as lastSyncError */
    }
  }
  return { due: due.length, ok };
}

export interface ImportPreview {
  id: string;
  flowId: string;
  source: "csv" | "tableau" | "sheets";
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
  variants: string[];
  from: string | null;
  to: string | null;
  badDates: string[];
  /** Google Sheets: every tab, and whether it's read. */
  tabs: { title: string; rows: number; skipped: boolean }[];
}

/** Headers, a sample, the guessed (or given) mapping and which screen each step label goes to. */
export async function previewImport(
  db: Db,
  orgId: string,
  importId: string,
  override: Partial<Pick<ImportSettings, "mapping" | "dateFormat" | "skipTabs">> = {},
): Promise<ImportPreview> {
  const imp = await loadImport(db, orgId, importId);
  if (!imp.pendingCsv) throw new UserFacingError("This import was already applied.");
  const flow = await getFlow(db, orgId, imp.flowId);
  if (!flow) throw new UserFacingError("Flow not found");
  const allRows = readRows(imp.pendingCsv);
  const headers = allRows.length ? Object.keys(allRows[0]!) : [];
  const stored = imp.settings as ImportSettings | null;
  const skipTabs = override.skipTabs ?? stored?.skipTabs ?? [];
  const tabCounts = new Map<string, number>();
  if (imp.source === "sheets") for (const r of allRows) tabCounts.set(r[TAB_COLUMN] ?? "", (tabCounts.get(r[TAB_COLUMN] ?? "") ?? 0) + 1);
  const rows = keepTabs(allRows, skipTabs);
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
    settings: { mapping, dateFormat, labelMap, ...(imp.source === "sheets" ? { skipTabs } : {}) },
    labels: labels.map((l) => ({ label: l, users: users.get(l) ?? 0, nodeId: labelMap[l] ?? null })),
    screens,
    platforms: sortPlatforms(new Set(points.map((p) => p.platform))).concat(points.some((p) => p.platform === "all") ? ["all"] : []),
    segments: [...new Set(points.map((p) => p.segment).filter((x) => x && !isVariantSegment(x)))].sort(),
    variants: [...new Set(points.map((p) => p.segment).filter(isVariantSegment).map((x) => x.slice(3)))].sort(),
    from: daysSorted[0] ?? null,
    to: daysSorted.at(-1) ?? null,
    badDates: badDates.slice(0, 5),
    tabs: [...tabCounts.entries()].map(([title, n]) => ({ title, rows: n, skipped: skipTabs.includes(title) })),
  };
}

/** Drop column names the file doesn't have (a stale mapping after the view changed). */
function sanitizeMapping(m: ColumnMapping, headers: string[]): ColumnMapping {
  const ok = (h?: string | null) => (h && headers.includes(h) ? h : null);
  if (m.format === "long") {
    const platformColumns = (m.platformColumns ?? []).filter((c) => headers.includes(c));
    return {
      format: "long",
      step: ok(m.step) ?? headers[0] ?? "",
      value: platformColumns.length ? "" : (ok(m.value) ?? headers[1] ?? ""),
      platformColumns: platformColumns.length ? platformColumns : null,
      date: ok(m.date),
      platform: platformColumns.length ? null : ok(m.platform),
      segment: ok(m.segment),
      variant: ok(m.variant),
    };
  }
  return { format: "wide", steps: m.steps.filter((s) => headers.includes(s)), date: ok(m.date), platform: ok(m.platform), segment: ok(m.segment), variant: ok(m.variant) };
}

async function writePoints(
  deps: Pick<ServiceDeps, "db">,
  ws: Workspace,
  userId: string | undefined,
  csv: string,
  settings: ImportSettings,
  target: { importId: string; flowId: string },
): Promise<ImportSummary> {
  const raw = keepTabs(parseCsv(csv), settings.skipTabs);
  const rows = expandRateColumns(raw);
  const headers = rows.length ? Object.keys(rows[0]!) : [];
  const mapping = sanitizeMapping(settings.mapping, headers);
  if (mapping.format === "long" ? !mapping.step || (!mapping.value && !mapping.platformColumns?.length) : !mapping.steps.length) {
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
  const metrics = await writeFlowMetrics(deps.db, ws.orgId, target, raw, rows, mapping, settings);
  const days = [...new Set(list.map((v) => v.day))].sort();
  const labels = [...new Set(points.map((p) => p.label))];
  return {
    rows: rows.length,
    saved: list.length,
    days: days.length,
    from: days[0] ?? null,
    to: days.at(-1) ?? null,
    platforms: [...new Set(list.map((v) => v.platform))],
    segments: [...new Set(list.map((v) => v.segment).filter((x) => x && !isVariantSegment(x)))].sort(),
    variants: [...new Set(list.map((v) => v.segment).filter(isVariantSegment).map((x) => x.slice(3)))].sort(),
    unmatched: labels.filter((l) => !surfaceByLabel.has(l)),
    skippedDates: badDates.length,
    metrics,
    ...(headers.includes(TAB_COLUMN) ? { tabs: [...new Set(rows.map((r) => r[TAB_COLUMN] ?? ""))] } : {}),
  };
}

/**
 * Keep the data's other numbers (ticket sizes, fee %, side ratios) for the flow, one value per
 * day: averaged across rows for amounts and percents, added up for counts. Replaces what the
 * same import saved before.
 */
async function writeFlowMetrics(
  db: Db,
  orgId: string,
  target: { importId: string; flowId: string },
  raw: Record<string, string>[],
  rows: Record<string, string>[],
  mapping: ColumnMapping,
  settings: ImportSettings,
) {
  // A step column nobody matched to a screen is still a number worth showing, so only matched ones count as used.
  const mapped = (l: string) => !!settings.labelMap[l];
  const used = [mapping.date, mapping.platform, mapping.segment, mapping.variant, ...(mapping.format === "wide" ? mapping.steps.filter(mapped) : [mapping.step, mapping.value, ...(mapping.platformColumns ?? [])])]
    .filter((x): x is string => !!x);
  const labels = Object.keys(settings.labelMap).filter(mapped);
  // Long data has one row per step: its other columns aren't about the flow as a whole.
  const defs = mapping.format === "wide" && raw.length === rows.length ? sheetMetrics(raw, labels, used) : [];
  const today = new Date().toISOString().slice(0, 10);
  const values: (typeof schema.flowMetrics.$inferInsert)[] = [];
  defs.forEach((d, position) => {
    const byDay = new Map<string, number[]>();
    raw.forEach((r, i) => {
      const day = mapping.date ? parseDay(rows[i]![mapping.date] ?? "", settings.dateFormat) : today;
      const v = metricValue(r[d.column], d.unit, d.column, raw);
      if (!day || Number.isNaN(v)) return;
      byDay.set(day, [...(byDay.get(day) ?? []), v]);
    });
    const nodeId = d.attach ? (settings.labelMap[d.attach] ?? null) : null;
    for (const [day, vs] of byDay) {
      const value = d.unit === "number" ? vs.reduce((a, b) => a + b, 0) : vs.reduce((a, b) => a + b, 0) / vs.length;
      values.push({ importId: target.importId, orgId, flowId: target.flowId, name: d.name, unit: d.unit, nodeId: nodeId && nodeId !== NEW_STEP ? nodeId : null, position, day, value });
    }
  });
  await db.delete(schema.flowMetrics).where(eq(schema.flowMetrics.importId, target.importId));
  for (let i = 0; i < values.length; i += 500) await db.insert(schema.flowMetrics).values(values.slice(i, i + 500)).onConflictDoNothing();
  return defs.map((d) => d.name);
}

export interface FlowMetric {
  name: string;
  unit: MetricUnit;
  /** The step it describes, if any. */
  nodeId: string | null;
  /** In the period (averaged for amounts and percents, added up for counts); null without data then. */
  value: number | null;
  previous: number | null;
  /** One value per month (monthly data) or day, oldest first, up to the period's end. */
  series: { day: string; value: number }[];
}

/** The flow's other numbers for a period, with the period before and a short history. */
async function flowMetricsFor(
  db: Db,
  orgId: string,
  flowId: string,
  period: { granularity: Granularity; from: string; to: string; prevFrom: string; prevTo: string } | null,
): Promise<FlowMetric[]> {
  if (!period) return [];
  const rows = await db
    .select({
      importId: schema.flowMetrics.importId,
      name: schema.flowMetrics.name,
      unit: schema.flowMetrics.unit,
      nodeId: schema.flowMetrics.nodeId,
      position: schema.flowMetrics.position,
      day: schema.flowMetrics.day,
      value: schema.flowMetrics.value,
      appliedAt: schema.metricImports.appliedAt,
    })
    .from(schema.flowMetrics)
    .innerJoin(schema.metricImports, eq(schema.metricImports.id, schema.flowMetrics.importId))
    .where(and(eq(schema.flowMetrics.orgId, orgId), eq(schema.flowMetrics.flowId, flowId), lte(schema.flowMetrics.day, period.to)))
    .orderBy(asc(schema.metricImports.appliedAt), asc(schema.flowMetrics.position));
  // The newest import wins when two have the same metric.
  const latest = new Map<string, string>();
  for (const r of rows) latest.set(r.name, r.importId);
  const out = new Map<string, FlowMetric & { points: Map<string, number> }>();
  for (const r of rows) {
    if (latest.get(r.name) !== r.importId) continue;
    const m = out.get(r.name) ?? { name: r.name, unit: r.unit as MetricUnit, nodeId: r.nodeId, value: null, previous: null, series: [], points: new Map() };
    m.points.set(r.day, r.value);
    out.set(r.name, m);
  }
  const over = (points: Map<string, number>, unit: MetricUnit, from: string, to: string) => {
    const vs = [...points].filter(([d]) => d >= from && d <= to).map(([, v]) => v);
    if (!vs.length) return null;
    const sum = vs.reduce((a, b) => a + b, 0);
    return unit === "number" ? sum : sum / vs.length;
  };
  return [...out.values()].map(({ points, ...m }) => ({
    ...m,
    value: over(points, m.unit, period.from, period.to),
    previous: over(points, m.unit, period.prevFrom, period.prevTo),
    series: [...points]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(period.granularity === "month" ? -12 : -30)
      .map(([day, value]) => ({ day, value })),
  }));
}

/** Save the numbers with the chosen columns and screens. */
export async function applyImport(
  deps: Pick<ServiceDeps, "db">,
  ws: Workspace,
  userId: string,
  importId: string,
  settings: ImportSettings,
  opts: { autoSync?: boolean } = {},
) {
  const imp = await loadImport(deps.db, ws.orgId, importId);
  if (!imp.pendingCsv) throw new UserFacingError("This import was already applied.");
  const flow = await getFlow(deps.db, ws.orgId, imp.flowId);
  if (!flow) throw new UserFacingError("Flow not found");
  // A flow built in Loupe can take steps straight from the data: "new" adds the label as a step.
  const fresh = Object.entries(settings.labelMap).filter(([, n]) => n === NEW_STEP).map(([l]) => l);
  const created: Record<string, string> = {};
  if (fresh.length) {
    if (!flow.built) throw new UserFacingError("Only flows built in Loupe can take new steps from the data.");
    const { addStep } = await import("./builder.js");
    for (const label of fresh) created[label] = (await addStep(deps.db, ws, userId, flow.id, { name: label })).id;
  }
  const valid = new Set([...flowOrder(flow).map((s) => s.id), ...Object.values(created)]);
  const labelMap = Object.fromEntries(
    Object.entries(settings.labelMap).map(([l, n]) => [l, created[l] ?? (n && valid.has(n) ? n : null)]),
  );
  if (!Object.values(labelMap).some(Boolean)) throw new UserFacingError("Match at least one step in the data to a screen.");
  const clean = { ...settings, labelMap };
  const summary = await writePoints(deps, ws, userId, imp.pendingCsv, clean, { importId: imp.id, flowId: imp.flowId });
  await deps.db
    .update(schema.metricImports)
    .set({ status: "done", settings: clean, summary, pendingCsv: null, appliedAt: new Date(), autoSync: imp.source === "sheets" && opts.autoSync !== false })
    .where(eq(schema.metricImports.id, imp.id));
  if (imp.source === "sheets") {
    // One live sheet per flow: older ones stop syncing.
    await deps.db
      .update(schema.metricImports)
      .set({ autoSync: false })
      .where(and(eq(schema.metricImports.flowId, imp.flowId), eq(schema.metricImports.source, "sheets"), ne(schema.metricImports.id, imp.id)));
  }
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
  const summary = await writePoints(deps, ws, userId, csv, last.settings as ImportSettings, { importId: last.id, flowId });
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
      autoSync: schema.metricImports.autoSync,
      lastSyncError: schema.metricImports.lastSyncError,
      sourceRef: schema.metricImports.sourceRef,
    })
    .from(schema.metricImports)
    .leftJoin(schema.users, eq(schema.users.id, schema.metricImports.createdBy))
    .where(and(eq(schema.metricImports.orgId, orgId), eq(schema.metricImports.flowId, flowId), eq(schema.metricImports.status, "done")))
    .orderBy(desc(schema.metricImports.appliedAt))
    .limit(20) as Promise<
    {
      id: string;
      source: "csv" | "tableau" | "sheets";
      sourceName: string | null;
      status: string;
      summary: ImportSummary | null;
      appliedAt: Date | null;
      createdAt: Date;
      by: string | null;
      autoSync: boolean;
      lastSyncError: string | null;
      sourceRef: string | null;
    }[]
  >;
}

export interface SheetLink {
  id: string;
  flowId: string;
  flowName: string;
  flowArchived: boolean;
  sourceName: string | null;
  sourceRef: string | null;
  autoSync: boolean;
  lastSyncError: string | null;
  appliedAt: Date | null;
  tabs: number | null;
  by: string | null;
}

/** Every Google Sheet feeding a flow: the latest import per flow and sheet. */
export async function listSheets(db: Db, orgId: string): Promise<SheetLink[]> {
  const rows = await db
    .select({
      id: schema.metricImports.id,
      flowId: schema.flows.id,
      flowName: schema.flows.name,
      archivedAt: schema.flows.archivedAt,
      sourceName: schema.metricImports.sourceName,
      sourceRef: schema.metricImports.sourceRef,
      autoSync: schema.metricImports.autoSync,
      lastSyncError: schema.metricImports.lastSyncError,
      appliedAt: schema.metricImports.appliedAt,
      summary: schema.metricImports.summary,
      by: schema.users.name,
    })
    .from(schema.metricImports)
    .innerJoin(schema.flows, eq(schema.flows.id, schema.metricImports.flowId))
    .leftJoin(schema.users, eq(schema.users.id, schema.metricImports.createdBy))
    .where(
      and(eq(schema.metricImports.orgId, orgId), eq(schema.metricImports.source, "sheets"), eq(schema.metricImports.status, "done"), isNull(schema.flows.deletedAt)),
    )
    .orderBy(desc(schema.metricImports.appliedAt));
  const seen = new Set<string>();
  const out: SheetLink[] = [];
  for (const r of rows) {
    const key = `${r.flowId}|${r.sourceRef}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const tabs = (r.summary as ImportSummary | null)?.tabs;
    out.push({
      id: r.id,
      flowId: r.flowId,
      flowName: r.flowName,
      flowArchived: !!r.archivedAt,
      sourceName: r.sourceName,
      sourceRef: r.sourceRef,
      autoSync: r.autoSync,
      lastSyncError: r.lastSyncError,
      appliedAt: r.appliedAt,
      tabs: tabs ? tabs.length : null,
      by: r.by,
    });
  }
  return out.sort((a, b) => a.flowName.localeCompare(b.flowName));
}

/** Stop a sheet feeding a flow: its import records go; numbers already brought in stay. */
export async function removeSheet(db: Db, orgId: string, importId: string) {
  const [imp] = await db
    .select({ flowId: schema.metricImports.flowId, sourceRef: schema.metricImports.sourceRef, sourceName: schema.metricImports.sourceName })
    .from(schema.metricImports)
    .where(and(eq(schema.metricImports.id, importId), eq(schema.metricImports.orgId, orgId), eq(schema.metricImports.source, "sheets")));
  if (!imp) return undefined;
  await db
    .delete(schema.metricImports)
    .where(
      and(
        eq(schema.metricImports.orgId, orgId),
        eq(schema.metricImports.flowId, imp.flowId),
        eq(schema.metricImports.source, "sheets"),
        imp.sourceRef ? eq(schema.metricImports.sourceRef, imp.sourceRef) : eq(schema.metricImports.id, importId),
      ),
    );
  return imp;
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
    const linked = alias(schema.designNodes, "linked");
    const rows = await db
      .select({
        mappingId: schema.mappings.id,
        nodeId: schema.designNodes.id,
        name: schema.designNodes.name,
        thumbnailUrl: sql<string | null>`coalesce(${linked.thumbnailUrl}, ${schema.designNodes.thumbnailUrl})`,
        platform: schema.mappings.platform,
        label: schema.mappings.label,
      })
      .from(schema.mappings)
      .innerJoin(schema.designNodes, eq(schema.designNodes.id, schema.mappings.designNodeId))
      .leftJoin(linked, eq(linked.id, schema.designNodes.linkedNodeId))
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

  // Any imported Figma frame can be a state or platform version of this step.
  const otherFrames = await db
    .select({ id: schema.designNodes.id, name: schema.designNodes.name, pageName: schema.designNodes.pageName, sourceName: schema.designSources.name })
    .from(schema.designNodes)
    .innerJoin(schema.designSources, eq(schema.designSources.id, schema.designNodes.sourceId))
    .where(and(eq(schema.designNodes.orgId, orgId), ne(schema.designSources.externalKey, BOARD_KEY)))
    .orderBy(asc(schema.designSources.name), asc(schema.designNodes.pageName), asc(schema.designNodes.name));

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
  input: { screenNodeId?: string | null; platform: string; label?: string | null },
) {
  const surfaceId = await ensureSurface(db, ws, nodeId, userId);
  const label = input.label?.trim().slice(0, 120) || null;
  if (!label && input.platform === "all") throw new UserFacingError("Name the state (e.g. “Error”), or pick the platform this screen is for.");
  // No Figma frame yet: the state is still listed (a placeholder you can design later).
  input = { ...input, screenNodeId: input.screenNodeId || (await createBoardNode(db, ws, label ?? input.platform, null, "state")) };
  const [node] = await db
    .select({ id: schema.designNodes.id })
    .from(schema.designNodes)
    .where(and(eq(schema.designNodes.id, input.screenNodeId!), eq(schema.designNodes.orgId, ws.orgId)));
  if (!node) throw new UserFacingError("That screen isn't in this workspace.");
  if (input.screenNodeId === nodeId && !label) throw new UserFacingError("That's already the main screen of this step.");
  await db
    .insert(schema.mappings)
    .values({ orgId: ws.orgId, designNodeId: input.screenNodeId!, surfaceId, confidence: 1, source: "human", confirmedBy: userId, platform: input.platform, label: label ?? input.platform })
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
