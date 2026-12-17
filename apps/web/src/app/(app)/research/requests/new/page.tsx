import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { api, type ResearchOptions } from "@/lib/api";
import { Card, PageHeader } from "@/components/ui";
import { RequestForm } from "@/components/request-form";

export const metadata: Metadata = { title: "Request research" };

export default async function NewRequestPage({ searchParams }: { searchParams: Promise<{ flowId?: string }> }) {
  const [options, sp] = await Promise.all([api<ResearchOptions>("/v1/research/options"), searchParams]);
  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/research/requests" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Requests
      </Link>
      <PageHeader title="Request research" description="Tell the research team what you need to learn and why. They'll plan it and you'll get a note when it's published." />
      <Card className="p-6">
        <RequestForm steps={options.steps} flowId={sp.flowId} />
      </Card>
    </div>
  );
}
