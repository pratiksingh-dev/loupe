import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Check, FileSpreadsheet, Lock, Sheet, Table2 } from "lucide-react";
import { api, ApiError, can, getMe, type FlowDetail, type Integration, type ServerConfig } from "@/lib/api";
import { ButtonLink, Card, Field, Input } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { importSheetAction, importTableauViewAction, uploadCsvAction } from "../../../product-actions";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Add numbers" };

const SHEET_EXAMPLE = [
  ["Step", "Persona", "Android", "iOS", "Web"],
  ["Loan intro", "", "12,040", "6,100", "3,020"],
  ["PAN details", "", "9,310", "4,420", "2,200"],
  ["PAN details", "Student", "1,210", "640", "300"],
];

const EXAMPLE = `Day,Platform,Step,Users
2026-12-01,Android,Cart,1204
2026-12-01,Android,Address,815
2026-12-01,iOS,Cart,610`;

export default async function ImportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ source?: string }> }) {
  const { id } = await params;
  const asked = (await searchParams).source;
  const source = asked === "tableau" || asked === "csv" ? asked : "sheets";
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
  const google = integrations.find((i) => i.adapterId === "google-sheets");
  const cfg = source === "sheets" ? await api<ServerConfig>("/v1/config", { allowAnonymous: true }).catch(() => null) : null;
  const googleConfigured = !!cfg?.adapters.find((a) => a.id === "google-sheets")?.configured;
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
        Users who reached each step, per day or per month, and per platform if you have it. Next you&apos;ll check the columns and match each step in the data to a
        step of the flow.
      </p>

      <div className="mt-6 inline-flex rounded-xl border border-border bg-surface p-0.5">
        {[
          { id: "sheets", label: "Google Sheets", icon: Sheet },
          { id: "tableau", label: "Tableau view", icon: Table2 },
          { id: "csv", label: "CSV file", icon: FileSpreadsheet },
        ].map((t) => (
          <Link
            key={t.id}
            href={`/flows/${flow.id}/import${t.id === "sheets" ? "" : `?source=${t.id}`}`}
            className={cn("inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-sm", source === t.id ? "bg-surface-2 font-medium" : "text-muted hover:text-fg")}
          >
            <t.icon className="size-4" /> {t.label}
          </Link>
        ))}
      </div>

      {source === "sheets" ? (
        <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_380px]">
          <Card className="p-6">
            <form action={importSheetAction} className="grid gap-4">
              <input type="hidden" name="flowId" value={flow.id} />
              <Field
                label="Link to your Google Sheet"
                htmlFor="link"
                hint="Every tab is read: one tab per month works, and tabs you add later come in on the next sync."
              >
                <Input id="link" name="link" type="url" required placeholder="https://docs.google.com/spreadsheets/d/…" autoFocus />
              </Field>
              <div className="rounded-xl bg-surface-2 p-3 text-xs text-muted">
                {google ? (
                  <span className="flex items-start gap-2">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-success" />
                    Reading as {google.displayName ?? "your Google account"}: private sheets it can open work.
                  </span>
                ) : (
                  <span className="flex items-start gap-2">
                    <Lock className="mt-0.5 size-3.5 shrink-0" />
                    <span>
                      Share the sheet as <b className="text-fg">Anyone with the link → Viewer</b> (Share → General access).
                      {googleConfigured ? (
                        <>
                          {" "}
                          For private sheets,{" "}
                          <Link href="/integrations#google-sheets" className="font-medium text-accent hover:underline">
                            connect a Google account
                          </Link>
                          .
                        </>
                      ) : null}
                    </span>
                  </span>
                )}
              </div>
              <div>
                <SubmitButton pendingText="Reading the sheet…">Continue</SubmitButton>
              </div>
            </form>
          </Card>
          <Card className="p-5 text-sm">
            <h2 className="font-semibold">How to lay out the sheet</h2>
            <ul className="mt-2 grid list-disc gap-1.5 pl-4 text-muted">
              <li>
                One tab per month, named like <b className="text-fg">Nov 2026</b> — or one tab with a date column.
              </li>
              <li>A step column with one row per step, and users per platform in columns (Android, iOS, Web) or a single users column.</li>
              <li>Or one column per step and one row per day.</li>
              <li>Optional: a persona/segment column, and a variant column for A/B tests (control, B…).</li>
              <li>A title row above the header is fine.</li>
            </ul>
            <div className="mt-3 overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-[11px]">
                <tbody>
                  {SHEET_EXAMPLE.map((r, i) => (
                    <tr key={i} className={i === 0 ? "bg-surface-2 font-medium" : "border-t border-border"}>
                      {r.map((c, j) => (
                        <td key={j} className="whitespace-nowrap px-2 py-1">
                          {c}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex gap-1 border-t border-border bg-surface-2 px-2 py-1 text-[10px] text-muted">
                <span className="rounded bg-surface px-1.5 font-medium text-fg">Nov 2026</span>
                <span className="px-1.5">Oct 2026</span>
                <span className="px-1.5">Sep 2026</span>
              </div>
            </div>
          </Card>
        </div>
      ) : source === "csv" ? (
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
