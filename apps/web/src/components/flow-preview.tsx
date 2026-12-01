import { cn } from "@/lib/utils";

/** Illustrative flow-with-numbers, used on the landing and auth pages. */
const STEPS = [
  { name: "Cart", pct: "100%", lines: [70, 50, 60] },
  { name: "Address", pct: "61%", drop: "39% drop", warn: true, lines: [60, 75, 40] },
  { name: "Payment", pct: "54%", lines: [80, 45, 55] },
  { name: "Success", pct: "52%", lines: [50, 65, 35] },
];

export function FlowPreview({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-3", className)} aria-label="Example: a checkout flow with conversion between screens">
      {STEPS.map((s, i) => (
        <div key={s.name} className="flex items-center gap-3">
          <div className="w-28 shrink-0 sm:w-32">
            <div
              className={cn(
                "relative h-44 rounded-2xl border bg-surface p-3 shadow-[var(--shadow-card)] sm:h-52",
                s.warn ? "border-danger/50 ring-4 ring-danger/10" : "border-border",
              )}
            >
              <div className="mb-3 h-2 w-10 rounded-full bg-accent/40" />
              {s.lines.map((w, j) => (
                <div key={j} className="mb-2 h-1.5 rounded-full bg-surface-2" style={{ width: `${w}%` }} />
              ))}
              <div className="absolute inset-x-3 bottom-3 h-6 rounded-lg bg-accent/80" />
              {s.drop && (
                <span className="absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-danger px-2 py-0.5 text-[10px] font-semibold text-white shadow">
                  {s.drop}
                </span>
              )}
            </div>
            <div className="mt-2 flex items-baseline justify-between text-xs">
              <span className="font-medium">{s.name}</span>
              <span className={cn("tabular-nums", s.warn ? "font-semibold text-danger" : "text-muted")}>{s.pct}</span>
            </div>
          </div>
          {i < STEPS.length - 1 && <span className="text-muted">→</span>}
        </div>
      ))}
    </div>
  );
}
