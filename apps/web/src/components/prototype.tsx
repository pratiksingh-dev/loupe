"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, ArrowRight, CornerDownRight, ExternalLink, MessageSquare, RotateCcw } from "lucide-react";
import type { FlowMetric, FunnelStep } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui";
import { fmtMetric } from "@/components/flow-metrics";

export interface ProtoStep {
  id: string;
  name: string;
  thumbnailUrl: string | null;
  surfaceId: string | null;
}
export interface ProtoTest {
  id: string;
  name: string;
  nodeId: string;
  nextName: string | null;
  variants: { key: string; name: string; thumbnailUrl: string | null; rate: number | null; lift: number | null; p: number | null; users: number }[];
}
export interface ProtoPath {
  id: string | null;
  name: string;
  description: string | null;
  href: string;
  active: boolean;
}

interface Props {
  flowId: string;
  editor: boolean;
  steps: ProtoStep[];
  funnel: FunnelStep[] | null;
  sideScreens: { id: string; name: string; thumbnailUrl: string | null }[];
  edges: { from: string; to: string }[];
  paths: ProtoPath[];
  editPathsHref: string | null;
  tests: ProtoTest[];
  metrics: FlowMetric[];
  threads: Record<string, number>;
  /** "November 2026", "the last 30 days". */
  periodLabel: string;
}

/** Screens only some people see because something went wrong. */
const ERROR = /error|fail|invalid|wrong|retry|declin|reject|mismatch|expired|not found|timeout|denied/i;

interface Row {
  id: string;
  name: string;
  thumbnailUrl: string | null;
  /** Index into the path's steps (numbers), or null for an inserted side screen. */
  at: number | null;
  side: "route" | "error" | null;
  /** The main step a side screen branches from. */
  from?: string;
}

const pct1 = (n: number) => `${n.toFixed(1)}%`;
const num = new Intl.NumberFormat("en");
const short = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/**
 * Click through a flow like a prototype, with its numbers beside each screen. Viewers can walk
 * another path, a side route, the error states or an A/B variant; nothing here changes the flow.
 */
export function Prototype(p: Props) {
  const { steps, funnel } = p;
  const inPath = useMemo(() => new Set(steps.map((s) => s.id)), [steps]);
  const sideById = useMemo(() => new Map(p.sideScreens.map((s) => [s.id, s])), [p.sideScreens]);

  // Side chains branching from each step on the path: a run of side screens until it rejoins.
  const branches = useMemo(() => {
    const out = new Map<string, { chain: string[]; error: boolean }[]>();
    for (const s of steps) {
      const starts = p.edges.filter((e) => e.from === s.id && sideById.has(e.to) && !inPath.has(e.to)).map((e) => e.to);
      const chains = [...new Set(starts)].map((start) => {
        const chain = [start];
        for (;;) {
          const last = chain.at(-1)!;
          const next = p.edges.find((e) => e.from === last && sideById.has(e.to) && !inPath.has(e.to) && !chain.includes(e.to));
          if (!next || chain.length >= 8) break;
          chain.push(next.to);
        }
        return { chain, error: ERROR.test(sideById.get(start)!.name) };
      });
      if (chains.length) out.set(s.id, chains);
    }
    return out;
  }, [steps, p.edges, sideById, inPath]);
  const routeGroups = [...branches.entries()]
    .map(([from, chains]) => ({ from, name: steps.find((s) => s.id === from)!.name, chains: chains.filter((c) => !c.error) }))
    .filter((g) => g.chains.length);
  const errorCount = [...branches.values()].flat().filter((c) => c.error).length;

  const [routes, setRoutes] = useState<Record<string, number>>({}); // step id → chosen chain (index), none = main
  const [showErrors, setShowErrors] = useState(false);
  const [variant, setVariant] = useState<Record<string, string>>({}); // test id → variant key
  const [i, setI] = useState(0);

  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    steps.forEach((s, at) => {
      out.push({ id: s.id, name: s.name, thumbnailUrl: s.thumbnailUrl, at, side: null });
      const chains = branches.get(s.id) ?? [];
      const routeChains = chains.filter((c) => !c.error);
      const picked = routes[s.id];
      const insert = [
        ...(showErrors ? chains.filter((c) => c.error) : []),
        ...(picked != null && routeChains[picked] ? [routeChains[picked]!] : []),
      ];
      for (const c of insert)
        for (const id of c.chain) {
          const sc = sideById.get(id)!;
          out.push({ id: `${s.id}>${id}`, name: sc.name, thumbnailUrl: sc.thumbnailUrl, at: null, side: c.error ? "error" : "route", from: s.name });
        }
    });
    return out;
  }, [steps, branches, routes, showErrors, sideById]);

  const cur = Math.min(i, rows.length - 1);
  const row = rows[cur];
  const go = useCallback((n: number) => setI(Math.max(0, Math.min(rows.length - 1, n))), [rows.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || (t && /INPUT|TEXTAREA|SELECT/.test(t.tagName)) || t?.isContentEditable) return;
      if (e.key === "ArrowRight") go(cur + 1);
      if (e.key === "ArrowLeft") go(cur - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cur, go]);

  // Keep the current step in view inside the list, without moving the page.
  useEffect(() => {
    const box = document.getElementById("proto-steps");
    const el = box?.querySelector<HTMLElement>("[data-current]");
    if (!box || !el) return;
    if (el.offsetTop < box.scrollTop || el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = el.offsetTop - box.clientHeight / 2;
  }, [cur, rows]);

  if (!row) return null;
  const f = (at: number | null) => (at == null || !funnel ? null : funnel[at]!);
  const fs = f(row.at);
  const prevMeasured = (at: number) => {
    for (let j = at - 1; j >= 0; j--) if (funnel?.[j]?.users != null) return j;
    return null;
  };
  const nextMeasured = (at: number) => {
    for (let j = at + 1; j < steps.length; j++) if (funnel?.[j]?.users != null) return j;
    return null;
  };
  const sharers = (at: number) => {
    const sid = steps[at]!.surfaceId;
    return sid && fs?.users != null ? steps.filter((s, j) => j !== at && s.surfaceId === sid).map((s) => s.name) : [];
  };
  const firstUsers = funnel?.find((s) => s.users != null)?.users ?? null;
  const test = row.at != null ? p.tests.find((t) => t.nodeId === steps[row.at!]!.id) : undefined;
  const chosen = test ? (test.variants.find((v) => v.key === variant[test.id]) ?? test.variants[0]) : undefined;
  const shownImage = chosen && chosen !== test?.variants[0] && chosen.thumbnailUrl ? chosen.thumbnailUrl : row.thumbnailUrl;
  const stepMetrics = row.at != null ? p.metrics.filter((m) => m.nodeId === steps[row.at!]!.id && m.value != null) : [];

  let summary: React.ReactNode;
  if (row.side) summary = <>{row.side === "error" ? "Error state" : "Side route"} after <b>{row.from}</b>. No numbers for side screens yet.</>;
  else if (fs?.users == null) summary = <>No numbers for this screen.</>;
  else if (fs.rise != null) {
    const pm = prevMeasured(row.at!);
    summary = (
      <span className="text-warning">
        {pct1(fs.rise)} more people than {pm != null ? steps[pm]!.name : "the step before"}. Check the order of the steps or the data mapped here.
      </span>
    );
  } else if (fs.dropFromPrev != null) {
    const pm = prevMeasured(row.at!);
    summary = (
      <>
        <b className="tabular-nums">{pct1(100 - fs.dropFromPrev)}</b> of {pm != null ? steps[pm]!.name : "the step before"} reach this ·{" "}
        <span className="text-danger tabular-nums">{pct1(fs.dropFromPrev)} don&apos;t</span>
      </>
    );
  } else summary = <>Where the numbers start: <b className="tabular-nums">{num.format(fs.users)}</b> people in {p.periodLabel}.</>;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:grid-cols-[280px_minmax(0,1fr)_360px]">
      {/* Configure */}
      <Card className="h-fit p-5 lg:col-span-2 xl:col-span-1">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">Configure flow</h2>
          <button type="button" onClick={() => go(0)} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs font-medium hover:bg-surface-2">
            <RotateCcw className="size-3.5" /> Restart
          </button>
        </div>

        <Group title="Path">
          <div className="flex flex-wrap gap-1.5">
            {p.paths.map((x) => (
              <Link key={x.id ?? "main"} href={x.href} scroll={false} className={chip(x.active)} title={x.description ?? undefined}>
                {x.name}
              </Link>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted">{p.paths.find((x) => x.active)?.description ?? "Everyone, from the first step to the last."}</p>
          {p.editPathsHref && (
            <Link href={p.editPathsHref} className="mt-1 inline-block text-xs font-medium text-accent hover:underline">
              {p.paths.length > 1 ? "Edit paths" : "Add a path for a persona"}
            </Link>
          )}
        </Group>

        {routeGroups.map((g) => (
          <Group key={g.from} title="Route" hint={`at ${g.name}`}>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={chip(routes[g.from] == null)} onClick={() =>
                  setRoutes((r) => {
                    const next = { ...r };
                    delete next[g.from];
                    return next;
                  })
                }>
                Main
              </button>
              {g.chains.map((c, k) => (
                <button
                  key={c.chain[0]}
                  type="button"
                  className={chip(routes[g.from] === k)}
                  onClick={() => {
                    setRoutes((r) => ({ ...r, [g.from]: k }));
                    const at = rows.findIndex((x) => x.id === g.from);
                    if (at >= 0) setI(at + 1);
                  }}
                >
                  {sideById.get(c.chain[0]!)!.name}
                  {c.chain.length > 1 && <span className="opacity-60"> · {c.chain.length}</span>}
                </button>
              ))}
            </div>
          </Group>
        ))}

        {p.tests.map((t) => (
          <Group key={t.id} title="A/B test" hint={`at ${steps.find((s) => s.id === t.nodeId)?.name ?? ""}`}>
            <div className="flex flex-wrap gap-1.5">
              {t.variants.map((v) => (
                <button
                  key={v.key}
                  type="button"
                  className={chip((variant[t.id] ?? t.variants[0]!.key) === v.key)}
                  onClick={() => {
                    setVariant((x) => ({ ...x, [t.id]: v.key }));
                    const at = rows.findIndex((r) => r.id === t.nodeId);
                    if (at >= 0) setI(at);
                  }}
                >
                  {v.name}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted">{t.name}</p>
          </Group>
        ))}

        {errorCount > 0 && (
          <Group title="States">
            <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">
              Show error states in the flow
              <button
                type="button"
                role="switch"
                aria-checked={showErrors}
                onClick={() => setShowErrors((v) => !v)}
                className={cn("relative h-5 w-9 shrink-0 rounded-full transition", showErrors ? "bg-accent" : "bg-border")}
              >
                <span className={cn("absolute top-0.5 size-4 rounded-full bg-white shadow transition-all", showErrors ? "left-[18px]" : "left-0.5")} />
              </button>
            </label>
          </Group>
        )}

        <p className="mt-5 rounded-xl bg-surface-2 px-3 py-2.5 text-xs text-muted">
          Anyone viewing can switch these to walk another route. Nothing here changes the flow{p.editor ? "; change it in Edit flow." : "."}
        </p>
      </Card>

      {/* Phone */}
      <div className="flex flex-col items-center gap-3">
        <button
          type="button"
          onClick={() => go(cur + 1)}
          aria-label={`Screen ${cur + 1}: ${row.name}. Next screen`}
          className="relative h-[600px] w-[296px] shrink-0 rounded-[44px] bg-neutral-900 p-3 shadow-[0_20px_50px_-20px_rgb(0_0_0/0.4)] outline-none focus-visible:ring-4 focus-visible:ring-accent/40"
        >
          <div className="relative h-full w-full overflow-y-auto overflow-x-hidden rounded-[33px] bg-white [scrollbar-width:none]">
            {shownImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={shownImage} alt={row.name} className="block w-full" />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
                <span className="text-base font-semibold text-neutral-800">{row.name}</span>
                <span className="text-xs text-neutral-400">No screen attached yet</span>
              </div>
            )}
          </div>
          {row.side && (
            <span
              className={cn(
                "absolute left-1/2 top-5 -translate-x-1/2 rounded-full px-2.5 py-0.5 text-[10px] font-semibold shadow",
                row.side === "error" ? "bg-danger text-white" : "bg-accent text-white",
              )}
            >
              {row.side === "error" ? "Error state" : "Side route"}
            </span>
          )}
          {chosen && test && chosen !== test.variants[0] && (
            <span className="absolute left-1/2 top-5 -translate-x-1/2 rounded-full bg-accent px-2.5 py-0.5 text-[10px] font-semibold text-white shadow">
              Variant: {chosen.name}
            </span>
          )}
        </button>
        <div className="flex w-[296px] gap-2">
          <button
            type="button"
            onClick={() => go(cur - 1)}
            disabled={cur === 0}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-border bg-surface py-2.5 text-sm font-medium shadow-sm hover:bg-surface-2 disabled:opacity-40"
          >
            <ArrowLeft className="size-4" /> Previous
          </button>
          <button
            type="button"
            onClick={() => go(cur + 1)}
            disabled={cur === rows.length - 1}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-fg py-2.5 text-sm font-medium text-bg shadow-sm hover:opacity-90 disabled:opacity-40"
          >
            Next step <ArrowRight className="size-4" />
          </button>
        </div>
        <p className="text-xs text-muted">Click the screen or use ← → keys</p>
      </div>

      {/* Steps and numbers */}
      <div className="grid h-fit min-w-0 gap-4">
        <Card className="border-l-4 border-l-accent p-4">
          <div className="text-xs text-muted">
            Step {cur + 1} of {rows.length}
            {row.side ? " · side screen" : ""}
          </div>
          <div className="mt-0.5 text-lg font-semibold leading-snug">{row.name}</div>
          <div className="mt-1 text-sm">{summary}</div>
        </Card>

        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-border px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
            <span>All steps</span>
            <span>{rows.length} screens</span>
          </div>
          <ol id="proto-steps" className="relative max-h-80 overflow-y-auto p-1.5">
            {rows.map((r, j) => {
              const s = f(r.at);
              const shared = r.at != null && sharers(r.at).length > 0;
              return (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setI(j)}
                    data-current={j === cur ? "" : undefined}
                    className={cn(
                      "grid w-full grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-surface-2",
                      j === cur && "bg-accent-soft hover:bg-accent-soft",
                    )}
                  >
                    <span
                      className={cn(
                        "flex size-6 items-center justify-center rounded-full text-[11px] font-semibold",
                        j === cur ? "bg-accent text-white" : "bg-surface-2 text-muted",
                      )}
                    >
                      {j + 1}
                    </span>
                    <span className="flex min-w-0 items-center gap-1 truncate">
                      {r.side && <CornerDownRight className="size-3.5 shrink-0 text-muted" />}
                      <span className="truncate">{r.name}</span>
                    </span>
                    <span className="whitespace-nowrap text-xs tabular-nums text-muted">
                      {r.side ? (
                        <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-medium", r.side === "error" ? "bg-danger-soft text-danger" : "bg-accent-soft text-accent")}>
                          {r.side === "error" ? "error" : "route"}
                        </span>
                      ) : s?.users == null ? (
                        "–"
                      ) : s.rise != null ? (
                        <span className="inline-flex items-center gap-1 font-medium text-warning">
                          <AlertTriangle className="size-3" /> +{pct1(s.rise)}
                        </span>
                      ) : s.dropFromPrev == null ? (
                        short.format(s.users)
                      ) : (
                        <>
                          → {pct1(100 - s.dropFromPrev)}
                          <b className="ml-1.5 font-semibold text-danger">−{pct1(s.dropFromPrev)}</b>
                        </>
                      )}
                      {shared && <span className="ml-1.5 text-warning" title="Shares its numbers with another step">●</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </Card>

        <Card className="p-4">
          <h3 className="font-semibold">Screen metrics</h3>
          <p className="text-xs text-muted">
            Numbers for “{row.name}”, {p.periodLabel}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {fs?.users != null ? (
              <>
                <Stat label="People reached" value={num.format(fs.users)} />
                {(() => {
                  const n = nextMeasured(row.at!);
                  const nu = n != null ? funnel![n]!.users : null;
                  return <Stat label={n != null ? `Continued to ${steps[n]!.name}` : "Last step with numbers"} value={nu != null ? num.format(nu) : "–"} />;
                })()}
                <Stat label="Leave here" value={fs.leave != null ? pct1(fs.leave) : "–"} tone={fs.leave != null && fs.leave > 0 ? "danger" : undefined} />
                <Stat label="Of everyone at the start" value={firstUsers && fs.users != null ? pct1((100 * fs.users) / firstUsers) : "–"} />
              </>
            ) : (
              <div className="col-span-2 rounded-xl bg-surface-2 px-3 py-2.5 text-xs text-muted">
                {row.side ? "Side screens don't have numbers yet." : "No numbers mapped to this screen. Add numbers and pick a column or row for it."}
              </div>
            )}
            {stepMetrics.map((m) => (
              <Stat key={m.name} label={m.name} value={fmtMetric(m, m.value)} />
            ))}
            {test && (
              <div className="col-span-2 rounded-xl bg-surface-2 px-3 py-2.5">
                <div className="text-[11px] text-muted">
                  {test.name}
                  {test.nextName ? ` · reaching ${test.nextName}` : ""}
                </div>
                <ul className="mt-1 grid gap-0.5 text-sm">
                  {test.variants.map((v) => (
                    <li key={v.key} className={cn("flex items-baseline justify-between gap-2", v === chosen && "font-semibold")}>
                      <span className="truncate">{v.name}</span>
                      <span className="tabular-nums">
                        {v.rate != null ? pct1(v.rate) : "–"}
                        {v.lift != null && (
                          <span className={cn("ml-1.5 text-xs", v.lift > 0 ? "text-success" : v.lift < 0 ? "text-danger" : "text-muted")}>
                            {v.lift > 0 ? "+" : ""}
                            {v.lift.toFixed(1)} pts
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {fs?.rise != null && (
              <Warn>
                More people here than on the step before. In the data this step probably comes earlier: move it in Edit flow, or map it to another column.
              </Warn>
            )}
            {row.at != null && sharers(row.at).length > 0 && (
              <Warn>
                Shares one set of numbers with {sharers(row.at).join(", ")}: they show the same screen&apos;s numbers. Give each step its own column in Add numbers.
              </Warn>
            )}
          </div>
          {!row.side && (
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium">
              <Link href={`/flows/${p.flowId}/steps/${row.id}`} className="inline-flex items-center gap-1 text-accent hover:underline">
                <ExternalLink className="size-3.5" /> Open step: ideas, research, tests
              </Link>
              {(p.threads[row.id] ?? 0) > 0 && (
                <span className="inline-flex items-center gap-1 text-muted">
                  <MessageSquare className="size-3.5" /> {p.threads[row.id]}
                </span>
              )}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

const chip = (on: boolean) =>
  cn(
    "inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium transition",
    on ? "border-fg bg-fg text-bg" : "border-border bg-surface text-fg hover:bg-surface-2",
  );

function Group({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="mt-4 border-t border-border pt-4">
      <div className="mb-2 flex items-baseline justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
        {title}
        {hint && <span className="truncate font-normal normal-case tracking-normal">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "danger" }) {
  return (
    <div className="min-w-0 rounded-xl bg-surface-2 px-3 py-2">
      <div className="truncate text-[11px] text-muted" title={label}>
        {label}
      </div>
      <div className={cn("text-base font-semibold tabular-nums", tone === "danger" && "text-danger")}>{value}</div>
    </div>
  );
}

function Warn({ children }: { children: React.ReactNode }) {
  return (
    <div className="col-span-2 flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2.5 text-xs text-warning">
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
      <span>{children}</span>
    </div>
  );
}
