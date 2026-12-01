import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, BarChart3, CornerDownRight, ExternalLink, RefreshCw } from "lucide-react";
import { api, ApiError, type FlowDetail } from "@/lib/api";
import { Badge, ButtonLink, Card, ScreenThumb, buttonClass } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { resyncFile } from "../../actions";
import { timeAgo } from "@/lib/utils";

export const metadata: Metadata = { title: "Flow" };

export default async function FlowPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let flow: FlowDetail;
  try {
    flow = (await api<{ flow: FlowDetail }>(`/v1/flows/${id}`)).flow;
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 400)) notFound();
    throw e;
  }

  const nameOf = new Map(flow.steps.map((s) => [s.id, s.name]));
  const mainLinks = new Set(flow.mainPath.slice(1).map((s, i) => `${flow.mainPath[i]!.id}>${s.id}`));
  const otherPaths = flow.edges.filter((e) => !mainLinks.has(`${e.from}>${e.to}`));

  return (
    <>
      <Link href="/flows" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> All flows
      </Link>

      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{flow.name}</h1>
          <p className="mt-1 text-sm text-muted">
            {flow.source.name} · {flow.screens} screens · synced {timeAgo(flow.source.lastSyncedAt)}
          </p>
        </div>
        <div className="flex gap-2">
          <a
            href={`https://www.figma.com/design/${flow.source.externalKey}`}
            target="_blank"
            rel="noreferrer"
            className={buttonClass("secondary")}
          >
            <ExternalLink className="size-4" /> Open in Figma
          </a>
          <form action={resyncFile}>
            <input type="hidden" name="id" value={flow.source.id} />
            <input type="hidden" name="back" value={`/flows/${flow.id}`} />
            <SubmitButton variant="secondary" pendingText="Syncing…">
              <RefreshCw className="size-4" /> Re-sync
            </SubmitButton>
          </form>
        </div>
      </div>

      {/* The journey */}
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <h2 className="text-sm font-semibold">Main path</h2>
          <Badge>{flow.mainPath.length} of {flow.screens} screens</Badge>
        </div>
        <ol className="flex gap-3 overflow-x-auto p-5" aria-label="Screens in order">
          {flow.mainPath.map((step, i) => (
            <li key={step.id} className="flex shrink-0 items-center gap-3">
              <figure className="w-52">
                <ScreenThumb name={step.name} src={step.thumbnailUrl} className="h-80 w-52" />
                <figcaption className="mt-2.5 flex items-center gap-2">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent">
                    {i + 1}
                  </span>
                  <span className="truncate text-sm font-medium" title={step.name}>
                    {step.name}
                  </span>
                </figcaption>
                <div className="mt-2 rounded-lg border border-dashed border-border px-2.5 py-1.5 text-[11px] text-muted">
                  Conversion · <span className="italic">needs analytics</span>
                </div>
              </figure>
              {i < flow.mainPath.length - 1 && <ArrowRight className="mb-16 size-5 shrink-0 text-muted" />}
            </li>
          ))}
        </ol>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_360px]">
        <Card className="p-5">
          <h2 className="text-sm font-semibold">Other paths</h2>
          <p className="mt-0.5 text-xs text-muted">Back buttons, side sheets and branches found in the prototype.</p>
          {flow.sideScreens.length > 0 && (
            <div className="mt-4 flex gap-3 overflow-x-auto pb-1">
              {flow.sideScreens.map((s) => (
                <figure key={s.id} className="w-24 shrink-0">
                  <ScreenThumb name={s.name} src={s.thumbnailUrl} className="h-36 w-24" />
                  <figcaption className="mt-1 truncate text-xs" title={s.name}>
                    {s.name}
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
          {otherPaths.length ? (
            <ul className="mt-4 grid gap-2">
              {otherPaths.map((e, i) => (
                <li key={i} className="flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm">
                  <CornerDownRight className="size-4 shrink-0 text-muted" />
                  <span className="truncate">{nameOf.get(e.from) ?? "?"}</span>
                  <ArrowRight className="size-3.5 shrink-0 text-muted" />
                  <span className="truncate">{nameOf.get(e.to) ?? "?"}</span>
                  {e.trigger && <Badge className="ml-auto">{e.trigger.replace("ON_", "").toLowerCase()}</Badge>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-muted">This flow is a straight line — no branches.</p>
          )}
        </Card>

        <Card className="relative overflow-hidden p-5">
          <div className="pointer-events-none absolute -right-16 -top-16 size-48 rounded-full bg-accent/15 blur-2xl" />
          <span className="flex size-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <BarChart3 className="size-5" />
          </span>
          <h2 className="mt-3 font-semibold">See where users drop off</h2>
          <p className="mt-1 text-sm text-muted">
            Connect your analytics and Loupe will show conversion between each of these screens — and which design changes moved the needle.
          </p>
          <ButtonLink href="/integrations" variant="secondary" size="sm" className="mt-4">
            View integrations
          </ButtonLink>
        </Card>
      </div>
    </>
  );
}
