import type { Metadata } from "next";
import { Check, ExternalLink, Link2, MessageSquare, Plus, RefreshCw, Sheet, ShieldCheck, Table2, TriangleAlert } from "lucide-react";
import { api, can, getMe, getServerConfig, type FlowSummary, type Integration, type McpConnections, type SheetLink } from "@/lib/api";
import { Badge, Card, Field, Input, PageHeader, buttonClass } from "@/components/ui";
import { ConfirmSubmit, CopyField, SubmitButton } from "@/components/client";
import { connectTableauAction, importSheetAction, removeSheetAction, revokeMcpAction, setAutoSyncAction, syncSheetAction } from "../product-actions";
import { FigmaIcon } from "@/components/icons";
import { disconnect } from "../actions";
import { cn, timeAgo } from "@/lib/utils";

export const metadata: Metadata = { title: "Integrations" };

const SOON = [
  { name: "Amplitude", kind: "Product analytics", color: "#1E61F0" },
  { name: "Mixpanel", kind: "Product analytics", color: "#7856FF" },
  { name: "Google Analytics 4", kind: "Web analytics", color: "#F9AB00" },
  { name: "PostHog", kind: "Product analytics", color: "#F54E00" },
  { name: "Statsig", kind: "A/B experiments", color: "#194BFB" },
  { name: "Optimizely", kind: "A/B experiments", color: "#0037FF" },
];

export default async function IntegrationsPage() {
  const [{ integrations }, cfg, me, { sheets }, { flows }, mcp] = await Promise.all([
    api<{ integrations: Integration[] }>("/v1/integrations"),
    getServerConfig(),
    getMe(),
    api<{ sheets: SheetLink[] }>("/v1/sheets").catch(() => ({ sheets: [] as SheetLink[] })),
    api<{ flows: FlowSummary[] }>("/v1/flows").catch(() => ({ flows: [] as FlowSummary[] })),
    api<McpConnections>("/v1/mcp/connections").catch(() => null),
  ]);
  const back = "/integrations#google-sheets";
  const sheetUrl = (ref: string | null) => (ref ? `https://docs.google.com/spreadsheets/d/${ref}` : null);
  const admin = can(me.workspace.role, "admin");
  const editor = can(me.workspace.role, "editor");
  const figma = integrations.find((i) => i.adapterId === "figma");
  const tableau = integrations.find((i) => i.adapterId === "tableau");
  const figmaConfigured = cfg.adapters.find((a) => a.id === "figma")?.configured;
  const google = integrations.find((i) => i.adapterId === "google-sheets");
  const sheetsConfigured = cfg.adapters.find((a) => a.id === "google-sheets")?.configured;

  return (
    <>
      <PageHeader title="Integrations" description="Connect the tools where your designs and numbers live." />

      <h2 className="mb-3 text-sm font-semibold text-muted">Design</h2>
      <Card className="p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-surface-2">
            <FigmaIcon className="h-6" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="font-semibold">Figma</h3>
              {figma && (
                <Badge tone="success">
                  <Check className="size-3" /> Connected
                </Badge>
              )}
            </div>
            <p className="mt-0.5 text-sm text-muted">
              {figma
                ? `As ${figma.displayName ?? "your Figma account"} · connected ${timeAgo(figma.createdAt)}`
                : figmaConfigured
                  ? "Import files and map their prototype flows."
                  : "Not available yet — Figma isn't set up on this server."}
            </p>
            <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted">
              <ShieldCheck className="size-3.5" /> Read-only access. Loupe never edits your files.
            </p>
            <p className="mt-1.5 text-xs text-muted">
              Or skip the connection: send screens straight from Figma with the{" "}
              <a href="/files#plugin" className="font-medium text-accent hover:underline">
                Loupe plugin
              </a>
              .
            </p>
          </div>
          <div className="flex gap-2">
            {!editor ? (
              <span className="text-xs text-muted">Ask an editor to connect Figma</span>
            ) : figma ? (
              <>
                <a href="/integrations/figma/connect" className={buttonClass("secondary", "sm")}>
                  Reconnect
                </a>
                {admin && (
                  <form action={disconnect}>
                    <input type="hidden" name="id" value={figma.id} />
                    <ConfirmSubmit message="Disconnect Figma? Imported files stay, but they can't re-sync until you reconnect." variant="ghost" size="sm" label="Disconnect" />
                  </form>
                )}
              </>
            ) : (
              <a
                href="/integrations/figma/connect"
                aria-disabled={!figmaConfigured}
                className={cn(buttonClass("primary"), !figmaConfigured && "pointer-events-none opacity-50")}
              >
                Connect Figma
              </a>
            )}
          </div>
        </div>
      </Card>

      <h2 className="mb-3 mt-10 text-sm font-semibold text-muted">Funnel numbers</h2>
      <Card className="scroll-mt-20 p-5" id="google-sheets">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#0F9D58]/10 text-[#0F9D58]">
            <Sheet className="size-6" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="font-semibold">Google Sheets</h3>
              {google ? (
                <Badge tone="success">
                  <Check className="size-3" /> Connected
                </Badge>
              ) : (
                <Badge>Works without connecting</Badge>
              )}
            </div>
            <p className="mt-0.5 text-sm text-muted">
              Keep your funnel in a sheet (one tab per month works well) and Loupe syncs it every 6 hours. On a flow, choose Add numbers → Google Sheets.
            </p>
            <ul className="mt-2 grid gap-1 text-xs text-muted">
              <li className="flex items-center gap-1.5">
                <Link2 className="size-3.5" /> Sheets shared as <b className="font-medium text-fg">Anyone with the link → Viewer</b> work right away.
              </li>
              <li className="flex items-center gap-1.5">
                <ShieldCheck className="size-3.5" />
                {google
                  ? `Private sheets are read as ${google.displayName ?? "your Google account"} · connected ${timeAgo(google.createdAt)}. Read-only.`
                  : sheetsConfigured
                    ? "Connect a Google account to read private sheets. Read-only: Loupe never edits them."
                    : "Private sheets need Google sign-in, which isn't set up on this server yet."}
              </li>
            </ul>
          </div>
          {editor && sheetsConfigured && (
            <div className="flex gap-2">
              <a href="/integrations/google-sheets/connect" className={buttonClass(google ? "secondary" : "primary", "sm")}>
                {google ? "Reconnect" : "Connect Google"}
              </a>
              {admin && google && (
                <form action={disconnect}>
                  <input type="hidden" name="id" value={google.id} />
                  <ConfirmSubmit message="Disconnect Google? Link-shared sheets keep syncing; private ones stop." variant="ghost" size="sm" label="Disconnect" />
                </form>
              )}
            </div>
          )}
        </div>

        <div className="mt-5 border-t border-border pt-4 sm:ml-16">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="text-sm font-semibold">Your sheets</h4>
            <span className="text-xs text-muted">
              {sheets.length} {sheets.length === 1 ? "sheet" : "sheets"} feeding {new Set(sheets.map((x) => x.flowId)).size}{" "}
              {new Set(sheets.map((x) => x.flowId)).size === 1 ? "flow" : "flows"}
            </span>
          </div>
          {sheets.length === 0 ? (
            <p className="mt-2 text-sm text-muted">No sheets yet. Add one below and pick the flow its numbers belong to.</p>
          ) : (
            <ul className="mt-3 divide-y divide-border rounded-xl border border-border">
              {sheets.map((x) => (
                <li key={x.id} className="flex flex-col gap-3 p-3 lg:flex-row lg:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                      {sheetUrl(x.sourceRef) ? (
                        <a href={sheetUrl(x.sourceRef)!} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium hover:underline">
                          {x.sourceName ?? "Google Sheet"} <ExternalLink className="size-3 text-muted" />
                        </a>
                      ) : (
                        <span className="font-medium">{x.sourceName ?? "Google Sheet"}</span>
                      )}
                      <span className="text-muted">→</span>
                      <a href={`/flows/${x.flowId}`} className="font-medium text-accent hover:underline">
                        {x.flowName}
                      </a>
                      {x.flowArchived && <Badge>Archived flow</Badge>}
                    </div>
                    <p className="mt-0.5 text-xs text-muted">
                      {x.tabs !== null && `${x.tabs} ${x.tabs === 1 ? "tab" : "tabs"} · `}
                      {x.appliedAt ? `synced ${timeAgo(x.appliedAt)}` : "not synced yet"}
                      {" · "}
                      {x.flowArchived ? "paused while the flow is archived" : x.autoSync ? "auto-sync every 6 hours" : "auto-sync off"}
                    </p>
                    {x.lastSyncError && (
                      <p className="mt-1 flex items-start gap-1.5 text-xs text-danger">
                        <TriangleAlert className="mt-px size-3.5 shrink-0" /> Last sync failed: {x.lastSyncError}
                      </p>
                    )}
                  </div>
                  {editor && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <form action={syncSheetAction}>
                        <input type="hidden" name="flowId" value={x.flowId} />
                        <input type="hidden" name="importId" value={x.id} />
                        <input type="hidden" name="back" value={back} />
                        <SubmitButton variant="secondary" size="sm" pendingText="Syncing…">
                          <RefreshCw className="size-3.5" /> Sync now
                        </SubmitButton>
                      </form>
                      <form action={setAutoSyncAction}>
                        <input type="hidden" name="flowId" value={x.flowId} />
                        <input type="hidden" name="importId" value={x.id} />
                        <input type="hidden" name="back" value={back} />
                        <input type="hidden" name="autoSync" value={x.autoSync ? "0" : "1"} />
                        <SubmitButton variant="ghost" size="sm">
                          {x.autoSync ? "Pause auto-sync" : "Turn on auto-sync"}
                        </SubmitButton>
                      </form>
                      {sheetUrl(x.sourceRef) && (
                        <form action={importSheetAction}>
                          <input type="hidden" name="flowId" value={x.flowId} />
                          <input type="hidden" name="link" value={sheetUrl(x.sourceRef)!} />
                          <input type="hidden" name="back" value={back} />
                          <SubmitButton variant="ghost" size="sm" pendingText="Reading…">
                            Change mapping
                          </SubmitButton>
                        </form>
                      )}
                      <form action={removeSheetAction}>
                        <input type="hidden" name="importId" value={x.id} />
                        <input type="hidden" name="back" value={back} />
                        <ConfirmSubmit
                          message={`Stop syncing ${x.sourceName ?? "this sheet"} into ${x.flowName}? Numbers already brought in stay on the flow.`}
                          variant="ghost"
                          size="sm"
                          label={<span className="text-danger">Remove</span>}
                        />
                      </form>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}

          {editor && (
            <details className="mt-4" open={sheets.length === 0}>
              <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-medium text-accent">
                <Plus className="size-4" /> Add a sheet
              </summary>
              {flows.length === 0 ? (
                <p className="mt-3 text-sm text-muted">
                  Create a flow first: its steps are what the sheet&apos;s rows are matched to.{" "}
                  <a href="/flows?new=1" className="font-medium text-accent hover:underline">
                    New flow
                  </a>
                </p>
              ) : (
                <form action={importSheetAction} className="mt-3 grid max-w-3xl gap-3 sm:grid-cols-[1fr_240px_auto] sm:items-end">
                  <input type="hidden" name="back" value={back} />
                  <Field label="Link to the Google Sheet" htmlFor="sheet-link">
                    <Input id="sheet-link" name="link" type="url" required placeholder="https://docs.google.com/spreadsheets/d/…" />
                  </Field>
                  <Field label="Numbers for the flow" htmlFor="sheet-flow">
                    <select id="sheet-flow" name="flowId" required defaultValue="" className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm">
                      <option value="" disabled>
                        Pick a flow…
                      </option>
                      {flows.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.area ? `${f.area} · ` : ""}
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <SubmitButton pendingText="Reading…">Continue</SubmitButton>
                  <p className="text-xs text-muted sm:col-span-3">
                    Next you&apos;ll pick the tabs and columns and match each row to a step of the flow. One sheet can feed several flows: add it again and pick another flow.
                  </p>
                </form>
              )}
            </details>
          )}
        </div>
      </Card>

      <Card className="mt-3 scroll-mt-20 p-5" id="tableau">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#1F457E]/10 text-[#1F457E] dark:text-[#7ea7e6]">
            <Table2 className="size-6" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="font-semibold">Tableau</h3>
              {tableau && (
                <Badge tone="success">
                  <Check className="size-3" /> Connected
                </Badge>
              )}
            </div>
            <p className="mt-0.5 text-sm text-muted">
              {tableau
                ? `${tableau.displayName ?? "Tableau"} · connected ${timeAgo(tableau.createdAt)}. On a flow, choose Add numbers → Tableau view.`
                : "Pull funnel numbers per step, day and platform from a Tableau view. Or upload a CSV from any tool — no connection needed."}
            </p>
            <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted">
              <ShieldCheck className="size-3.5" /> Read-only: Loupe signs in, lists views and downloads view data. The token is stored encrypted.
            </p>
            {admin && (
              <details className="mt-4" open={!tableau}>
                <summary className="cursor-pointer text-sm font-medium text-accent">{tableau ? "Change connection" : "Connect with a personal access token"}</summary>
                <form action={connectTableauAction} className="mt-3 grid max-w-2xl gap-3 sm:grid-cols-2">
                  <Field label="Server URL" htmlFor="serverUrl" hint="e.g. https://prod-apsoutheast-a.online.tableau.com">
                    <Input id="serverUrl" name="serverUrl" type="url" required placeholder="https://…online.tableau.com" />
                  </Field>
                  <Field label="Site" htmlFor="site" hint="The name after /site/ in Tableau links. Empty for Default.">
                    <Input id="site" name="site" placeholder="mycompany" />
                  </Field>
                  <Field label="Token name" htmlFor="tokenName" hint="Tableau: your avatar → My Account Settings → Personal Access Tokens.">
                    <Input id="tokenName" name="tokenName" required autoComplete="off" />
                  </Field>
                  <Field label="Token secret" htmlFor="tokenSecret">
                    <Input id="tokenSecret" name="tokenSecret" type="password" required autoComplete="off" />
                  </Field>
                  <div className="sm:col-span-2">
                    <SubmitButton pendingText="Testing…">Test and connect</SubmitButton>
                  </div>
                </form>
              </details>
            )}
          </div>
          {admin && tableau && (
            <form action={disconnect}>
              <input type="hidden" name="id" value={tableau.id} />
              <ConfirmSubmit message="Disconnect Tableau? Numbers already imported stay." variant="ghost" size="sm" label="Disconnect" />
            </form>
          )}
        </div>
      </Card>

      <h2 className="mb-3 mt-10 text-sm font-semibold text-muted">AI assistants</h2>
      <Card className="scroll-mt-20 p-5" id="claude">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#D97757]/10 text-[#D97757]">
            <MessageSquare className="size-6" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="font-semibold">Claude</h3>
              {!!mcp?.connections.length && (
                <Badge tone="success">
                  <Check className="size-3" /> Connected
                </Badge>
              )}
            </div>
            <p className="mt-0.5 text-sm text-muted">
              Add Loupe to your own Claude and ask about your flows: &ldquo;Where do people drop off in the loan flow on Android?&rdquo;, &ldquo;Did last month&rsquo;s change to the OTP screen help?&rdquo;
            </p>
            <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted">
              <ShieldCheck className="size-3.5" /> Read-only: Claude can see flows, numbers, tests, ideas and research in the workspace you pick. It can&apos;t change anything.
            </p>
            {mcp && (
              <details className="mt-4" open={!mcp.connections.length}>
                <summary className="cursor-pointer text-sm font-medium text-accent">How to connect</summary>
                <ol className="mt-3 max-w-2xl list-decimal space-y-2 pl-5 text-sm">
                  <li>
                    In Claude, open <span className="font-medium">Settings → Connectors</span> and choose <span className="font-medium">Add custom connector</span>.
                  </li>
                  <li>
                    Name it <span className="font-medium">Loupe</span> and paste this URL:
                    <div className="mt-2 max-w-md">
                      <CopyField value={mcp.url} label="Connector URL" />
                    </div>
                  </li>
                  <li>Click Connect, sign in to Loupe if asked, pick the workspace and Allow.</li>
                  <li>In a chat, turn Loupe on from the tools menu and ask away.</li>
                </ol>
                <p className="mt-3 text-xs text-muted">
                  Works in Claude on the web, desktop and mobile, and in any app that supports remote MCP servers. On Team and Enterprise plans an owner may need to add the connector for the organization first.
                </p>
              </details>
            )}
            {!!mcp?.connections.length && (
              <ul className="mt-4 divide-y divide-border rounded-xl border border-border">
                {mcp.connections.map((c) => (
                  <li key={c.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">
                        {c.app} <span className="font-normal text-muted">· {c.workspace}</span>
                      </div>
                      <div className="text-xs text-muted">
                        Connected {timeAgo(c.createdAt)}
                        {c.lastUsedAt ? ` · last used ${timeAgo(c.lastUsedAt)}` : " · not used yet"}
                      </div>
                    </div>
                    <form action={revokeMcpAction}>
                      <input type="hidden" name="id" value={c.id} />
                      <ConfirmSubmit message={`Disconnect ${c.app}? It will stop seeing this workspace.`} variant="ghost" size="sm" label="Disconnect" />
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Card>

      <h2 className="mb-3 mt-10 text-sm font-semibold text-muted">Analytics & experiments</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {SOON.map((t) => (
          <Card key={t.name} className="flex items-center gap-3 p-4">
            <span
              className="flex size-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white"
              style={{ background: t.color }}
              aria-hidden
            >
              {t.name[0]}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{t.name}</div>
              <div className="text-xs text-muted">{t.kind}</div>
            </div>
            <Badge>Soon</Badge>
          </Card>
        ))}
      </div>
    </>
  );
}
