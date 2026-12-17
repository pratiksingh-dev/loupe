import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Copy,
  CornerDownRight,
  FlaskConical,
  Pencil,
  Database,
  ExternalLink,
  Lightbulb,
  MessageSquare,
  Plus,
  RefreshCw,
  Upload,
} from "lucide-react";
import {
  api,
  ApiError,
  can,
  getMe,
  type Comment,
  type Experiment,
  type FlowAnalytics,
  type FlowDetail,
  type Idea,
  type ImportRecord,
} from "@/lib/api";
import { Badge, ButtonLink, Card, ScreenThumb, buttonClass } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { Comments } from "@/components/comments";
import { FlowMenu } from "@/components/flow-menu";
import { Delta, ShareBar, TrendChart, fmtDay, fmtMonth, fmtNum, fmtPct, platformName } from "@/components/numbers";
import { FlowMetricsRow } from "@/components/flow-metrics";
import { MonthPicker } from "@/components/month-picker";
import { Prototype } from "@/components/prototype";
import { resyncFile } from "../../actions";
import { addDemoAction, archiveFlowAction, copyFlowAction, setAutoSyncAction, syncSheetAction, syncTableauAction } from "../../product-actions";
import { cn, timeAgo } from "@/lib/utils";

export const metadata: Metadata = { title: "Flow" };

const PERIODS = [7, 14, 30, 60, 90];
/** Monthly data (a sheet with one tab per month): periods are whole months. */
const MONTH_PERIODS = [30, 90, 180, 365];
const SOURCE_LABEL = { csv: "CSV", tableau: "Tableau", sheets: "Google Sheets" } as const;
const STATUS_TONE = { idea: "neutral", designing: "accent", shipped: "success" } as const;

type Search = { days?: string; month?: string; path?: string; platform?: string };

export default async function FlowPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const { id } = await params;
  const sp = await searchParams;
  const days = [...PERIODS, ...MONTH_PERIODS].includes(Number(sp.days)) ? Number(sp.days) : 30;
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : undefined;
  const qs = new URLSearchParams({
    days: String(days),
    ...(month ? { month } : {}),
    ...(sp.path ? { path: sp.path } : {}),
    ...(sp.platform ? { platform: sp.platform } : {}),
  });

  let flow: FlowDetail;
  let data: {
    analytics: FlowAnalytics;
    imports: ImportRecord[];
    ideas: Idea[];
    comments: Comment[];
    experiments: Experiment[];
    stepThreads: Record<string, number>;
  };
  try {
    [flow, data] = await Promise.all([
      api<{ flow: FlowDetail }>(`/v1/flows/${id}`).then((r) => r.flow),
      api<typeof data>(`/v1/flows/${id}/analytics?${qs}`),
    ]);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 400)) notFound();
    throw e;
  }
  const me = await getMe();
  const editor = can(me.workspace.role, "editor");
  const a = data.analytics;
  const href = (over: Partial<Search>) => {
    const next = new URLSearchParams({
      days: String(days),
      ...(month ? { month } : {}),
      ...(a.path ? { path: a.path.id } : {}),
      ...(sp.platform ? { platform: sp.platform } : {}),
    });
    for (const [k, v] of Object.entries(over)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    return `/flows/${flow.id}?${next}`;
  };
  const back = href({});
  const isDemo = flow.source.externalKey.startsWith("LoupeDemo");
  const hasTableau = data.imports.some((i) => i.source === "tableau");
  const sheet = data.imports.find((i) => i.source === "sheets");
  const monthly = a.granularity === "month";
  const periodName = monthly ? `${a.months ?? 1} month${(a.months ?? 1) === 1 ? "" : "s"}` : `${days} days`;
  const monthName = (d: string | null | undefined) =>
    d ? new Date(`${d.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" }) : "–";
  const periodLabel = !a.hasData ? "this period" : monthly ? (a.month ? monthName(a.from) : `${fmtMonth(a.from)} – ${fmtMonth(a.to)}`) : `${fmtDay(a.from)} – ${fmtDay(a.to)}`;
  const versus = monthly && a.month && a.from ? `vs ${monthName(new Date(Date.UTC(+a.from.slice(0, 4), +a.from.slice(5, 7) - 2, 1)).toISOString())}` : `vs the ${periodName} before`;
  const monthOptions = monthly
    ? [
        ...a.monthsAvailable.map((m) => ({
          value: `m:${m.slice(0, 7)}`,
          label: `${monthName(m)}${m === a.partialMonth ? " (so far)" : ""}`,
          href: href({ month: m.slice(0, 7), days: "30" }),
        })),
        ...[3, 6, 12]
          .filter((n) => a.monthsAvailable.length >= n)
          .map((n) => ({ value: `d:${n * 30}`, label: `Last ${n} months`, href: href({ month: undefined, days: String(n * 30) }) })),
      ]
    : [];
  const monthValue = a.month ? `m:${a.month}` : `d:${days}`;
  const stepIds = new Set(a.steps.map((s) => s.id));
  const outlierKeys = new Set(a.outliers.map((o) => `${o.platform}|${o.key}`));
  const first = a.funnel?.steps.find((s) => s.users !== null);

  const nameOf = new Map(flow.steps.map((s) => [s.id, s.name]));
  const mainLinks = new Set(flow.mainPath.slice(1).map((s, i) => `${flow.mainPath[i]!.id}>${s.id}`));
  const otherPaths = flow.edges.filter((e) => !mainLinks.has(`${e.from}>${e.to}`));

  return (
    <>
      <Link href={flow.archivedAt ? "/flows?archived=1" : "/flows"} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> {flow.archivedAt ? "Archived flows" : "All flows"}
      </Link>

      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{flow.name}</h1>
          <p className="mt-1 text-sm text-muted">
            {flow.area ? `${flow.area} · ` : ""}
            {flow.built ? `${flow.screens} steps · built in Loupe` : `${flow.source.name} · ${flow.screens} screens · synced ${timeAgo(flow.source.lastSyncedAt)}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {editor && flow.built && (
            <ButtonLink href={`/flows/${flow.id}/edit`} variant="secondary">
              <Pencil className="size-4" /> Edit flow
            </ButtonLink>
          )}
          {editor && !flow.built && (
            <form action={copyFlowAction}>
              <input type="hidden" name="flowId" value={flow.id} />
              <SubmitButton variant="secondary" pendingText="Copying…">
                <Copy className="size-4" /> Make editable copy
              </SubmitButton>
            </form>
          )}
          {editor && (
            <ButtonLink href={`/flows/${flow.id}/import`} variant={a.hasData ? "secondary" : "primary"}>
              <Upload className="size-4" /> Add numbers
            </ButtonLink>
          )}
          {editor && sheet && (
            <form action={syncSheetAction}>
              <input type="hidden" name="flowId" value={flow.id} />
              <input type="hidden" name="importId" value={sheet.id} />
              <input type="hidden" name="back" value={back} />
              <SubmitButton variant="secondary" pendingText="Syncing…">
                <RefreshCw className="size-4" /> Sync sheet
              </SubmitButton>
            </form>
          )}
          {editor && hasTableau && (
            <form action={syncTableauAction}>
              <input type="hidden" name="flowId" value={flow.id} />
              <input type="hidden" name="back" value={back} />
              <SubmitButton variant="secondary" pendingText="Syncing…">
                <RefreshCw className="size-4" /> Sync from Tableau
              </SubmitButton>
            </form>
          )}
          {!isDemo && !flow.built && (
            <a href={`https://www.figma.com/design/${flow.source.externalKey}`} target="_blank" rel="noreferrer" className={buttonClass("secondary")}>
              <ExternalLink className="size-4" /> Figma
            </a>
          )}
          {editor && !isDemo && !flow.built && (
            <form action={resyncFile}>
              <input type="hidden" name="id" value={flow.source.id} />
              <input type="hidden" name="back" value={`/flows/${flow.id}`} />
              <SubmitButton variant="ghost" pendingText="Syncing…">
                <RefreshCw className="size-4" /> Re-sync
              </SubmitButton>
            </form>
          )}
          {editor && <FlowMenu flow={flow} back={back} />}
        </div>
      </div>

      {flow.archivedAt && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-2 px-4 py-3 text-sm">
          <span className="flex items-center gap-2">
            <Archive className="size-4 text-muted" /> Archived {timeAgo(flow.archivedAt)}. It&apos;s hidden from Flows and Home, and its sheet doesn&apos;t auto-sync.
          </span>
          {editor && (
            <form action={archiveFlowAction}>
              <input type="hidden" name="flowId" value={flow.id} />
              <input type="hidden" name="back" value={back} />
              <input type="hidden" name="archived" value="0" />
              <SubmitButton size="sm" variant="secondary" pendingText="Restoring…">
                <ArchiveRestore className="size-4" /> Restore
              </SubmitButton>
            </form>
          )}
        </div>
      )}

      {/* Period */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          {a.hasData ? (
            <>
              Numbers for <b className="font-medium text-fg">{periodLabel}</b>
              {a.path ? ` · ${a.path.name}` : ""}
              {monthly && a.partialMonth && a.month !== a.partialMonth.slice(0, 7) ? ` · ${monthName(a.partialMonth)} is still filling up` : ""}
            </>
          ) : (
            "No numbers yet"
          )}
        </p>
        {monthly ? (
          <MonthPicker options={monthOptions} value={monthValue} />
        ) : (
        <nav className="inline-flex rounded-xl border border-border bg-surface p-0.5" aria-label="Period">
          {PERIODS.map((d) => (
            <Link
              key={d}
              href={href({ days: String(d) })}
              aria-current={d === days ? "true" : undefined}
              className={cn("rounded-[10px] px-2.5 py-1 text-xs font-medium", d === days ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}
            >
              {d}d
            </Link>
          ))}
        </nav>
        )}
      </div>

      {a.hasData ? (
        <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Kpi label="Conversion" value={fmtPct(a.funnel?.conversion)} extra={<Delta value={a.change} />} hint={versus} />
          <Kpi label="Started" value={fmtNum(first?.users, true)} hint={`people at ${a.steps.find((s) => s.id === first?.key)?.name ?? "the first step"}`} />
          <Kpi
            label="Most people leave at"
            value={a.biggestDrop?.name ?? "–"}
            extra={a.biggestDrop ? <span className="text-xs font-medium text-danger">{fmtPct(a.biggestDrop.drop)} leave</span> : null}
            small
          />
          <Kpi
            label="Period"
            value={periodLabel}
            hint={monthly ? (a.month ? "the whole month" : "whole months") : "ends on the latest day with numbers"}
            small
          />
        </div>
      ) : (
        <Card className="relative mb-6 overflow-hidden p-6">
          <div className="pointer-events-none absolute -right-16 -top-16 size-48 rounded-full bg-accent/15 blur-2xl" />
          <span className="flex size-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <BarChart3 className="size-5" />
          </span>
          <h2 className="mt-3 font-semibold">Put numbers on this flow</h2>
          <p className="mt-1 max-w-xl text-sm text-muted">
            Connect a Google Sheet (one tab per month is fine), pick a Tableau view, or upload a CSV with users per step. Loupe matches each step to its row or
            column and shows where people leave.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {editor && (
              <ButtonLink href={`/flows/${flow.id}/import`}>
                <Upload className="size-4" /> Add numbers
              </ButtonLink>
            )}
            {editor && (
              <form action={addDemoAction}>
                <SubmitButton variant="secondary" pendingText="Adding…">
                  See it with sample data
                </SubmitButton>
              </form>
            )}
          </div>
        </Card>
      )}

      <FlowMetricsRow metrics={a.metrics} versus={versus} stepName={(id) => nameOf.get(id) ?? null} />

      {/* Click through the flow like a prototype, numbers beside each screen */}
      <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-muted">Prototype</h2>
      <Prototype
        flowId={flow.id}
        editor={editor}
        steps={a.steps.map((s) => ({ id: s.id, name: s.name, thumbnailUrl: s.thumbnailUrl, surfaceId: s.surfaceId }))}
        funnel={a.funnel?.steps ?? null}
        sideScreens={flow.sideScreens.map((s) => ({ id: s.id, name: s.name, thumbnailUrl: s.thumbnailUrl }))}
        edges={flow.edges.map((e) => ({ from: e.from, to: e.to }))}
        paths={[
          { id: null, name: "Main path", description: null, href: href({ path: undefined }), active: !a.path },
          ...a.paths.map((x) => ({ id: x.id, name: x.name, description: x.description, href: href({ path: x.id }), active: a.path?.id === x.id })),
        ]}
        editPathsHref={editor ? `/flows/${flow.id}/paths` : null}
        tests={data.experiments
          .filter((e) => stepIds.has(e.nodeId) && e.variants.length > 1)
          .map((e) => ({
            id: e.id,
            name: e.name,
            nodeId: e.nodeId,
            nextName: e.nextName,
            variants: e.variants.map((v) => ({ key: v.key, name: v.name, thumbnailUrl: v.thumbnailUrl, rate: v.rate, lift: v.lift, p: v.p, users: v.users })),
          }))}
        metrics={a.metrics}
        threads={data.stepThreads}
        periodLabel={periodLabel}
      />

      {/* The journey, step by step */}
      <h2 className="mb-3 mt-8 text-[11px] font-semibold uppercase tracking-wider text-muted">Flow · step by step</h2>
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <h2 className="text-sm font-semibold">{a.path ? a.path.name : "Main path"}</h2>
          <Badge>
            {a.steps.length} of {flow.screens} screens
          </Badge>
        </div>
        <ol className="flex gap-3 overflow-x-auto p-5" aria-label="Screens in order">
          {a.steps.map((step, i) => {
            const f = a.funnel?.steps[i];
            const worst = a.biggestDrop?.key === step.id;
            const threads = data.stepThreads[step.id] ?? 0;
            return (
              <li key={step.id} className="flex shrink-0 items-center gap-3">
                <Link href={`/flows/${flow.id}/steps/${step.id}`} className="group w-48">
                  <div className="relative">
                    <ScreenThumb
                      name={step.name}
                      src={step.thumbnailUrl}
                      className={cn("h-72 w-48 transition group-hover:border-accent/50", worst && "border-danger/50 ring-4 ring-danger/10")}
                    />
                    {f?.rise != null && (
                      <span className="absolute -top-2.5 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-surface px-2 py-0.5 text-[10px] font-semibold text-warning shadow ring-1 ring-border">
                        <AlertTriangle className="size-3" /> more than before
                      </span>
                    )}
                    {f?.leave != null && f.leave > 0 && (
                      <span
                        className={cn(
                          "absolute -top-2.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold shadow",
                          worst ? "bg-danger text-white" : "bg-surface text-danger ring-1 ring-border",
                        )}
                      >
                        {fmtPct(f.leave)} leave here
                      </span>
                    )}
                    {threads > 0 && (
                      <span className="absolute right-2 top-2 inline-flex items-center gap-0.5 rounded-full bg-surface px-1.5 py-0.5 text-[10px] font-medium shadow ring-1 ring-border">
                        <MessageSquare className="size-3" /> {threads}
                      </span>
                    )}
                  </div>
                  <div className="mt-2.5 flex items-center gap-2">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent">{i + 1}</span>
                    <span className="truncate text-sm font-medium group-hover:text-accent" title={step.name}>
                      {step.name}
                    </span>
                  </div>
                  {f && f.users !== null ? (
                    <div className="mt-2">
                      <div className="flex items-baseline justify-between text-xs">
                        <span className="font-semibold tabular-nums">{fmtNum(f.users, true)}</span>
                        <span className="tabular-nums text-muted">{fmtPct(f.pct)}</span>
                      </div>
                      <ShareBar pct={f.pct} className="mt-1" />
                    </div>
                  ) : (
                    <div className="mt-2 rounded-lg border border-dashed border-border px-2.5 py-1.5 text-[11px] italic text-muted">no numbers</div>
                  )}
                </Link>
                {i < a.steps.length - 1 && <ArrowRight className="mb-16 size-5 shrink-0 text-muted" aria-hidden />}
              </li>
            );
          })}
        </ol>
      </Card>

      {a.hasData && (
        <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_380px]">
          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">{monthly ? "Monthly conversion" : "Daily conversion"}</h2>
              <nav className="flex gap-1" aria-label="Platform for the trend">
                {["all", ...a.platforms].map((p) => (
                  <Pill key={p} href={href({ platform: p === "all" ? undefined : p })} active={a.trendPlatform === p} small>
                    {platformName(p)}
                  </Pill>
                ))}
              </nav>
            </div>
            <p className="mt-0.5 text-xs text-muted">
              First to last step with numbers. <span className="text-success">Green lines</span> are days an idea shipped.
            </p>
            <div className="mt-4">
              <TrendChart points={a.trend} markers={a.markers} monthly={monthly} />
            </div>
          </Card>

          <Card className="p-5">
            <h2 className="text-sm font-semibold">By platform</h2>
            <p className="mt-0.5 text-xs text-muted">Conversion per platform, and where one does clearly worse.</p>
            <ul className="mt-4 grid gap-3">
              {a.byPlatform.map((f) => (
                <li key={f.platform}>
                  <div className="flex items-baseline justify-between text-sm">
                    <span className="font-medium">{platformName(f.platform)}</span>
                    <span className="tabular-nums">{fmtPct(f.conversion)}</span>
                  </div>
                  <ShareBar pct={f.conversion} className="mt-1" />
                </li>
              ))}
            </ul>
            {a.outliers.length > 0 && (
              <ul className="mt-4 grid gap-2">
                {a.outliers.map((o) => (
                  <li key={`${o.platform}|${o.key}`} className="flex items-start gap-2 rounded-lg bg-danger-soft/50 px-3 py-2 text-xs">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-danger" />
                    <span>
                      <b>{platformName(o.platform)}</b> loses {fmtPct(o.drop)} at <b>{nameOf.get(o.key) ?? "a step"}</b> vs {fmtPct(o.allDrop)} overall.
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      {a.hasData && a.byPlatform.length > 1 && (
        <Card className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <caption className="px-5 pt-4 text-left text-sm font-semibold">Step by step, per platform</caption>
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="px-5 py-2 font-medium">Step</th>
                {[a.funnel!, ...a.byPlatform].map((f) => (
                  <th key={f.platform} className="px-3 py-2 text-right font-medium">
                    {platformName(f.platform)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {a.steps.map((s, i) => (
                <tr key={s.id} className="border-b border-border last:border-0">
                  <td className="px-5 py-2">
                    <Link href={`/flows/${flow.id}/steps/${s.id}`} className="hover:text-accent">
                      {s.name}
                    </Link>
                  </td>
                  {[a.funnel!, ...a.byPlatform].map((f) => {
                    const st = f.steps[i]!;
                    const bad = outlierKeys.has(`${f.platform}|${s.id}`);
                    return (
                      <td key={f.platform} className={cn("px-3 py-2 text-right tabular-nums", bad && "bg-danger-soft/50")}>
                        <div>{fmtNum(st.users)}</div>
                        {st.leave != null && (
                          <div className={cn("text-[11px]", bad ? "font-semibold text-danger" : "text-muted")}>−{fmtPct(st.leave)}</div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Lightbulb className="size-4 text-muted" /> Ideas on this flow
          </h2>
          {data.ideas.length ? (
            <ul className="mt-3 grid gap-2">
              {data.ideas.slice(0, 8).map((idea) => (
                <li key={idea.id} className="flex items-start gap-2 text-sm">
                  <Badge tone={STATUS_TONE[idea.status]} className="mt-0.5 shrink-0 capitalize">
                    {idea.status}
                  </Badge>
                  <span className="min-w-0 flex-1">{idea.statement}</span>
                  {idea.result?.change != null && <Delta value={idea.result.change} className="shrink-0" />}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted">Open a step to add an idea for it. Once shipped, Loupe measures before vs after.</p>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Database className="size-4 text-muted" /> Where the numbers come from
          </h2>
          {data.imports.length ? (
            <ul className="mt-3 grid gap-2 text-sm">
              {data.imports.slice(0, 5).map((imp) => (
                <li key={imp.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="min-w-0 truncate">
                    <Badge className="mr-1.5" tone={imp.source === "sheets" ? "success" : "neutral"}>
                      {SOURCE_LABEL[imp.source]}
                    </Badge>
                    {imp.source === "sheets" && imp.sourceRef ? (
                      <a href={`https://docs.google.com/spreadsheets/d/${imp.sourceRef}`} target="_blank" rel="noreferrer" className="hover:text-accent">
                        {imp.sourceName ?? "Google Sheet"}
                      </a>
                    ) : (
                      (imp.sourceName ?? "Upload")
                    )}
                  </span>
                  <span className="text-xs text-muted">
                    {imp.summary?.tabs ? `${imp.summary.tabs.length} tabs · ` : ""}
                    {imp.summary ? `${fmtDay(imp.summary.from)} – ${fmtDay(imp.summary.to)} · ` : ""}
                    {imp.by ? `${imp.by}, ` : ""}
                    {imp.source === "sheets" ? "synced " : ""}
                    {timeAgo(imp.appliedAt)}
                  </span>
                  {imp.source === "sheets" && imp.id === sheet?.id && (
                    <div className="mt-1 flex w-full flex-wrap items-center gap-2 text-xs">
                      {imp.lastSyncError ? (
                        <span className="text-danger">Last sync failed: {imp.lastSyncError}</span>
                      ) : (
                        <span className="text-muted">{imp.autoSync ? "Syncs every few hours, new monthly tabs included." : "Syncs only when you press Sync sheet."}</span>
                      )}
                      {editor && (
                        <form action={setAutoSyncAction}>
                          <input type="hidden" name="flowId" value={flow.id} />
                          <input type="hidden" name="importId" value={imp.id} />
                          <input type="hidden" name="back" value={back} />
                          <input type="hidden" name="autoSync" value={imp.autoSync ? "0" : "1"} />
                          <button className="font-medium text-accent hover:underline">{imp.autoSync ? "Turn off auto-sync" : "Turn on auto-sync"}</button>
                        </form>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted">Nothing imported yet.</p>
          )}
        </Card>
      </div>

      {data.experiments.length > 0 && (
        <Card className="mt-6 p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <FlaskConical className="size-4 text-muted" /> A/B tests
          </h2>
          <ul className="mt-3 grid gap-3 md:grid-cols-2">
            {data.experiments.map((e) => (
              <li key={e.id}>
                <Link href={`/flows/${flow.id}/steps/${e.nodeId}#ab-tests`} className="block rounded-xl border border-border p-3 transition hover:border-accent/40">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{e.name}</span>
                    <Badge tone={e.leader ? "success" : e.status === "running" ? "accent" : "neutral"}>
                      {e.leader ? `${e.leader} is ahead` : e.status === "running" ? "Running" : "Ended"}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-muted">
                    on {e.stepName}
                    {e.nextName ? ` · reaching ${e.nextName}` : ""}
                  </p>
                  {e.hasData ? (
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                      {e.variants.map((v) => (
                        <span key={v.key}>
                          {v.name} <b className="tabular-nums">{fmtPct(v.rate)}</b>
                          {v.lift != null && <Delta value={v.lift} className="ml-1" />}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-muted">No numbers yet: add a variant column to your data.</p>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_400px]">
        <Comments comments={data.comments} targetType="flow" targetId={flow.id} back={back} userId={me.user.id} role={me.workspace.role} />

        <Card className="p-5">
          <h2 className="text-sm font-semibold">{flow.built ? "Side steps" : "Branches in the prototype"}</h2>
          <p className="mt-0.5 text-xs text-muted">
            {flow.built ? "Screens only some people see: a persona's own step, an error screen." : "Back buttons, side sheets and branches found in Figma."}
          </p>
          {flow.sideScreens.length > 0 && (
            <div className="mt-4 flex gap-3 overflow-x-auto pb-1">
              {flow.sideScreens.map((s) => (
                <Link key={s.id} href={`/flows/${flow.id}/steps/${s.id}`} className="w-20 shrink-0">
                  <ScreenThumb name={s.name} src={s.thumbnailUrl} className="h-32 w-20" />
                  <span className="mt-1 block truncate text-xs" title={s.name}>
                    {s.name}
                  </span>
                </Link>
              ))}
            </div>
          )}
          {otherPaths.length ? (
            <ul className="mt-4 grid gap-1.5">
              {otherPaths.slice(0, 12).map((e, i) => (
                <li key={i} className="flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-1.5 text-xs">
                  <CornerDownRight className="size-3.5 shrink-0 text-muted" />
                  <span className="truncate">{nameOf.get(e.from) ?? "?"}</span>
                  <ArrowRight className="size-3 shrink-0 text-muted" />
                  <span className="truncate">{nameOf.get(e.to) ?? "?"}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-muted">A straight line — no branches.</p>
          )}
          {editor && (
            <ButtonLink href={`/flows/${flow.id}/paths`} variant="secondary" size="sm" className="mt-4">
              <Plus className="size-3.5" /> Define a path
            </ButtonLink>
          )}
        </Card>
      </div>
    </>
  );
}

function Pill({ href, active, children, title, small }: { href: string; active: boolean; children: React.ReactNode; title?: string; small?: boolean }) {
  return (
    <Link
      href={href}
      title={title}
      aria-current={active ? "true" : undefined}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border font-medium transition",
        small ? "px-2 py-0.5 text-[11px]" : "px-3 py-1 text-xs",
        active ? "border-accent bg-accent-soft text-accent" : "border-border text-muted hover:text-fg",
      )}
    >
      {children}
    </Link>
  );
}

function Kpi({ label, value, extra, hint, small }: { label: string; value: string; extra?: React.ReactNode; hint?: string; small?: boolean }) {
  return (
    <Card className="p-4">
      <div className="text-xs text-muted">{label}</div>
      <div className={cn("mt-1 truncate font-semibold tracking-tight tabular-nums", small ? "text-base" : "text-2xl")} title={value}>
        {value}
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
        {extra}
        {hint && <span>{hint}</span>}
      </div>
    </Card>
  );
}
