/**
 * Adapter contracts. Every external tool (design, analytics, experiments, replay,
 * warehouse) plugs in through one of these. The core never imports a vendor SDK.
 */
import type { Experiment, MetricDefinition, MetricValue, TimeWindow } from "@loupe/core";

export type Capability = "design" | "events" | "funnels" | "experiments" | "replay" | "reports";
export type AdapterKind = "design" | "analytics" | "experiments" | "replay" | "reports";

export type Credentials = Record<string, string>;

/**
 * Errors from an external tool. `userMessage` is safe and helpful to show in the UI;
 * `kind` lets the core react (e.g. prompt a reconnect) without knowing the vendor.
 */
export class IntegrationError extends Error {
  constructor(
    public adapterId: string,
    public kind: "auth" | "access" | "rate_limit" | "unavailable",
    public userMessage: string,
    detail: string,
  ) {
    super(`${adapterId} ${kind}: ${detail}`);
  }
}

export interface HealthResult {
  ok: boolean;
  message?: string;
}

export interface AdapterMeta {
  id: string; // "figma", "amplitude"
  name: string;
  kind: AdapterKind;
  capabilities: Capability[];
  auth: "oauth" | "apiKey";
  /** Credential fields the UI should ask for (apiKey adapters). */
  credentialFields?: { key: string; label: string; secret: boolean }[];
}

export interface BaseAdapter {
  meta: AdapterMeta;
  testConnection(creds: Credentials): Promise<HealthResult>;
}

/* ---------- Design tools ---------- */
export interface DesignFrameDTO {
  externalId: string;
  name: string;
  pageName: string;
}
export interface DesignFlowDTO {
  name: string;
  startExternalId: string;
  frameExternalIds: string[];
  edges: { from: string; to: string; trigger?: string }[];
}
/** Everything Loupe needs from one design file, fetched in a single call. */
export interface DesignSnapshotDTO {
  name: string;
  version: string; // vendor file version — changes whenever the file is edited
  lastModified?: string;
  frames: DesignFrameDTO[];
  flows: DesignFlowDTO[];
}
export interface DesignAdapter extends BaseAdapter {
  /** Accepts a file URL or a raw key; returns the key, or null if it isn't one. */
  parseFileKey(input: string): string | null;
  getSnapshot(creds: Credentials, fileKey: string): Promise<DesignSnapshotDTO>;
  /** externalId -> image URL (may expire; re-fetch on sync). */
  getThumbnails(creds: Credentials, fileKey: string, externalIds: string[]): Promise<Record<string, string>>;
  oauth?: OAuthProvider;
}

/* ---------- OAuth (any adapter with auth: "oauth") ---------- */
export interface OAuthAppConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  /** Override the adapter's default scopes (must be enabled on the vendor app). */
  scopes?: string[];
}
export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string; // ISO
  accountId?: string;
  accountName?: string;
}
export interface OAuthProvider {
  authorizeUrl(app: OAuthAppConfig, state: string): string;
  exchangeCode(app: OAuthAppConfig, code: string): Promise<OAuthTokens>;
  refresh(app: OAuthAppConfig, refreshToken: string): Promise<OAuthTokens>;
}

/* ---------- Analytics ---------- */
export interface EventSchemaDTO {
  name: string;
  properties?: string[];
}
/** Loupe-native query; each adapter translates it to its own API. */
export interface MetricQuery {
  definition: MetricDefinition;
  window: TimeWindow;
  /** surfaceId -> vendor event name, resolved by the core before calling the adapter */
  eventsBySurface: Record<string, string>;
}
export interface AnalyticsAdapter extends BaseAdapter {
  discoverEvents(creds: Credentials): Promise<EventSchemaDTO[]>;
  queryMetric(creds: Credentials, q: MetricQuery): Promise<MetricValue>;
}

/* ---------- BI reports (Tableau…): tables of numbers we map onto flows ---------- */
export interface ReportViewDTO {
  id: string;
  name: string;
  /** Workbook / folder the view lives in. */
  group: string | null;
}
export interface ReportAdapter extends BaseAdapter {
  listViews(creds: Credentials): Promise<ReportViewDTO[]>;
  /** The view's data as CSV text. */
  viewCsv(creds: Credentials, viewId: string): Promise<string>;
}

/* ---------- Spreadsheets (Google Sheets): one tab per period, read as tables ---------- */
export interface SheetTabDTO {
  title: string;
  rows: string[][];
}

export interface SheetWorkbookDTO {
  id: string;
  title: string | null;
  tabs: SheetTabDTO[];
}

export interface SheetAdapter extends BaseAdapter {
  /** Accepts a sheet link or a raw id; returns the id, or null if it isn't one. */
  parseSpreadsheetId(input: string): string | null;
  /**
   * Every tab with its values. With credentials (a connected account) private sheets work;
   * without, the sheet must be shared as "Anyone with the link can view".
   */
  readWorkbook(creds: Credentials | null, spreadsheetId: string): Promise<SheetWorkbookDTO>;
  oauth?: OAuthProvider;
}

/* ---------- Experiments ---------- */
export interface ExperimentAdapter extends BaseAdapter {
  listExperiments(creds: Credentials, since?: Date): Promise<Omit<Experiment, "id">[]>;
}

export type AnyAdapter = DesignAdapter | AnalyticsAdapter | ExperimentAdapter | ReportAdapter | SheetAdapter;
