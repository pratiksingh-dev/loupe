import type { Metadata } from "next";
import { Waypoints } from "lucide-react";
import { api, type FlowMetricsSummary, type FlowSummary } from "@/lib/api";
import { ButtonLink, EmptyState, PageHeader } from "@/components/ui";
import { FlowGrid } from "./flow-grid";

export const metadata: Metadata = { title: "Flows" };

export default async function FlowsPage() {
  const [{ flows }, { metrics }] = await Promise.all([
    api<{ flows: FlowSummary[] }>("/v1/flows"),
    // Numbers are extra: if they can't load, still show the flows.
    api<{ metrics: Record<string, FlowMetricsSummary> }>("/v1/flows/metrics").catch(() => ({ metrics: {} as Record<string, FlowMetricsSummary> })),
  ]);
  return (
    <>
      <PageHeader
        title="Flows"
        description="Every prototype flow across your imported files, with its numbers."
        actions={
          <ButtonLink href="/files" variant="secondary">
            Import a file
          </ButtonLink>
        }
      />
      {flows.length ? (
        <FlowGrid flows={flows} metrics={metrics} />
      ) : (
        <EmptyState
          icon={<Waypoints className="size-6" />}
          title="No flows yet"
          description="Import a Figma file that has a prototype flow starting point, and its journeys will show up here."
          action={<ButtonLink href="/files">Import a file</ButtonLink>}
        />
      )}
    </>
  );
}
