import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

/** Server-side API client: forwards the user's session cookie to the Loupe API. */
export const API_URL = (process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit & { allowAnonymous?: boolean } = {}): Promise<T> {
  const { allowAnonymous, ...rest } = init;
  const headers = new Headers(rest.headers);
  const jar = await cookies();
  const cookieHeader = jar
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
  if (cookieHeader) headers.set("cookie", cookieHeader);
  if (rest.body) headers.set("content-type", "application/json");

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...rest, headers, cache: "no-store" });
  } catch {
    throw new ApiError(0, "Can't reach Loupe right now. Please try again in a few seconds.");
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (res.status === 401 && !allowAnonymous) redirect("/login");
  if (res.status === 403 && body.error === "EMAIL_NOT_VERIFIED") redirect("/verify-email");
  if (!res.ok) throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`);
  return body as T;
}

/* ---------- response types ---------- */

export interface ServerConfig {
  auth: { enabled: boolean; email: boolean; emailVerification: boolean; google: boolean; figma: boolean };
  adapters: AdapterMeta[];
}
export interface AdapterMeta {
  id: string;
  name: string;
  kind: string;
  capabilities: string[];
  configured: boolean;
}
export type Role = "owner" | "admin" | "editor" | "viewer";
const RANK: Record<Role, number> = { viewer: 0, editor: 1, admin: 2, owner: 3 };
export const can = (role: Role, needed: Role) => RANK[role] >= RANK[needed];

export interface WorkspaceRef {
  id: string;
  name: string;
  role: Role;
}
export interface Me {
  user: { id: string; name: string; email: string; image?: string | null };
  workspace: WorkspaceRef;
  workspaces: WorkspaceRef[];
  unread: number;
  overview: { figmaConnected: boolean; integrations: number; files: number; flows: number };
}
export interface McpConnections {
  /** The connector URL to paste into Claude. */
  url: string;
  connections: { id: string; app: string; workspace: string; orgId: string; createdAt: string; lastUsedAt: string | null }[];
}
export interface Integration {
  id: string;
  adapterId: string;
  displayName: string | null;
  createdAt: string;
}
export interface DesignSource {
  id: string;
  name: string;
  externalKey: string;
  version: string | null;
  syncStatus: "pending" | "syncing" | "ok" | "error";
  syncError: string | null;
  lastSyncedAt: string | null;
  createdAt: string;
}
export interface FlowStep {
  id: string;
  name: string;
  thumbnailUrl: string | null;
  /** Steps built in Loupe: the Figma frame shown for the step. */
  linkedNodeId?: string | null;
}
export interface FlowSummary {
  id: string;
  name: string;
  area: string | null;
  /** Built in Loupe (editable), not read from a Figma file. */
  built: boolean;
  source: { id: string; name: string; externalKey: string; lastSyncedAt: string | null };
  screens: number;
  branches: number;
  preview: FlowStep[];
  archivedAt: string | null;
}
export interface FlowDetail extends Omit<FlowSummary, "preview"> {
  steps: FlowStep[];
  edges: { from: string; to: string; trigger?: string }[];
  mainPath: FlowStep[];
  sideScreens: FlowStep[];
}

/* ---------- numbers on flows ---------- */

export interface FunnelStep {
  key: string;
  surfaceId: string | null;
  users: number | null;
  pct: number | null;
  dropFromPrev: number | null;
  /** % of people on this step who don't reach the next measured step. */
  leave: number | null;
  /** More people than the previous measured step, by this %: the order or the mapping is off. */
  rise?: number | null;
}
export interface Funnel {
  platform: string;
  steps: FunnelStep[];
  conversion: number | null;
}
export interface PathInfo {
  id: string;
  name: string;
  description: string | null;
  segment: string | null;
  nodeIds: string[];
}
export interface FlowAnalytics {
  hasData: boolean;
  anchor: string | null;
  from: string | null;
  to: string | null;
  days: number;
  granularity: "day" | "month";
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
  /** Monthly data: months with numbers, newest first ("YYYY-MM-01"). */
  monthsAvailable: string[];
  /** Monthly data: the current calendar month, still filling up. */
  partialMonth: string | null;
  /** Monthly data: the single month shown ("YYYY-MM"). */
  month: string | null;
  metrics: FlowMetric[];
}
export interface FlowMetric {
  name: string;
  /** "percent" values are fractions (0.0587 = 5.87%). */
  unit: "money" | "percent" | "number";
  nodeId: string | null;
  value: number | null;
  previous: number | null;
  series: { day: string; value: number }[];
}
export interface ImportSummary {
  rows: number;
  saved: number;
  days: number;
  from: string | null;
  to: string | null;
  platforms: string[];
  segments: string[];
  variants?: string[];
  unmatched: string[];
  skippedDates: number;
  tabs?: string[];
}
export interface ImportRecord {
  id: string;
  source: "csv" | "tableau" | "sheets";
  sourceName: string | null;
  sourceRef: string | null;
  summary: ImportSummary | null;
  appliedAt: string | null;
  by: string | null;
  autoSync: boolean;
  lastSyncError: string | null;
}
export type ColumnMapping =
  | {
      format: "long";
      step: string;
      value: string;
      platformColumns?: string[] | null;
      date?: string | null;
      platform?: string | null;
      segment?: string | null;
      variant?: string | null;
    }
  | { format: "wide"; steps: string[]; date?: string | null; platform?: string | null; segment?: string | null; variant?: string | null };
/** labelMap value that makes a step label in the data a new step (built flows). */
export const NEW_STEP = "new";
/** Column holding the Google Sheets tab each row came from. */
export const TAB_COLUMN = "Sheet tab";
export type DateFormat = "auto" | "dmy" | "mdy";
export interface ImportPreview {
  id: string;
  flowId: string;
  source: "csv" | "tableau" | "sheets";
  sourceName: string | null;
  headers: string[];
  sample: Record<string, string>[];
  total: number;
  settings: { mapping: ColumnMapping; dateFormat: DateFormat; labelMap: Record<string, string | null>; skipTabs?: string[] };
  labels: { label: string; users: number; nodeId: string | null }[];
  screens: { id: string; name: string }[];
  platforms: string[];
  segments: string[];
  variants: string[];
  from: string | null;
  to: string | null;
  badDates: string[];
  tabs: { title: string; rows: number; skipped: boolean }[];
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
  appliedAt: string | null;
  tabs: number | null;
  by: string | null;
}
export interface FigmaScreen {
  id: string;
  name: string;
  pageName: string | null;
  thumbnailUrl: string | null;
  sourceId: string;
  sourceName: string;
  /** Place on the canvas; null until the file is synced again. */
  position?: number | null;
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
  lift: number | null;
  p: number | null;
}
export interface Experiment {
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
  leader: string | null;
  hasData: boolean;
}
export interface FlowMetricsSummary {
  conversion: number | null;
  change: number | null;
  biggestDrop: { name: string; drop: number } | null;
  anchor: string | null;
}
export interface IdeaResult {
  before: { rate: number; users: number; from: string; to: string } | null;
  after: { rate: number; users: number; from: string; to: string } | null;
  change: number | null;
  nextName: string | null;
  note: string | null;
}
export type IdeaStatus = "idea" | "designing" | "shipped";
export interface Idea {
  id: string;
  statement: string;
  expected: string | null;
  figmaUrl: string | null;
  status: IdeaStatus;
  shippedAt: string | null;
  by: string | null;
  createdAt: string;
  flowId: string | null;
  result: IdeaResult | null;
}
export interface Note {
  id: string;
  text: string;
  sourceLabel: string | null;
  status: "unlinked" | "suggested" | "confirmed";
  matched: string[] | null;
  surfaceId: string | null;
  step: { nodeId: string; name: string; flowId: string; flowName: string } | null;
  by: string | null;
  createdAt: string;
}
export interface StepChoice {
  nodeId: string;
  name: string;
  flowId: string;
  flowName: string;
  surfaceId: string | null;
}
export interface Comment {
  id: string;
  parentId: string | null;
  body: string;
  author: { id: string | null; name: string | null; image: string | null };
  resolvedAt: string | null;
  createdAt: string;
  replies: Comment[];
}
export interface StepScreen {
  mappingId: string | null;
  nodeId: string;
  name: string;
  thumbnailUrl: string | null;
  platform: string;
  label: string | null;
}
export interface StepDetail {
  step: FlowStep;
  onMainPath: boolean;
  position: number | null;
  prev: FlowStep | null;
  next: FlowStep | null;
  surface: { id: string; name: string } | null;
  screens: StepScreen[];
  numbers: {
    anchor: string | null;
    from: string | null;
    days: number;
    rows: { platform: string; users: number; next: number | null; rate: number | null }[];
    nextName: string | null;
  };
  frames: { id: string; name: string; pageName: string | null; sourceName?: string }[];
}
export interface Member {
  userId: string;
  name: string;
  email: string;
  image: string | null;
  role: Role;
  joinedAt: string;
}
export interface Invite {
  id: string;
  token: string;
  role: Role;
  expiresAt: string;
}
export interface ActivityItem {
  id: string;
  summary: string;
  link: string | null;
  createdAt: string;
  actor: { id: string | null; name: string | null; image: string | null } | null;
}
export interface Notification {
  id: string;
  text: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export const getMe = () => api<Me>("/v1/me");
export const getServerConfig = () => api<ServerConfig>("/v1/config", { allowAnonymous: true });

/* ---------- research studies and requests ---------- */

export type StudyType = "interviews" | "usability" | "benchmarking" | "survey" | "field_visit" | "analytics" | "other";
export type StudyStatus = "planned" | "in_progress" | "published";
export type SourceKind = "video" | "audio" | "figjam" | "sheet" | "doc" | "slides" | "link" | "other";
export interface StudySource {
  id: string;
  kind: SourceKind;
  title: string;
  url: string | null;
  note: string | null;
}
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
export interface StudyLinkView {
  flowId: string;
  flowName: string;
  nodeId: string | null;
  nodeName: string | null;
}
export interface StudySummary {
  id: string;
  title: string;
  type: StudyType;
  status: StudyStatus;
  startDate: string | null;
  endDate: string | null;
  featureName: string | null;
  researcher: { id: string; name: string } | null;
  flows: { id: string; name: string }[];
  counts: { sources: number; findings: number; suggestions: number };
  topFindings: string[];
  isSample: boolean;
  updatedAt: string;
}
export interface Study {
  id: string;
  title: string;
  type: StudyType;
  status: StudyStatus;
  objective: string | null;
  process: string | null;
  researcherId: string | null;
  startDate: string | null;
  endDate: string | null;
  featureName: string | null;
  links: { flowId: string; nodeId: string | null }[];
  sources: StudySource[];
  findings: StudyFinding[];
  suggestions: StudySuggestion[];
  metrics: StudyMetric[];
  isSample: boolean;
  updatedAt: string;
  researcher: { id: string; name: string } | null;
  request: { id: string; question: string; requestedBy: string | null } | null;
  linkViews: StudyLinkView[];
  findingSteps: Record<string, StudyLinkView | null>;
}
export interface ResearchOptions {
  steps: StepChoice[];
  members: { id: string; name: string }[];
  ai: boolean;
}
export type RequestType = "usability" | "interviews" | "benchmarking" | "survey" | "field_visit" | "not_sure";
export type RequestStatus = "new" | "planned" | "in_progress" | "done" | "declined";
export interface ResearchRequest {
  id: string;
  type: RequestType;
  question: string;
  decision: string | null;
  context: string | null;
  flowId: string | null;
  flowName: string | null;
  stepNames: string[];
  featureName: string | null;
  neededBy: string | null;
  priority: "low" | "normal" | "high";
  status: RequestStatus;
  requester: string | null;
  assignee: string | null;
  assigneeId: string | null;
  studyId: string | null;
  studyTitle: string | null;
  createdAt: string;
}
export interface StepResearch {
  studyId: string;
  title: string;
  type: StudyType;
  status: StudyStatus;
  endDate: string | null;
  findings: { id: string; statement: string; quote: string | null }[];
}

/* ---------- Ask Loupe ---------- */

export type AskSourceKind = "finding" | "study" | "suggestion" | "note" | "idea" | "test" | "funnel";
export interface AskSource {
  kind: AskSourceKind;
  title: string;
  text: string;
  excerpt: string;
  href: string;
  flowId: string | null;
  flowName: string | null;
  stepName: string | null;
  date: string | null;
}
export interface AskAnswer {
  question: string;
  answer: string | null;
  sources: AskSource[];
  followUps: string[];
  ai: boolean;
}
