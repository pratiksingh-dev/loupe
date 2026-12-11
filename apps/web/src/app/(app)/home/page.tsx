import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BarChart3, Check, FileDown, Plug, Sparkles } from "lucide-react";
import { api, can, getMe, type FlowMetricsSummary, type FlowSummary } from "@/lib/api";
import { Badge, ButtonLink, Card } from "@/components/ui";
import { FlowCard } from "@/components/flow-card";
import { SubmitButton } from "@/components/client";
import { addDemoAction } from "../product-actions";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Home" };

export default async function HomePage() {
  const me = await getMe();
  const [{ flows }, { metrics }] = await Promise.all([
    api<{ flows: FlowSummary[] }>("/v1/flows"),
    // Numbers are extra: if they can't load, still show the flows.
    api<{ metrics: Record<string, FlowMetricsSummary> }>("/v1/flows/metrics").catch(() => ({ metrics: {} as Record<string, FlowMetricsSummary> })),
  ]);
  const hasNumbers = Object.keys(metrics).length > 0;
  const editor = can(me.workspace.role, "editor");
  const first = me.user.name.split(" ")[0];
  const o = me.overview;

  const steps = [
    {
      done: o.figmaConnected,
      icon: Plug,
      title: "Connect Figma",
      body: "Loupe reads your files (read-only) to map prototype flows.",
      href: "/integrations",
      cta: "Connect",
    },
    {
      done: o.files > 0,
      icon: FileDown,
      title: "Import your first file",
      body: "Paste a Figma link. Flows come from its prototype starting points.",
      href: "/files",
      cta: "Import",
    },
    {
      done: hasNumbers,
      soon: false,
      icon: BarChart3,
      title: "Add funnel numbers",
      body: "Upload a CSV or connect Tableau — see where people leave on every screen.",
      href: flows[0] ? `/flows/${flows[0].id}/import` : "/integrations#tableau",
      cta: "Add numbers",
    },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const setupDone = (o.figmaConnected && o.files > 0) || (o.files > 0 && hasNumbers);

  return (
    <>
      <div className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight">Welcome{o.files ? " back" : ""}, {first}</h1>
        <p className="mt-1 text-sm text-muted">
          {setupDone ? `${o.flows} flow${o.flows === 1 ? "" : "s"} across ${o.files} file${o.files === 1 ? "" : "s"}.` : "Let's get your first flow into Loupe."}
        </p>
      </div>

      {!setupDone && (
        <Card className="mb-10 p-6">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="font-semibold">Get set up</h2>
              <p className="text-sm text-muted">{doneCount} of 3 done</p>
            </div>
            <div className="h-2 w-32 overflow-hidden rounded-full bg-surface-2" aria-hidden>
              <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${(doneCount / 3) * 100}%` }} />
            </div>
          </div>
          <ol className="mt-5 grid gap-3 md:grid-cols-3">
            {steps.map((s, i) => {
              const nextUp = !s.done && steps.slice(0, i).every((p) => p.done);
              return (
                <li
                  key={s.title}
                  className={cn(
                    "flex flex-col rounded-xl border p-4 transition",
                    nextUp ? "border-accent/50 bg-accent-soft/40" : "border-border",
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={cn(
                        "flex size-9 items-center justify-center rounded-xl",
                        s.done ? "bg-success-soft text-success" : "bg-surface-2 text-muted",
                      )}
                    >
                      {s.done ? <Check className="size-5" /> : <s.icon className="size-[18px]" />}
                    </span>
                    {s.done && <Badge tone="success">Done</Badge>}
                  </div>
                  <h3 className={cn("mt-3 font-medium", s.done && "text-muted line-through decoration-1")}>{s.title}</h3>
                  <p className="mt-1 flex-1 text-sm text-muted">{s.body}</p>
                  {!s.done && (
                    <ButtonLink href={s.href} variant={nextUp ? "primary" : "secondary"} size="sm" className="mt-4 self-start">
                      {s.cta} <ArrowRight className="size-3.5" />
                    </ButtonLink>
                  )}
                </li>
              );
            })}
          </ol>
          {editor && flows.length === 0 && (
            <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-border pt-5">
              <Sparkles className="size-4 text-accent" />
              <span className="text-sm text-muted">Want to look around first?</span>
              <form action={addDemoAction}>
                <SubmitButton variant="secondary" size="sm" pendingText="Adding…">
                  Add a sample app with 60 days of numbers
                </SubmitButton>
              </form>
            </div>
          )}
        </Card>
      )}

      {flows.length > 0 && (
        <section>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">Recent flows</h2>
            <Link href="/flows" className="text-sm font-medium text-accent hover:underline">
              View all
            </Link>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {flows.slice(0, 6).map((f) => (
              <FlowCard key={f.id} flow={f} metrics={metrics[f.id]} />
            ))}
          </div>
        </section>
      )}

      {setupDone && !hasNumbers && flows.length > 0 && (
        <Card className="mt-10 flex flex-col items-start gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <span className="flex size-11 items-center justify-center rounded-2xl bg-accent-soft text-accent">
              <BarChart3 className="size-5" />
            </span>
            <div>
              <h2 className="font-semibold">Next: put real numbers on these flows</h2>
              <p className="text-sm text-muted">Upload a CSV or pick a Tableau view — conversion and drop-off on every screen.</p>
            </div>
          </div>
          <ButtonLink href={`/flows/${flows[0]!.id}/import`} variant="secondary">
            Add numbers
          </ButtonLink>
        </Card>
      )}
    </>
  );
}
