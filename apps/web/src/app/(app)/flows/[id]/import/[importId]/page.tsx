import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { api, ApiError, type ColumnMapping, type DateFormat, type ImportPreview } from "@/lib/api";
import { Badge, Card } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { fmtDay, fmtNum, platformName } from "@/components/numbers";
import { applyImportAction } from "../../../../product-actions";

export const metadata: Metadata = { title: "Check the columns" };

type Search = Record<string, string | string[] | undefined>;

/** Mapping from the column form (GET), or from ?mapping=json after a failed save. */
function mappingFrom(sp: Search): { mapping?: ColumnMapping; dateFormat?: DateFormat } {
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const dateFormat = (["auto", "dmy", "mdy"] as const).find((f) => f === one("dateFormat"));
  if (one("mapping")) {
    try {
      return { mapping: JSON.parse(one("mapping")!) as ColumnMapping, dateFormat };
    } catch {
      return { dateFormat };
    }
  }
  const format = one("format");
  const opt = (k: string) => one(k) || null;
  if (format === "long") return { mapping: { format, step: one("step") ?? "", value: one("value") ?? "", date: opt("date"), platform: opt("platform"), segment: opt("segment") }, dateFormat };
  if (format === "wide") {
    const steps = sp.steps === undefined ? [] : Array.isArray(sp.steps) ? sp.steps : [sp.steps];
    return { mapping: { format, steps, date: opt("date"), platform: opt("platform"), segment: opt("segment") }, dateFormat };
  }
  return { dateFormat };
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
  const { mapping, dateFormat } = mappingFrom(sp);
  const qs = new URLSearchParams({ ...(mapping ? { mapping: JSON.stringify(mapping) } : {}), ...(dateFormat ? { dateFormat } : {}) });
  let p: ImportPreview;
  try {
    p = (await api<{ preview: ImportPreview }>(`/v1/imports/${importId}?${qs}`)).preview;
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

  return (
    <>
      <Link href={`/flows/${id}/import`} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Choose another file
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">Check the columns</h1>
      <p className="mt-1 text-sm text-muted">
        {p.sourceName ?? "Your file"} · {fmtNum(p.total)} rows. Loupe guessed what each column holds; change anything that&apos;s off.
      </p>

      <Card className="mt-6 p-5">
        <form method="get" className="grid gap-4">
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
                <ColumnSelect name="value" label="Number of users is in" value={m.value} headers={p.headers} />
              </>
            )}
            <ColumnSelect name="date" label="Date" value={m.date} headers={p.headers} optional />
            <ColumnSelect name="platform" label="Platform" value={m.platform} headers={p.headers} optional />
            <ColumnSelect name="segment" label="Segment (persona, employment…)" value={m.segment} headers={p.headers} optional />
            <label className="grid gap-1">
              <span className="text-xs font-medium">Dates are written</span>
              <select name="dateFormat" defaultValue={p.settings.dateFormat} className="h-9 rounded-lg border border-border bg-surface px-2 text-sm">
                <option value="auto">Work it out</option>
                <option value="dmy">Day first (31/12/2026)</option>
                <option value="mdy">Month first (12/31/2026)</option>
              </select>
            </label>
          </div>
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
        <Card className="p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-semibold">Match steps to screens</h2>
            <span className="text-xs text-muted">
              {matched} of {p.labels.length} matched · {fmtDay(p.from, true)} – {fmtDay(p.to, true)}
            </span>
          </div>
          <p className="mt-0.5 text-sm text-muted">Steps left on “Skip” aren&apos;t saved. Two steps on one screen add up.</p>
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
          <div className="mt-5">
            <SubmitButton pendingText="Saving…" disabled={!p.labels.length}>
              Save numbers
            </SubmitButton>
          </div>
        </Card>
      </form>
    </>
  );
}
