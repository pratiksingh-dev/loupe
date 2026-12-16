import type { Metadata } from "next";
import { Waypoints } from "lucide-react";
import { api, can, getMe, type FlowMetricsSummary, type FlowSummary } from "@/lib/api";
import { ButtonLink, EmptyState, PageHeader } from "@/components/ui";
import { FlowGrid } from "./flow-grid";
import { NewFlowButton } from "./new-flow";

export const metadata: Metadata = { title: "Flows" };

export default async function FlowsPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const [{ flows }, { metrics }, me, sp] = await Promise.all([
    api<{ flows: FlowSummary[] }>("/v1/flows"),
    // Numbers are extra: if they can't load, still show the flows.
    api<{ metrics: Record<string, FlowMetricsSummary> }>("/v1/flows/metrics").catch(() => ({ metrics: {} as Record<string, FlowMetricsSummary> })),
    getMe(),
    searchParams,
  ]);
  const editor = can(me.workspace.role, "editor");
  const areas = [...new Set(flows.map((f) => f.area).filter((a): a is string => !!a))].sort();
  const newFlow = editor && (
    <NewFlowButton
      open={sp.new === "1"}
      areas={areas}
      figmaFlows={flows.filter((f) => !f.built).map((f) => ({ id: f.id, name: f.name, file: f.source.name }))}
    />
  );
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
      {flows.length ? (
        <FlowGrid flows={flows} metrics={metrics} />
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
