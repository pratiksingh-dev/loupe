import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen, FileSearch, Lightbulb, Paperclip, Plus, Route, Search } from "lucide-react";
import { api, can, getMe, type ResearchOptions, type ResearchRequest, type StudySummary } from "@/lib/api";
import { ButtonLink, Card, EmptyState, PageHeader } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { fmtRange, ResearchTabs, STUDY_TYPES, StudyStatusBadge, StudyTypeBadge } from "@/components/research";
import { addSampleResearchAction } from "./actions";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Research" };

type Search = { type?: string; status?: string; flowId?: string; q?: string };

export default async function ResearchLibrary({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const type = STUDY_TYPES.some((t) => t.id === sp.type) ? sp.type : undefined;
  const status = ["planned", "in_progress", "published"].includes(sp.status ?? "") ? sp.status : undefined;
  const qs = new URLSearchParams({ ...(type ? { type } : {}), ...(status ? { status } : {}), ...(sp.flowId ? { flowId: sp.flowId } : {}), ...(sp.q ? { q: sp.q } : {}) });
  const [{ studies }, { studies: all }, { requests }, options, me] = await Promise.all([
    api<{ studies: StudySummary[] }>(`/v1/studies?${qs}`),
    api<{ studies: StudySummary[] }>("/v1/studies"),
    api<{ requests: ResearchRequest[] }>("/v1/research/requests"),
    api<ResearchOptions>("/v1/research/options"),
    getMe(),
  ]);
  const editor = can(me.workspace.role, "editor");
  const openRequests = requests.filter((r) => r.status === "new" || r.status === "planned" || r.status === "in_progress").length;
  const flows = [...new Map(options.steps.map((s) => [s.flowId, s.flowName])).entries()];
  const countOf = (t: string) => all.filter((s) => s.type === t).length;
  const href = (over: Partial<Search>) => {
    const next = new URLSearchParams(qs);
    for (const [k, v] of Object.entries(over)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    return `/research${next.size ? `?${next}` : ""}`;
  };
  const filtered = !!(type || status || sp.flowId || sp.q);

  return (
    <>
      <PageHeader
        title="Research"
        description="Every study in one place — what we set out to learn, how, the real material, and what we found."
        actions={
          <>
            <ButtonLink href="/research/requests/new" variant="secondary">
              <FileSearch className="size-4" /> Request research
            </ButtonLink>
            {editor && (
              <ButtonLink href="/research/studies/new">
                <Plus className="size-4" /> New study
              </ButtonLink>
            )}
          </>
        }
      />
      <ResearchTabs active="studies" counts={{ studies: all.length, requests: openRequests || undefined }} />

      {all.length === 0 ? (
        <EmptyState
          icon={<BookOpen className="size-6" />}
          title="Start your research library"
          description="Add a study — interviews, a usability test, benchmarking, a survey — with its objective, process, links to the recordings and boards, and what you found. Or add sample studies to see how it looks."
          action={
            editor ? (
              <div className="flex flex-wrap justify-center gap-2">
                <ButtonLink href="/research/studies/new">
                  <Plus className="size-4" /> New study
                </ButtonLink>
                <form action={addSampleResearchAction}>
                  <SubmitButton variant="secondary" pendingText="Adding…">
                    Add sample studies
                  </SubmitButton>
                </form>
              </div>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap gap-1.5">
            <Chip href={href({ type: undefined })} active={!type}>
              All <span className="text-muted">{all.length}</span>
            </Chip>
            {STUDY_TYPES.filter((t) => countOf(t.id) > 0).map((t) => (
              <Chip key={t.id} href={href({ type: t.id })} active={type === t.id}>
                <t.icon className="size-3.5" /> {t.label} <span className="text-muted">{countOf(t.id)}</span>
              </Chip>
            ))}
          </div>

          <form method="get" className="mb-6 flex flex-wrap gap-2">
            {type && <input type="hidden" name="type" value={type} />}
            <label className="relative min-w-[240px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
              <input
                name="q"
                defaultValue={sp.q ?? ""}
                placeholder="Search studies and findings: “PAN upload”, “GST”, “UPI”"
                className="h-10 w-full rounded-xl border border-border bg-surface pl-9 pr-3 text-sm outline-none focus:border-accent focus:ring-4 focus:ring-accent/15"
              />
            </label>
            <select name="flowId" defaultValue={sp.flowId ?? ""} aria-label="Flow" className="h-10 rounded-xl border border-border bg-surface px-3 text-sm">
              <option value="">All flows</option>
              {flows.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <select name="status" defaultValue={status ?? ""} aria-label="Status" className="h-10 rounded-xl border border-border bg-surface px-3 text-sm">
              <option value="">Any status</option>
              <option value="published">Published</option>
              <option value="in_progress">In progress</option>
              <option value="planned">Planned</option>
            </select>
            <button className="h-10 rounded-xl border border-border bg-surface px-4 text-sm font-medium hover:bg-surface-2">Search</button>
            {filtered && (
              <Link href="/research" className="flex h-10 items-center px-2 text-sm text-muted hover:text-fg">
                Clear
              </Link>
            )}
          </form>

          {studies.length === 0 ? (
            <p className="py-12 text-center text-sm text-muted">No studies match. Try other words, or clear the filters.</p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {studies.map((s) => (
                <StudyCard key={s.id} study={s} />
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}

function Chip({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs",
        active ? "border-accent/40 bg-accent-soft font-medium text-accent" : "border-border text-fg hover:bg-surface-2",
      )}
    >
      {children}
    </Link>
  );
}

function StudyCard({ study: s }: { study: StudySummary }) {
  const range = fmtRange(s.startDate, s.endDate);
  return (
    <Link
      href={`/research/studies/${s.id}`}
      className="group flex flex-col rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-card)] transition hover:-translate-y-0.5 hover:border-accent/40"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <StudyTypeBadge type={s.type} />
        <StudyStatusBadge status={s.status} />
        {s.isSample && <span className="text-[11px] text-muted">Sample</span>}
      </div>
      <h3 className="mt-3 text-[15px] font-semibold leading-snug group-hover:text-accent">{s.title}</h3>
      <p className="mt-1 text-xs text-muted">
        {[s.researcher?.name, range].filter(Boolean).join(" · ") || "No researcher yet"}
      </p>
      {s.topFindings.length > 0 && (
        <ul className="mt-3 grid gap-1.5">
          {s.topFindings.map((f, i) => (
            <li key={i} className="flex gap-2 text-sm text-fg/85">
              <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
              <span className="line-clamp-2">{f}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-4 text-xs text-muted">
        <span className="inline-flex items-center gap-1">
          <Paperclip className="size-3.5" /> {s.counts.sources} data point{s.counts.sources === 1 ? "" : "s"}
        </span>
        <span>{s.counts.findings} finding{s.counts.findings === 1 ? "" : "s"}</span>
        {(s.flows.length > 0 || s.featureName) && (
          <span className="inline-flex min-w-0 items-center gap-1">
            <Route className="size-3.5 shrink-0" />
            <span className="truncate">{[...s.flows.map((f) => f.name), s.featureName ? `New: ${s.featureName}` : null].filter(Boolean).join(", ")}</span>
          </span>
        )}
      </div>
    </Link>
  );
}
