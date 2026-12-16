import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { FlowMetricsSummary, FlowSummary } from "@/lib/api";
import { Badge, ScreenThumb } from "@/components/ui";
import { Delta, fmtPct } from "@/components/numbers";

export function FlowCard({ flow, metrics }: { flow: FlowSummary; metrics?: FlowMetricsSummary }) {
  const shown = flow.preview.slice(0, 3);
  const extra = flow.screens - shown.length;
  return (
    <Link
      href={`/flows/${flow.id}`}
      className="group block rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-[var(--shadow-card)] transition hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-[var(--shadow-pop)]"
    >
      <div className="flex h-36 items-center gap-1.5 overflow-hidden rounded-xl bg-surface-2 p-2.5">
        {shown.map((s, i) => (
          <div key={s.id} className="flex h-full items-center gap-1.5">
            <ScreenThumb name={s.name} src={s.thumbnailUrl} className="h-full w-[68px] bg-surface" />
            {i < shown.length - 1 && <ArrowRight className="size-3 shrink-0 text-muted" />}
          </div>
        ))}
        {extra > 0 && <span className="ml-1 shrink-0 text-xs font-medium text-muted">+{extra}</span>}
      </div>
      <div className="mt-3.5 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate font-medium group-hover:text-accent">{flow.name}</h3>
          <p className="mt-0.5 truncate text-xs text-muted">{flow.built ? `${flow.screens} steps · built in Loupe` : flow.source.name}</p>
        </div>
        <div className="flex shrink-0 gap-1">
          <Badge>{flow.screens} {flow.built ? "steps" : "screens"}</Badge>
          {flow.branches > 0 && <Badge tone="accent">+{flow.branches} paths</Badge>}
        </div>
      </div>
      {metrics?.conversion != null && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-3 text-xs">
          <span>
            <b className="text-sm font-semibold tabular-nums">{fmtPct(metrics.conversion)}</b> <span className="text-muted">convert</span>
          </span>
          <Delta value={metrics.change} />
          {metrics.biggestDrop && (
            <span className="min-w-0 truncate text-muted">
              most leave at <span className="text-danger">{metrics.biggestDrop.name}</span>
            </span>
          )}
        </div>
      )}
    </Link>
  );
}
