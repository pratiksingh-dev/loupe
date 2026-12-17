import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CalendarClock, FileSearch, FlaskConical, Plus, Route } from "lucide-react";
import { api, can, getMe, type ResearchOptions, type ResearchRequest, type RequestStatus } from "@/lib/api";
import { ButtonLink, EmptyState, PageHeader } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { fmtDate, REQUEST_STATUSES, requestTypeLabel, ResearchTabs } from "@/components/research";
import { startStudyAction, updateRequestAction } from "../actions";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Research requests" };

const COLUMNS: { id: RequestStatus; label: string; hint: string }[] = [
  { id: "new", label: "New", hint: "Waiting for the research team" },
  { id: "planned", label: "Planned", hint: "Accepted and scheduled" },
  { id: "in_progress", label: "In progress", hint: "A study is under way" },
  { id: "done", label: "Done", hint: "Published" },
];

export default async function RequestsPage() {
  const [{ requests }, { studies }, options, me] = await Promise.all([
    api<{ requests: ResearchRequest[] }>("/v1/research/requests"),
    api<{ studies: unknown[] }>("/v1/studies"),
    api<ResearchOptions>("/v1/research/options"),
    getMe(),
  ]);
  const editor = can(me.workspace.role, "editor");
  const open = requests.filter((r) => ["new", "planned", "in_progress"].includes(r.status)).length;
  const declined = requests.filter((r) => r.status === "declined");

  return (
    <>
      <PageHeader
        title="Research"
        description="Ask the research team for a study, and follow it from request to published findings."
        actions={
          <ButtonLink href="/research/requests/new">
            <Plus className="size-4" /> Request research
          </ButtonLink>
        }
      />
      <ResearchTabs active="requests" counts={{ studies: studies.length, requests: open || undefined }} />

      {requests.length === 0 ? (
        <EmptyState
          icon={<FileSearch className="size-6" />}
          title="No requests yet"
          description="Need to know why people drop at a step, or how other apps handle something? Ask for research — tag the flow or the new feature, and say what decision it will help you make."
          action={
            <ButtonLink href="/research/requests/new">
              <Plus className="size-4" /> Request research
            </ButtonLink>
          }
        />
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-4">
            {COLUMNS.map((col) => {
              const items = requests.filter((r) => r.status === col.id);
              return (
                <section key={col.id} className="min-w-0 rounded-2xl bg-surface-2/60 p-3">
                  <header className="mb-3 px-1">
                    <h2 className="flex items-baseline gap-2 text-sm font-semibold">
                      {col.label} <span className="text-xs font-normal text-muted">{items.length}</span>
                    </h2>
                    <p className="text-xs text-muted">{col.hint}</p>
                  </header>
                  <div className="grid gap-2">
                    {items.map((r) => (
                      <RequestCard key={r.id} r={r} editor={editor} members={options.members} />
                    ))}
                    {items.length === 0 && <p className="px-1 py-4 text-center text-xs text-muted">Nothing here</p>}
                  </div>
                </section>
              );
            })}
          </div>
          {declined.length > 0 && (
            <details className="mt-6">
              <summary className="cursor-pointer text-sm text-muted">Declined ({declined.length})</summary>
              <div className="mt-3 grid gap-2 md:grid-cols-2 lg:grid-cols-4">
                {declined.map((r) => (
                  <RequestCard key={r.id} r={r} editor={editor} members={options.members} />
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </>
  );
}

function RequestCard({ r, editor, members }: { r: ResearchRequest; editor: boolean; members: ResearchOptions["members"] }) {
  const overdue = r.neededBy && r.status !== "done" && r.neededBy < new Date().toISOString().slice(0, 10);
  return (
    <article className="min-w-0 rounded-xl border border-border bg-surface p-3.5 shadow-[var(--shadow-card)]">
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="rounded-full bg-surface-2 px-2 py-0.5 font-medium">{requestTypeLabel(r.type)}</span>
        {r.priority === "high" && <span className="rounded-full bg-danger-soft px-2 py-0.5 font-medium text-danger">High priority</span>}
      </div>
      <h3 className="mt-2 text-sm font-semibold leading-snug">{r.question}</h3>
      {r.decision && <p className="mt-1 text-xs text-muted">Decision: {r.decision}</p>}
      <div className="mt-2 grid gap-1 text-xs text-muted">
        {(r.flowName || r.featureName) && (
          <span className="inline-flex min-w-0 items-center gap-1">
            <Route className="size-3.5 shrink-0" />
            <span className="truncate">
              {r.flowName ? `${r.flowName}${r.stepNames.length ? ` → ${r.stepNames.join(", ")}` : ""}` : `New: ${r.featureName}`}
            </span>
          </span>
        )}
        {r.neededBy && (
          <span className={cn("inline-flex items-center gap-1", overdue && "text-danger")}>
            <CalendarClock className="size-3.5" /> Needed by {fmtDate(r.neededBy)}
          </span>
        )}
        <span>
          Asked by {r.requester ?? "someone"}
          {r.assignee ? ` · ${r.assignee} is on it` : ""}
        </span>
      </div>
      {r.context && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-muted">Context</summary>
          <p className="mt-1 whitespace-pre-line">{r.context}</p>
        </details>
      )}
      {r.studyId && (
        <Link href={`/research/studies/${r.studyId}`} className="mt-3 flex items-center gap-1.5 rounded-lg bg-accent-soft px-2.5 py-1.5 text-xs font-medium text-accent hover:underline">
          <FlaskConical className="size-3.5 shrink-0" /> <span className="truncate">{r.studyTitle}</span> <ArrowRight className="ml-auto size-3.5 shrink-0" />
        </Link>
      )}
      {editor && (
        <div className="mt-3 grid gap-2 border-t border-border pt-3">
          {!r.studyId && r.status !== "declined" && r.status !== "done" && (
            <form action={startStudyAction}>
              <input type="hidden" name="id" value={r.id} />
              <SubmitButton size="sm" className="w-full" pendingText="Starting…">
                <FlaskConical className="size-3.5" /> Start a study
              </SubmitButton>
            </form>
          )}
          <form action={updateRequestAction} className="grid grid-cols-2 gap-1.5">
            <input type="hidden" name="id" value={r.id} />
            <select name="status" defaultValue={r.status} aria-label="Status" className="h-8 min-w-0 rounded-lg border border-border bg-surface px-2 text-xs">
              {REQUEST_STATUSES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            <select name="assigneeId" defaultValue={r.assigneeId ?? ""} aria-label="Researcher" className="h-8 min-w-0 rounded-lg border border-border bg-surface px-2 text-xs">
              <option value="">No one</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <SubmitButton size="sm" variant="secondary" className="col-span-2" pendingText="Saving…">
              Update
            </SubmitButton>
          </form>
        </div>
      )}
    </article>
  );
}
