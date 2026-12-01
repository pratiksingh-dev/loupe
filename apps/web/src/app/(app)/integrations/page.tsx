import type { Metadata } from "next";
import { Check, ShieldCheck } from "lucide-react";
import { api, getServerConfig, type Integration } from "@/lib/api";
import { Badge, Card, PageHeader, buttonClass } from "@/components/ui";
import { ConfirmSubmit } from "@/components/client";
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
  const [{ integrations }, cfg] = await Promise.all([api<{ integrations: Integration[] }>("/v1/integrations"), getServerConfig()]);
  const figma = integrations.find((i) => i.adapterId === "figma");
  const figmaConfigured = cfg.adapters.find((a) => a.id === "figma")?.configured;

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
            {figma ? (
              <>
                <a href="/integrations/figma/connect" className={buttonClass("secondary", "sm")}>
                  Reconnect
                </a>
                <form action={disconnect}>
                  <input type="hidden" name="id" value={figma.id} />
                  <ConfirmSubmit message="Disconnect Figma? Imported files stay, but they can't re-sync until you reconnect." variant="ghost" size="sm" label="Disconnect" />
                </form>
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
