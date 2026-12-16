import type { Metadata } from "next";
import { Check, Link2, Sheet, ShieldCheck, Table2 } from "lucide-react";
import { api, can, getMe, getServerConfig, type Integration } from "@/lib/api";
import { Badge, Card, Field, Input, PageHeader, buttonClass } from "@/components/ui";
import { ConfirmSubmit, SubmitButton } from "@/components/client";
import { connectTableauAction } from "../product-actions";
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
  const [{ integrations }, cfg, me] = await Promise.all([api<{ integrations: Integration[] }>("/v1/integrations"), getServerConfig(), getMe()]);
  const admin = can(me.workspace.role, "admin");
  const editor = can(me.workspace.role, "editor");
  const figma = integrations.find((i) => i.adapterId === "figma");
  const tableau = integrations.find((i) => i.adapterId === "tableau");
  const figmaConfigured = cfg.adapters.find((a) => a.id === "figma")?.configured;
  const sheets = integrations.find((i) => i.adapterId === "google-sheets");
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
              {sheets ? (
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
                {sheets
                  ? `Private sheets are read as ${sheets.displayName ?? "your Google account"} · connected ${timeAgo(sheets.createdAt)}. Read-only.`
                  : sheetsConfigured
                    ? "Connect a Google account to read private sheets. Read-only: Loupe never edits them."
                    : "Private sheets need Google sign-in, which isn't set up on this server yet."}
              </li>
            </ul>
          </div>
          {editor && sheetsConfigured && (
            <div className="flex gap-2">
              <a href="/integrations/google-sheets/connect" className={buttonClass(sheets ? "secondary" : "primary", "sm")}>
                {sheets ? "Reconnect" : "Connect Google"}
              </a>
              {admin && sheets && (
                <form action={disconnect}>
                  <input type="hidden" name="id" value={sheets.id} />
                  <ConfirmSubmit message="Disconnect Google? Link-shared sheets keep syncing; private ones stop." variant="ghost" size="sm" label="Disconnect" />
                </form>
              )}
            </div>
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
