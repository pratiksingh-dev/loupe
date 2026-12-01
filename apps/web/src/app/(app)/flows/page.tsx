import type { Metadata } from "next";
import { Waypoints } from "lucide-react";
import { api, type FlowSummary } from "@/lib/api";
import { ButtonLink, EmptyState, PageHeader } from "@/components/ui";
import { FlowGrid } from "./flow-grid";

export const metadata: Metadata = { title: "Flows" };

export default async function FlowsPage() {
  const { flows } = await api<{ flows: FlowSummary[] }>("/v1/flows");
  return (
    <>
      <PageHeader
        title="Flows"
        description="Every prototype flow across your imported files."
        actions={
          <ButtonLink href="/files" variant="secondary">
            Import a file
          </ButtonLink>
        }
      />
      {flows.length ? (
        <FlowGrid flows={flows} />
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
