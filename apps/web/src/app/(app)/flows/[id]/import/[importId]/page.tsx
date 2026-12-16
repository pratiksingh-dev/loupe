import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { api, ApiError, NEW_STEP, TAB_COLUMN, type ColumnMapping, type DateFormat, type FlowDetail, type ImportPreview } from "@/lib/api";
import { Badge, Card } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { fmtDay, fmtMonth, fmtNum, platformName } from "@/components/numbers";
import { applyImportAction } from "../../../../product-actions";

export const metadata: Metadata = { title: "Check the columns" };

type Search = Record<string, string | string[] | undefined>;

/** Mapping from the column form (GET), or from ?mapping=json after a failed save. */
function mappingFrom(sp: Search): { mapping?: ColumnMapping; dateFormat?: DateFormat; skipTabs?: string[] } {
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const many = (k: string) => (sp[k] === undefined ? [] : Array.isArray(sp[k]) ? (sp[k] as string[]) : [sp[k] as string]);
  const json = <T,>(k: string): T | undefined => {
    try {
      return one(k) ? (JSON.parse(one(k)!) as T) : undefined;
    } catch {
      return undefined;
    }
  };
  const dateFormat = (["auto", "dmy", "mdy"] as const).find((f) => f === one("dateFormat"));
  // Tabs: the form sends every tab's title (tabList) and the ones kept (keepTab).
  const tabList = json<string[]>("tabList");
  const skipTabs = tabList ? tabList.filter((t) => !many("keepTab").includes(t)) : json<string[]>("skipTabs");
  if (one("mapping")) return { mapping: json<ColumnMapping>("mapping"), dateFormat, skipTabs };
  const format = one("format");
  const opt = (k: string) => one(k) || null;
  const base = { date: opt("date"), platform: opt("platform"), segment: opt("segment"), variant: opt("variant") };
  if (format === "long") {
    const platformColumns = one("platformMode") === "columns" ? many("platformColumns") : [];
    return {
      mapping: { format, step: one("step") ?? "", value: platformColumns.length ? "" : (one("value") ?? ""), ...base, platformColumns: platformColumns.length ? platformColumns : null, ...(platformColumns.length ? { platform: null } : {}) },
      dateFormat,
      skipTabs,
    };
  }
  if (format === "wide") return { mapping: { format, steps: many("steps"), ...base }, dateFormat, skipTabs };
  return { dateFormat, skipTabs };
}

function ColumnSelect({ name, label, value, headers, optional }: { name: string; label: string; value: string | null | undefined; headers: string[]; optional?: boolean }) {
  return (
    <label className="grid gap-1">
      <span className="text-xs font-medium">{label}</span>
      <select name={name} defaultValue={value ?? ""} className="h-9 rounded-lg border border-border bg-surface px-2 text-sm outline-none focus:border-accent">
        {optional && <option value="">None</option>}
        {headers.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
    </label>
  );
}

export default async function MapImportPage({ params, searchParams }: { params: Promise<{ id: string; importId: string }>; searchParams: Promise<Search> }) {
  const { id, importId } = await params;
  const sp = await searchParams;
  const { mapping, dateFormat, skipTabs } = mappingFrom(sp);
  const qs = new URLSearchParams({
    ...(mapping ? { mapping: JSON.stringify(mapping) } : {}),
    ...(dateFormat ? { dateFormat } : {}),
    ...(skipTabs ? { skipTabs: JSON.stringify(skipTabs) } : {}),
  });
  let p: ImportPreview;
  let built = false;
  try {
    const [preview, flow] = await Promise.all([
      api<{ preview: ImportPreview }>(`/v1/imports/${importId}?${qs}`).then((r) => r.preview),
      api<{ flow: FlowDetail }>(`/v1/flows/${id}`).then((r) => r.flow),
    ]);
    p = preview;
    built = flow.built;
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 400)) {
      return (
        <Card className="p-6">
          <p className="text-sm">{e.message}</p>
          <Link href={`/flows/${id}`} className="mt-3 inline-block text-sm font-medium text-accent">
            Back to the flow
          </Link>
        </Card>
      );
    }
    throw e;
  }
  if (p.flowId !== id) notFound();
  const m = p.settings.mapping;
  const matched = p.labels.filter((l) => l.nodeId).length;
  const isSheet = p.source === "sheets";
  const monthly = m.date === TAB_COLUMN;
  const skipped = p.settings.skipTabs ?? [];
  const platformCols = m.format === "long" ? (m.platformColumns ?? []) : [];

  return (
    <>
      <Link href={`/flows/${id}/import`} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> {isSheet ? "Use another sheet" : "Choose another file"}
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">Check the columns</h1>
      <p className="mt-1 text-sm text-muted">
        {p.sourceName ?? "Your file"} · {fmtNum(p.total)} rows{isSheet && p.tabs.length ? ` across ${p.tabs.length} tabs` : ""}. Loupe guessed what each column holds; change anything that&apos;s off.
      </p>

      <Card className="mt-6 p-5">
        <form method="get" className="grid gap-4">
          {p.tabs.length > 0 && (
            <fieldset>
              <legend className="mb-2 text-xs font-medium">Tabs to read {monthly && <span className="font-normal text-muted">· each tab is one month</span>}</legend>
              <input type="hidden" name="tabList" value={JSON.stringify(p.tabs.map((t) => t.title))} />
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
                {p.tabs.map((t) => (
                  <label key={t.title} className="flex items-center gap-1.5">
                    <input type="checkbox" name="keepTab" value={t.title} defaultChecked={!t.skipped} /> {t.title}
                    <span className="text-xs text-muted">{fmtNum(t.rows)} rows</span>
                  </label>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-muted">New tabs added to the sheet later are read on the next sync.</p>
            </fieldset>
          )}
          <fieldset className="flex flex-wrap gap-4 text-sm">
            <legend className="mb-2 text-xs font-medium">The data has…</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name="format" value="long" defaultChecked={m.format === "long"} /> one row per step
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="format" value="wide" defaultChecked={m.format === "wide"} /> one column per step
            </label>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {m.format === "long" && (
              <>
                <ColumnSelect name="step" label="Step names are in" value={m.step} headers={p.headers} />
                {!platformCols.length && <ColumnSelect name="value" label="Number of users is in" value={m.value} headers={p.headers} />}
              </>
            )}
            <ColumnSelect name="date" label={p.headers.includes(TAB_COLUMN) ? "Date (pick “Sheet tab” for monthly tabs)" : "Date"} value={m.date} headers={p.headers} optional />
            {!platformCols.length && <ColumnSelect name="platform" label="Platform" value={m.platform} headers={p.headers} optional />}
            <ColumnSelect name="segment" label="Persona / segment" value={m.segment} headers={p.headers} optional />
            <ColumnSelect name="variant" label="A/B variant" value={m.variant} headers={p.headers} optional />
            <label className="grid gap-1">
              <span className="text-xs font-medium">Dates are written</span>
              <select name="dateFormat" defaultValue={p.settings.dateFormat} className="h-9 rounded-lg border border-border bg-surface px-2 text-sm">
                <option value="auto">Work it out</option>
                <option value="dmy">Day first (31/12/2026)</option>
                <option value="mdy">Month first (12/31/2026)</option>
              </select>
            </label>
          </div>
          {m.format === "long" && (
            <fieldset>
              <legend className="mb-2 text-xs font-medium">Platform numbers are…</legend>
              <div className="flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2">
                  <input type="radio" name="platformMode" value="rows" defaultChecked={!platformCols.length} /> in rows (or there&apos;s one number)
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="platformMode" value="columns" defaultChecked={platformCols.length > 0} /> in their own columns (Android, iOS, Web…)
                </label>
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
                {p.headers.map((h) => (
                  <label key={h} className="flex items-center gap-1.5">
                    <input type="checkbox" name="platformColumns" value={h} defaultChecked={platformCols.includes(h)} /> {h}
                  </label>
                ))}
              </div>
              <p className="mt-1 text-xs text-muted">Tick the platform columns when you choose “in their own columns”.</p>
            </fieldset>
          )}
          {m.format === "wide" && (
            <fieldset>
              <legend className="mb-2 text-xs font-medium">Step columns</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
                {p.headers.map((h) => (
                  <label key={h} className="flex items-center gap-1.5">
                    <input type="checkbox" name="steps" value={h} defaultChecked={m.steps.includes(h)} /> {h}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <div>
            <SubmitButton variant="secondary" size="sm" pendingText="Updating…">
              Update preview
            </SubmitButton>
          </div>
        </form>
      </Card>

      <Card className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[480px] text-xs">
          <caption className="px-4 pt-3 text-left text-xs font-medium text-muted">First rows of the file</caption>
          <thead>
            <tr className="border-b border-border text-left">
              {p.headers.map((h) => (
                <th key={h} className="whitespace-nowrap px-4 py-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {p.sample.map((r, i) => (
              <tr key={i} className="border-b border-border last:border-0">
                {p.headers.map((h) => (
                  <td key={h} className="whitespace-nowrap px-4 py-1.5 tabular-nums text-muted">
                    {r[h]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <form action={applyImportAction} className="mt-6">
        <input type="hidden" name="flowId" value={id} />
        <input type="hidden" name="importId" value={importId} />
        <input type="hidden" name="mapping" value={JSON.stringify(m)} />
        <input type="hidden" name="dateFormat" value={p.settings.dateFormat} />
        <input type="hidden" name="labels" value={JSON.stringify(p.labels.map((l) => l.label))} />
        {p.tabs.length > 0 && <input type="hidden" name="skipTabs" value={JSON.stringify(skipped)} />}
        {isSheet && <input type="hidden" name="sheet" value="1" />}
        <Card className="p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-semibold">Match steps to screens</h2>
            <span className="text-xs text-muted">
              {matched} of {p.labels.length} matched · {monthly ? `${fmtMonth(p.from)} – ${fmtMonth(p.to)}` : `${fmtDay(p.from, true)} – ${fmtDay(p.to, true)}`}
            </span>
          </div>
          <p className="mt-0.5 text-sm text-muted">
            Each row of your data is a step; pick the screen it belongs to. Steps left on “Skip” aren&apos;t saved. Two steps on one screen add up.
            {built && " Choose “Add as a new step” to put it on the flow."}
          </p>
          {p.badDates.length > 0 && (
            <p className="mt-3 flex items-center gap-2 rounded-lg bg-danger-soft/50 px-3 py-2 text-xs">
              <AlertTriangle className="size-3.5 text-danger" /> Some dates couldn&apos;t be read, e.g. “{p.badDates[0]}”. Try another date format above.
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-1.5">
            {p.platforms.map((x) => (
              <Badge key={x}>{platformName(x)}</Badge>
            ))}
            {p.segments.map((x) => (
              <Badge key={x} tone="accent">
                {x}
              </Badge>
            ))}
            {p.variants.map((x) => (
              <Badge key={x} tone="success">
                A/B · {x}
              </Badge>
            ))}
          </div>
          {p.labels.length === 0 ? (
            <p className="mt-4 text-sm text-danger">No numbers found with these columns.</p>
          ) : (
            <ul className="mt-4 grid gap-2">
              {p.labels.map((l, i) => (
                <li key={l.label} className="grid items-center gap-2 sm:grid-cols-[1fr_120px_1fr]">
                  <span className="truncate text-sm font-medium" title={l.label}>
                    {l.label}
                  </span>
                  <span className="text-xs tabular-nums text-muted">{fmtNum(l.users)} users</span>
                  <select
                    name={`label-${i}`}
                    defaultValue={l.nodeId ?? ""}
                    aria-label={`Screen for ${l.label}`}
                    className="h-9 rounded-lg border border-border bg-surface px-2 text-sm outline-none focus:border-accent"
                  >
                    <option value="">Skip</option>
                    {built && <option value={NEW_STEP}>Add as a new step</option>}
                    {p.screens.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-5 flex flex-wrap items-center gap-4">
            <SubmitButton pendingText="Saving…" disabled={!p.labels.length}>
              Save numbers
            </SubmitButton>
            {isSheet && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="autoSync" value="1" defaultChecked /> Keep in sync with the sheet (every 6 hours)
              </label>
            )}
          </div>
        </Card>
      </form>
    </>
  );
}
