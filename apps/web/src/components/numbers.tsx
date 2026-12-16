import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

const nf = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

export const fmtNum = (n: number | null | undefined, short = false) => (n == null ? "–" : short && n >= 10_000 ? compact.format(n) : nf.format(n));
export const fmtPct = (n: number | null | undefined) => (n == null ? "–" : `${n.toFixed(n >= 10 || Number.isInteger(n) ? 0 : 1)}%`);

const PLATFORM_NAMES: Record<string, string> = { all: "All platforms", android: "Android", ios: "iOS", web: "Web" };
export const platformName = (p: string) => PLATFORM_NAMES[p] ?? p.charAt(0).toUpperCase() + p.slice(1);

export function fmtDay(d: string | null | undefined, withYear = false) {
  if (!d) return "–";
  return new Date(`${d}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" });
}

const fmtDayOnly = (d: string | null | undefined) => fmtDay(d);

/** "Nov 2026" for monthly numbers (stored on the 1st). */
export function fmtMonth(d: string | null | undefined) {
  if (!d) return "–";
  return new Date(`${d}T00:00:00Z`).toLocaleDateString("en", { month: "short", year: "numeric", timeZone: "UTC" });
}

/** Change in percentage points: green up, red down (or reversed for "lower is better"). */
export function Delta({ value, suffix = " pts", invert, className }: { value: number | null | undefined; suffix?: string; invert?: boolean; className?: string }) {
  if (value == null) return <span className={cn("text-xs text-muted", className)}>no earlier data</span>;
  const good = invert ? value < 0 : value > 0;
  const Icon = value === 0 ? Minus : value > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-xs font-medium tabular-nums", value === 0 ? "text-muted" : good ? "text-success" : "text-danger", className)}>
      <Icon className="size-3.5" />
      {value > 0 ? "+" : ""}
      {value.toFixed(1)}
      {suffix}
    </span>
  );
}

/** Daily conversion line with markers on the days ideas shipped. Pure SVG, server-rendered. */
export function TrendChart({
  points,
  markers = [],
  height = 160,
  monthly = false,
}: {
  points: { day: string; conversion: number; first: number }[];
  markers?: { day: string; statement: string }[];
  height?: number;
  monthly?: boolean;
}) {
  const fmtDay = monthly ? fmtMonth : fmtDayOnly;
  if (points.length < 2) return <p className="py-8 text-center text-sm text-muted">Not enough {monthly ? "months" : "days"} of data for a trend yet.</p>;
  const W = 640;
  const H = height;
  const pad = { l: 34, r: 10, t: 12, b: 22 };
  const vals = points.map((p) => p.conversion);
  const lo = Math.max(0, Math.floor((Math.min(...vals) - 2) / 5) * 5);
  const hi = Math.min(100, Math.ceil((Math.max(...vals) + 2) / 5) * 5);
  const x = (i: number) => pad.l + (i * (W - pad.l - pad.r)) / (points.length - 1);
  const y = (v: number) => pad.t + ((hi - v) * (H - pad.t - pad.b)) / Math.max(hi - lo, 1);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.conversion).toFixed(1)}`).join(" ");
  const area = `${line} L${x(points.length - 1).toFixed(1)},${H - pad.b} L${x(0).toFixed(1)},${H - pad.b} Z`;
  const ticks = [lo, (lo + hi) / 2, hi];
  const idx = new Map(points.map((p, i) => [p.day, i]));
  const labels = [0, Math.floor((points.length - 1) / 2), points.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${monthly ? "Monthly" : "Daily"} conversion from ${fmtDay(points[0]!.day)} to ${fmtDay(points.at(-1)!.day)}`}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="stroke-border" strokeDasharray="3 4" />
          <text x={pad.l - 6} y={y(t) + 3.5} textAnchor="end" className="fill-muted text-[10px]">
            {Math.round(t)}%
          </text>
        </g>
      ))}
      <path d={area} className="fill-accent/10" />
      <path d={line} fill="none" className="stroke-accent" strokeWidth={2} strokeLinejoin="round" />
      {markers.map((m) => {
        const i = idx.get(m.day);
        if (i === undefined) return null;
        return (
          <g key={m.day + m.statement}>
            <line x1={x(i)} x2={x(i)} y1={pad.t} y2={H - pad.b} className="stroke-success" strokeWidth={1.5} strokeDasharray="4 3" />
            <circle cx={x(i)} cy={pad.t + 2} r={4} className="fill-success">
              <title>{`Shipped ${fmtDay(m.day)}: ${m.statement}`}</title>
            </circle>
          </g>
        );
      })}
      {points.map((p, i) => (
        <circle key={p.day} cx={x(i)} cy={y(p.conversion)} r={6} className="fill-transparent">
          <title>{`${fmtDay(p.day)}: ${p.conversion}% (${fmtNum(p.first)} started)`}</title>
        </circle>
      ))}
      {labels.map((i) => (
        <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} className="fill-muted text-[10px]">
          {fmtDay(points[i]!.day)}
        </text>
      ))}
    </svg>
  );
}

/** Horizontal bar showing a share (0–100). */
export function ShareBar({ pct, tone = "accent", className }: { pct: number | null; tone?: "accent" | "danger"; className?: string }) {
  return (
    <div className={cn("h-1.5 overflow-hidden rounded-full bg-surface-2", className)} aria-hidden>
      <div className={cn("h-full rounded-full", tone === "danger" ? "bg-danger" : "bg-accent")} style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%` }} />
    </div>
  );
}
