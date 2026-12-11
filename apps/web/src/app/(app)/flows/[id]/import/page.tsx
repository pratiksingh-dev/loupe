import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, FileSpreadsheet, Table2 } from "lucide-react";
import { api, ApiError, can, getMe, type FlowDetail, type Integration } from "@/lib/api";
import { ButtonLink, Card } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { importTableauViewAction, uploadCsvAction } from "../../../product-actions";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Add numbers" };

const EXAMPLE = `Day,Platform,Step,Users
2026-12-01,Android,Cart,1204
2026-12-01,Android,Address,815
2026-12-01,iOS,Cart,610`;

export default async function ImportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ source?: string }> }) {
  const { id } = await params;
  const source = (await searchParams).source === "tableau" ? "tableau" : "csv";
  let flow: FlowDetail;
  try {
    flow = (await api<{ flow: FlowDetail }>(`/v1/flows/${id}`)).flow;
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 400)) notFound();
    throw e;
  }
  const me = await getMe();
  if (!can(me.workspace.role, "editor")) notFound();
  const { integrations } = await api<{ integrations: Integration[] }>("/v1/integrations");
  const tableau = integrations.find((i) => i.adapterId === "tableau");
  let views: { id: string; name: string; group: string | null }[] = [];
  let viewsError: string | null = null;
  if (source === "tableau" && tableau) {
    try {
      views = (await api<{ views: typeof views }>("/v1/tableau/views")).views;
    } catch (e) {
      viewsError = e instanceof ApiError ? e.message : "Couldn't load Tableau views.";
    }
  }
  const groups = new Map<string, typeof views>();
  for (const v of views) groups.set(v.group ?? "Other", [...(groups.get(v.group ?? "Other") ?? []), v]);

  return (
    <>
      <Link href={`/flows/${flow.id}`} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> {flow.name}
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">Add numbers to {flow.name}</h1>
      <p className="mt-1 max-w-2xl text-sm text-muted">
        Users who reached each step, ideally per day and platform. Next you&apos;ll check the columns and match each step in the data to a screen.
      </p>

      <div className="mt-6 inline-flex rounded-xl border border-border bg-surface p-0.5">
        {[
          { id: "csv", label: "CSV file", icon: FileSpreadsheet },
          { id: "tableau", label: "Tableau view", icon: Table2 },
        ].map((t) => (
          <Link
            key={t.id}
            href={`/flows/${flow.id}/import${t.id === "tableau" ? "?source=tableau" : ""}`}
            className={cn("inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-sm", source === t.id ? "bg-surface-2 font-medium" : "text-muted hover:text-fg")}
          >
            <t.icon className="size-4" /> {t.label}
          </Link>
        ))}
      </div>

      {source === "csv" ? (
        <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_360px]">
          <Card className="p-6">
            <form action={uploadCsvAction} className="grid gap-4">
              <input type="hidden" name="flowId" value={flow.id} />
              <label className="flex cursor-pointer flex-col items-center rounded-xl border border-dashed border-border px-6 py-10 text-center hover:border-accent/60">
                <FileSpreadsheet className="size-8 text-muted" />
                <span className="mt-2 text-sm font-medium">Choose a CSV file</span>
                <span className="mt-0.5 text-xs text-muted">Comma, tab or semicolon separated · up to 4 MB</span>
                <input type="file" name="file" accept=".csv,.tsv,.txt,text/csv" required className="mt-4 text-sm" />
              </label>
              <div>
                <SubmitButton pendingText="Reading…">Continue</SubmitButton>
              </div>
            </form>
          </Card>
          <Card className="p-5 text-sm">
            <h2 className="font-semibold">What works</h2>
            <ul className="mt-2 grid list-disc gap-1.5 pl-4 text-muted">
              <li>One row per step (a step column and a users column), like Tableau&apos;s Measure Names / Measure Values export.</li>
              <li>Or one column per step, one row per day.</li>
              <li>Optional: a date column, a platform column (Android, iOS, web) and a segment column (persona, employment type…).</li>
            </ul>
            <pre className="mt-3 overflow-x-auto rounded-lg bg-surface-2 p-3 text-[11px] leading-relaxed">{EXAMPLE}</pre>
          </Card>
        </div>
      ) : !tableau ? (
        <Card className="mt-6 p-6">
          <h2 className="font-semibold">Connect Tableau first</h2>
          <p className="mt-1 text-sm text-muted">An admin adds a Tableau personal access token once, under Integrations.</p>
          <ButtonLink href="/integrations#tableau" className="mt-4">
            Go to integrations
          </ButtonLink>
        </Card>
      ) : (
        <Card className="mt-6 p-6">
          {viewsError ? (
            <p className="text-sm text-danger">{viewsError}</p>
          ) : views.length === 0 ? (
            <p className="text-sm text-muted">This Tableau account can&apos;t see any views.</p>
          ) : (
            <form action={importTableauViewAction} className="grid max-w-xl gap-4">
              <input type="hidden" name="flowId" value={flow.id} />
              <label className="grid gap-1.5">
                <span className="text-[13px] font-medium">View with the funnel</span>
                <select name="view" required className="h-10 rounded-xl border border-border bg-surface px-3 text-sm outline-none focus:border-accent">
                  <option value="">Pick a view…</option>
                  {[...groups.entries()].map(([g, vs]) => (
                    <optgroup key={g} label={g}>
                      {vs.map((v) => (
                        <option key={v.id} value={`${v.id}|${v.group ? `${v.group} / ` : ""}${v.name}`}>
                          {v.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              <p className="text-xs text-muted">Connected to {tableau.displayName}. The view should have one row per step, day and platform, or one column per step.</p>
              <div>
                <SubmitButton pendingText="Downloading…">Continue</SubmitButton>
              </div>
            </form>
          )}
        </Card>
      )}
    </>
  );
}
