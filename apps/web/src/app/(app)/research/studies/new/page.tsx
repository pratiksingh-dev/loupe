import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { api, can, getMe, type ResearchOptions } from "@/lib/api";
import { PageHeader } from "@/components/ui";
import { StudyEditor } from "@/components/study-editor";

export const metadata: Metadata = { title: "New study" };

export default async function NewStudyPage({ searchParams }: { searchParams: Promise<{ flowId?: string }> }) {
  const [me, options, sp] = await Promise.all([getMe(), api<ResearchOptions>("/v1/research/options"), searchParams]);
  if (!can(me.workspace.role, "editor")) redirect("/research");
  const flowId = options.steps.some((s) => s.flowId === sp.flowId) ? sp.flowId! : null;
  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/research" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Research
      </Link>
      <PageHeader title="New study" description="Write it up the way you'd present it: objective, process, the material, then what you found." />
      <StudyEditor
        id={null}
        options={options}
        initial={{
          title: "",
          type: "interviews",
          status: "in_progress",
          objective: null,
          process: null,
          researcherId: me.user.id,
          startDate: null,
          endDate: null,
          featureName: null,
          links: flowId ? [{ flowId, nodeId: null }] : [],
          sources: [],
          findings: [],
          suggestions: [],
          metrics: [],
        }}
      />
    </div>
  );
}
