import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen, Check, Trash2 } from "lucide-react";
import { api, can, getMe, type Note, type StepChoice } from "@/lib/api";
import { Badge, Card, EmptyState, Input, PageHeader } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { ResearchTabs } from "@/components/research";
import { addNoteAction, deleteNoteAction, importNotesAction, linkNoteAction } from "../../product-actions";
import { cn, timeAgo } from "@/lib/utils";

export const metadata: Metadata = { title: "Quick notes" };

const FILTERS = [
  { id: "", label: "All" },
  { id: "suggested", label: "To confirm" },
  { id: "unlinked", label: "Not linked" },
  { id: "confirmed", label: "Linked" },
] as const;

function StepSelect({ steps, value, name = "nodeId", label }: { steps: StepChoice[]; value?: string; name?: string; label: string }) {
  const byFlow = new Map<string, StepChoice[]>();
  for (const s of steps) byFlow.set(s.flowName, [...(byFlow.get(s.flowName) ?? []), s]);
  return (
    <select name={name} defaultValue={value ?? ""} aria-label={label} className="h-8 max-w-[220px] rounded-lg border border-border bg-surface px-2 text-xs">
      <option value="">No step</option>
      {[...byFlow.entries()].map(([flow, list]) => (
        <optgroup key={flow} label={flow}>
          {list.map((s) => (
            <option key={`${s.flowId}-${s.nodeId}`} value={s.nodeId}>
              {s.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

export default async function ResearchPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const status = (await searchParams).status ?? "";
  const [{ notes, steps }, me] = await Promise.all([
    api<{ notes: Note[]; steps: StepChoice[] }>(`/v1/research${status ? `?status=${encodeURIComponent(status)}` : ""}`),
    getMe(),
  ]);
  const editor = can(me.workspace.role, "editor");
  const back = `/research/notes${status ? `?status=${status}` : ""}`;
  const nodeOf = (n: Note) => n.step?.nodeId;

  return (
    <>
      <PageHeader title="Research" description="Studies, requests and quick notes about your flows." />
      <ResearchTabs active="notes" />
      <p className="-mt-2 mb-6 text-sm text-muted">Single observations that aren&apos;t part of a study yet — from support, reviews or a hallway chat — each linked to the step it&apos;s about.</p>

      {editor && (
        <div className="mb-8 grid gap-4 lg:grid-cols-[1fr_340px]">
          <Card className="p-5">
            <form action={addNoteAction} className="grid gap-3">
              <input type="hidden" name="back" value={back} />
              <textarea
                name="text"
                required
                rows={3}
                maxLength={5000}
                aria-label="New note"
                placeholder="“I couldn't find where to change the delivery slot.” Loupe suggests the step from the words; you confirm."
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-accent focus:ring-4 focus:ring-accent/15"
              />
              <div className="flex flex-wrap gap-2">
                <Input name="sourceLabel" maxLength={120} placeholder="Source (usability test, survey…)" className="max-w-xs" aria-label="Source" />
                <SubmitButton>Add note</SubmitButton>
              </div>
            </form>
          </Card>
          <Card className="p-5">
            <form action={importNotesAction} className="grid gap-3">
              <h2 className="text-sm font-semibold">Import a CSV</h2>
              <p className="text-xs text-muted">One note per row in a column named “text”; an optional “source” column.</p>
              <input type="file" name="file" accept=".csv,.tsv,text/csv" required className="text-sm" />
              <Input name="source" maxLength={120} placeholder="Source for every row (optional)" aria-label="Source for every row" />
              <div>
                <SubmitButton variant="secondary" size="sm" pendingText="Importing…">
                  Import notes
                </SubmitButton>
              </div>
            </form>
          </Card>
        </div>
      )}

      <nav className="mb-4 flex gap-1.5" aria-label="Filter notes">
        {FILTERS.map((f) => (
          <Link
            key={f.id}
            href={f.id ? `/research/notes?status=${f.id}` : "/research/notes"}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-medium",
              status === f.id ? "border-accent bg-accent-soft text-accent" : "border-border text-muted hover:text-fg",
            )}
          >
            {f.label}
          </Link>
        ))}
      </nav>

      {notes.length === 0 ? (
        <EmptyState icon={<BookOpen className="size-6" />} title="No notes here" description="Add what you learn from users, and link each note to a step of a flow." />
      ) : (
        <ul className="grid gap-3">
          {notes.map((n) => (
            <li key={n.id}>
              <Card className="p-4">
                <p className="text-sm">{n.text}</p>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted">
                  {n.sourceLabel && <Badge>{n.sourceLabel}</Badge>}
                  {n.step ? (
                    <Link href={`/flows/${n.step.flowId}/steps/${n.step.nodeId}`} className="font-medium text-accent hover:underline">
                      {n.step.flowName} › {n.step.name}
                    </Link>
                  ) : (
                    <span>Not linked to a step</span>
                  )}
                  {n.status === "suggested" && (
                    <Badge tone="warning">
                      suggested{n.matched?.length ? ` from “${n.matched.slice(0, 3).join(", ")}”` : ""}
                    </Badge>
                  )}
                  <span>
                    {n.by ? `${n.by}, ` : ""}
                    {timeAgo(n.createdAt)}
                  </span>
                  {editor && (
                    <div className="ml-auto flex items-center gap-1.5">
                      {n.status === "suggested" && (
                        <form action={linkNoteAction}>
                          <input type="hidden" name="id" value={n.id} />
                          <input type="hidden" name="nodeId" value="keep" />
                          <input type="hidden" name="back" value={back} />
                          <SubmitButton size="sm">
                            <Check className="size-3.5" /> Confirm
                          </SubmitButton>
                        </form>
                      )}
                      <form action={linkNoteAction} className="flex items-center gap-1.5">
                        <input type="hidden" name="id" value={n.id} />
                        <input type="hidden" name="back" value={back} />
                        <StepSelect steps={steps} value={nodeOf(n)} label="Link to step" />
                        <SubmitButton size="sm" variant="secondary">
                          {n.step ? "Change" : "Link"}
                        </SubmitButton>
                      </form>
                      <form action={deleteNoteAction}>
                        <input type="hidden" name="id" value={n.id} />
                        <input type="hidden" name="back" value={back} />
                        <button className="flex size-8 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-danger" aria-label="Delete note" title="Delete">
                          <Trash2 className="size-3.5" />
                        </button>
                      </form>
                    </div>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
