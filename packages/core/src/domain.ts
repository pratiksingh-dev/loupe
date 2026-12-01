/**
 * Loupe canonical domain model.
 * Every feature is built on these types — never on vendor-specific shapes.
 * Adapters translate vendor data INTO these types.
 */
import { z } from "zod";

export const Id = z.string().min(1);
export type Id = z.infer<typeof Id>;

/** A frame/screen in a design tool (Figma today, others later). Versioned. */
export const DesignNode = z.object({
  id: Id,
  sourceId: Id, // DesignSource (e.g. a Figma file)
  externalId: z.string(), // vendor node id
  name: z.string(),
  version: z.string(),
  thumbnailUrl: z.string().url().optional(),
});
export type DesignNode = z.infer<typeof DesignNode>;

/** A user journey: ordered graph of design nodes (from prototype links). */
export const FlowEdge = z.object({ from: Id, to: Id, trigger: z.string().optional() });
export const Flow = z.object({
  id: Id,
  sourceId: Id,
  name: z.string(),
  startNodeId: Id,
  nodeIds: z.array(Id),
  edges: z.array(FlowEdge),
});
export type Flow = z.infer<typeof Flow>;
export type FlowEdge = z.infer<typeof FlowEdge>;

/**
 * The pivot between design and production. Stable identity for a live screen.
 * DesignNodes map many-to-one onto a Surface; a Surface has many EventSignatures.
 */
export const ProductSurface = z.object({
  id: Id,
  projectId: Id,
  name: z.string(), // "Checkout / Address"
  route: z.string().optional(), // "/checkout/address"
});
export type ProductSurface = z.infer<typeof ProductSurface>;

/** How a surface shows up in an analytics tool. */
export const EventSignature = z.object({
  id: Id,
  surfaceId: Id,
  provider: z.string(), // adapter id, e.g. "amplitude"
  eventName: z.string(),
  properties: z.record(z.string(), z.string()).default({}),
});
export type EventSignature = z.infer<typeof EventSignature>;

export const MappingSource = z.enum(["auto", "human"]);
export const Mapping = z.object({
  id: Id,
  designNodeId: Id,
  surfaceId: Id,
  confidence: z.number().min(0).max(1),
  source: MappingSource,
  confirmedBy: Id.optional(),
});
export type Mapping = z.infer<typeof Mapping>;

/** Provider-agnostic metric definitions. Adapters translate these into queries. */
export const MetricDefinition = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("views"), surfaceId: Id }),
  z.object({ kind: z.literal("conversion"), fromSurfaceId: Id, toSurfaceId: Id, windowHours: z.number().default(24) }),
  z.object({ kind: z.literal("dwell_time"), surfaceId: Id }),
  z.object({ kind: z.literal("rage_rate"), surfaceId: Id }),
]);
export type MetricDefinition = z.infer<typeof MetricDefinition>;

export const TimeWindow = z.object({ from: z.coerce.date(), to: z.coerce.date() });
export type TimeWindow = z.infer<typeof TimeWindow>;

export const MetricValue = z.object({
  value: z.number(),
  sampleSize: z.number().int().nonnegative().optional(),
  unit: z.enum(["count", "ratio", "seconds"]),
});
export type MetricValue = z.infer<typeof MetricValue>;

/** Normalized A/B experiment result. */
export const VariantResult = z.object({
  variantKey: z.string(),
  designNodeId: Id.optional(),
  isControl: z.boolean(),
  lift: z.number().optional(), // relative, e.g. 0.042 = +4.2%
  ciLow: z.number().optional(),
  ciHigh: z.number().optional(),
  pValue: z.number().optional(),
});
export const Experiment = z.object({
  id: Id,
  provider: z.string(),
  externalId: z.string(),
  name: z.string(),
  status: z.enum(["draft", "running", "concluded"]),
  primaryMetric: z.string(),
  variants: z.array(VariantResult),
  guardrails: z.array(z.object({ metric: z.string(), passed: z.boolean() })).default([]),
});
export type Experiment = z.infer<typeof Experiment>;

/** A design shipped to production, with the hypothesis the designer committed to. */
export const Release = z.object({
  id: Id,
  surfaceId: Id,
  designNodeId: Id,
  shippedAt: z.coerce.date(),
  hypothesis: z.string(),
  successMetric: MetricDefinition,
  guardrails: z.array(MetricDefinition).default([]),
});
export type Release = z.infer<typeof Release>;

export const Insight = z.object({
  id: Id,
  projectId: Id,
  generatorId: z.string(),
  severity: z.enum(["info", "warning", "critical"]),
  title: z.string(),
  body: z.string(),
  evidence: z.array(z.object({ type: z.string(), id: Id })).default([]),
  createdAt: z.coerce.date(),
});
export type Insight = z.infer<typeof Insight>;
