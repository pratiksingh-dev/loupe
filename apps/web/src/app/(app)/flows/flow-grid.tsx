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
    return s ? flows.filter((f) => `${f.name} ${f.source.name} ${f.preview.map((p) => p.name).join(" ")}`.toLowerCase().includes(s)) : flows;
  }, [flows, q]);

  return (
    <>
      {flows.length > 3 && (
        <div className="relative mb-5 max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search flows or screens…" className="pl-9" aria-label="Search flows" />
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((flow) => (
          <FlowCard key={flow.id} flow={flow} metrics={metrics[flow.id]} />
        ))}
      </div>
      {shown.length === 0 && <p className="py-10 text-center text-sm text-muted">No flows match “{q}”.</p>}
    </>
  );
}
