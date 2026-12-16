import type { Metadata } from "next";
import Link from "next/link";
import { Archive, ArrowLeft, Waypoints } from "lucide-react";
import { api, can, getMe, type FigmaScreen, type FlowMetricsSummary, type FlowSummary } from "@/lib/api";
import { ButtonLink, EmptyState, PageHeader } from "@/components/ui";
import { FlowGrid } from "./flow-grid";
import { NewFlowButton } from "./new-flow";

export const metadata: Metadata = { title: "Flows" };

export default async function FlowsPage({ searchParams }: { searchParams: Promise<{ new?: string; archived?: string }> }) {
  const sp = await searchParams;
  const archived = sp.archived === "1";
  const [{ flows, archivedCount }, { metrics }, me, { screens }] = await Promise.all([
    api<{ flows: FlowSummary[]; archivedCount?: number }>(archived ? "/v1/flows?archived=1" : "/v1/flows"),
    // Numbers are extra: if they can't load, still show the flows.
    api<{ metrics: Record<string, FlowMetricsSummary> }>("/v1/flows/metrics").catch(() => ({ metrics: {} as Record<string, FlowMetricsSummary> })),
    getMe(),
    // Every imported Figma frame, for "Pick Figma screens".
    api<{ screens: FigmaScreen[] }>("/v1/figma-screens").catch(() => ({ screens: [] as FigmaScreen[] })),
  ]);
  const editor = can(me.workspace.role, "editor");
  const areas = [...new Set(flows.map((f) => f.area).filter((a): a is string => !!a))].sort();
  const newFlow = editor && (
    <NewFlowButton
      open={sp.new === "1"}
      areas={areas}
      figmaFlows={flows.filter((f) => !f.built).map((f) => ({ id: f.id, name: f.name, file: f.source.name }))}
      screens={screens}
    />
  );
  if (archived) {
    return (
      <>
        <Link href="/flows" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
          <ArrowLeft className="size-4" /> All flows
        </Link>
        <PageHeader title="Archived flows" description="Hidden from Flows and Home, with everything kept. Open one to restore or delete it." />
        {flows.length ? (
          <FlowGrid flows={flows} metrics={metrics} />
        ) : (
          <EmptyState icon={<Archive className="size-6" />} title="Nothing archived" description="Archive a flow from its ⋯ menu to tidy up without losing anything." />
        )}
      </>
    );
  }
  return (
    <>
      <PageHeader
        title="Flows"
        description="Every flow is a funnel. Build one from your production journey, or bring it in from a Figma prototype, then add its numbers."
        actions={
          <>
            <ButtonLink href="/files" variant="secondary">
              Import from Figma
            </ButtonLink>
            {newFlow}
          </>
        }
      />
      {(archivedCount ?? 0) > 0 && (
        <div className="-mt-2 mb-4 flex justify-end">
          <Link href="/flows?archived=1" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
            <Archive className="size-4" /> Archived ({archivedCount})
          </Link>
        </div>
      )}
      {flows.length ? (
        <FlowGrid flows={flows} metrics={metrics} />
      ) : (archivedCount ?? 0) > 0 ? (
        <EmptyState icon={<Waypoints className="size-6" />} title="No active flows" description="All your flows are archived." action={newFlow || undefined} />
      ) : (
        <EmptyState
          icon={<Waypoints className="size-6" />}
          title="No flows yet"
          description="A flow is a journey you track as a funnel, such as sign up or KYC. List its steps, or import a Figma file with prototype flows. Then bring in its numbers from Google Sheets, Tableau or a CSV."
          action={newFlow || <ButtonLink href="/files">Import a file</ButtonLink>}
        />
      )}
    </>
  );
}
