/**
 * Adapter contracts. Every external tool (design, analytics, experiments, replay,
 * warehouse) plugs in through one of these. The core never imports a vendor SDK.
 */
import type { Experiment, MetricDefinition, MetricValue, TimeWindow } from "@loupe/core";

export type Capability = "design" | "events" | "funnels" | "experiments" | "replay";
export type AdapterKind = "design" | "analytics" | "experiments" | "replay";

export type Credentials = Record<string, string>;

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
export interface DesignAdapter extends BaseAdapter {
  getFrames(creds: Credentials, fileKey: string): Promise<DesignFrameDTO[]>;
  getFlows(creds: Credentials, fileKey: string): Promise<DesignFlowDTO[]>;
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

/* ---------- Experiments ---------- */
export interface ExperimentAdapter extends BaseAdapter {
  listExperiments(creds: Credentials, since?: Date): Promise<Omit<Experiment, "id">[]>;
}

export type AnyAdapter = DesignAdapter | AnalyticsAdapter | ExperimentAdapter;
