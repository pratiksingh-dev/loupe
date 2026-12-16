"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import type { FlowMetricsSummary, FlowSummary } from "@/lib/api";
import { Input } from "@/components/ui";
import { FlowCard } from "@/components/flow-card";

export function FlowGrid({ flows, metrics = {} }: { flows: FlowSummary[]; metrics?: Record<string, FlowMetricsSummary> }) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? flows.filter((f) => `${f.name} ${f.area ?? ""} ${f.source.name} ${f.preview.map((p) => p.name).join(" ")}`.toLowerCase().includes(s)) : flows;
  }, [flows, q]);
  // Grouped by area (named areas A–Z, then flows without one).
  const groups = useMemo(() => {
    const by = new Map<string | null, FlowSummary[]>();
    for (const f of shown) by.set(f.area, [...(by.get(f.area) ?? []), f]);
    return [...by.entries()].sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)));
  }, [shown]);

  return (
    <>
      {flows.length > 3 && (
        <div className="relative mb-5 max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search flows or screens…" className="pl-9" aria-label="Search flows" />
        </div>
      )}
      {groups.map(([area, list]) => (
        <section key={area ?? ""} className="mb-8 last:mb-0">
          {groups.length > 1 && <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">{area ?? "Other flows"}</h2>}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {list.map((flow) => (
              <FlowCard key={flow.id} flow={flow} metrics={metrics[flow.id]} />
            ))}
          </div>
        </section>
      ))}
      {shown.length === 0 && <p className="py-10 text-center text-sm text-muted">No flows match “{q}”.</p>}
    </>
  );
}
