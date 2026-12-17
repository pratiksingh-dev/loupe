import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { api, ApiError, can, getMe, type ResearchOptions, type Study } from "@/lib/api";
import { PageHeader } from "@/components/ui";
import { StudyEditor } from "@/components/study-editor";

export const metadata: Metadata = { title: "Edit study" };

export default async function EditStudyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await getMe();
  if (!can(me.workspace.role, "editor")) redirect(`/research/studies/${id}`);
  let study: Study;
  try {
    study = (await api<{ study: Study }>(`/v1/studies/${id}`)).study;
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 400)) notFound();
    throw e;
  }
  const options = await api<ResearchOptions>("/v1/research/options");
  return (
    <div className="mx-auto max-w-4xl">
      <Link href={`/research/studies/${id}`} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Back to the study
      </Link>
      <PageHeader title="Edit study" description={study.request ? `Requested: “${study.request.question}”` : undefined} />
      <StudyEditor id={id} options={options} initial={study} />
    </div>
  );
}
