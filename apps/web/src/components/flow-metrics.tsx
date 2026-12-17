import type { FlowMetric } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui";

const whole = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** A metric value as people read it: 20,295 · 5.87% · 122.7K. */
export function fmtMetric(m: Pick<FlowMetric, "unit">, v: number | null | undefined) {
  if (v == null) return "–";
  if (m.unit === "percent") return `${(v * 100).toFixed(v * 100 >= 10 ? 1 : 2)}%`;
  if (m.unit === "number" && Math.abs(v) >= 100_000) return compact.format(v);
  return whole.format(v);
}

/** Change against the period before: points for percents, % for amounts and counts. */
export function MetricChange({ m, label }: { m: FlowMetric; label: string }) {
  if (m.value == null || m.previous == null || (m.unit !== "percent" && !m.previous)) return <span className="text-xs text-muted">no earlier data</span>;
  const diff = m.unit === "percent" ? (m.value - m.previous) * 100 : ((m.value - m.previous) / Math.abs(m.previous)) * 100;
  const text = `${diff >= 0 ? "+" : "−"}${Math.abs(diff).toFixed(m.unit === "percent" ? 2 : 1)}${m.unit === "percent" ? " pts" : "%"}`;
  return (
    <span className="text-xs text-muted">
      <span className={cn("font-medium tabular-nums", diff === 0 ? "" : diff > 0 ? "text-success" : "text-danger")}>{text}</span> {label}
    </span>
  );
}

export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  if (values.length < 2) return null;
  const w = 72;
  const h = 28;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const r = max - min || 1;
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 3 - ((v - min) / r) * (h - 6)).toFixed(1)}`).join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className={cn("shrink-0 text-accent", className)} aria-hidden>
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** The flow's other numbers (ticket sizes, fees, side ratios) as one panel: value, change and a short history. */
export function FlowMetricsRow({ metrics, versus, stepName }: { metrics: FlowMetric[]; versus: string; stepName: (id: string) => string | null }) {
  const shown = metrics.filter((m) => m.value != null);
  if (!shown.length) return null;
  return (
    <Card className="mb-6 overflow-hidden">
      <div className="flex items-baseline justify-between gap-3 border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold">Business metrics</h2>
        <span className="text-xs text-muted">Change {versus}</span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 [&>*]:border-b [&>*]:border-r [&>*]:border-border -mb-px -mr-px">
        {shown.map((m) => {
          const step = m.nodeId ? stepName(m.nodeId) : null;
          return (
            <div key={m.name} className="flex min-w-0 flex-col gap-1 px-5 py-3.5">
              <div className="truncate text-xs text-muted" title={step ? `${m.name} · on ${step}` : m.name}>
                {m.name}
              </div>
              <div className="flex items-end justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-lg font-semibold leading-tight tabular-nums tracking-tight">{fmtMetric(m, m.value)}</div>
                  <MetricChange m={m} label="" />
                </div>
                <Sparkline values={m.series.slice(-6).map((p) => p.value)} className="mb-0.5" />
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
