import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, BarChart3, BookOpen, ExternalLink, Lightbulb, X } from "lucide-react";
import { api, ApiError, can, getMe, type Comment, type FlowStep, type Idea, type Note, type StepDetail } from "@/lib/api";
import { Badge, Card, Field, Input, ScreenThumb } from "@/components/ui";
import { ConfirmSubmit, SubmitButton } from "@/components/client";
import { Comments } from "@/components/comments";
import { Delta, fmtDay, fmtNum, fmtPct, platformName } from "@/components/numbers";
import { addNoteAction, addStepScreenAction, createIdeaAction, deleteIdeaAction, removeStepScreenAction, updateIdeaAction } from "../../../../product-actions";
import { timeAgo } from "@/lib/utils";

export const metadata: Metadata = { title: "Step" };

const STATUSES = [
  { id: "idea", label: "Idea" },
  { id: "designing", label: "Designing" },
  { id: "shipped", label: "Shipped" },
] as const;

interface StepResponse {
  flow: { id: string; name: string; source: { externalKey: string }; mainPath: FlowStep[] };
  step: StepDetail;
  notes: Note[];
  ideas: Idea[];
  comments: Comment[];
}

export default async function StepPage({ params }: { params: Promise<{ id: string; nodeId: string }> }) {
  const { id, nodeId } = await params;
  let data: StepResponse;
  try {
    data = await api<StepResponse>(`/v1/flows/${id}/steps/${nodeId}`);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 400)) notFound();
    throw e;
  }
  const me = await getMe();
  const editor = can(me.workspace.role, "editor");
  const { flow, step: d } = data;
  const back = `/flows/${flow.id}/steps/${nodeId}`;
  const all = d.numbers.rows.find((r) => r.platform === "all");

  return (
    <>
      <Link href={`/flows/${flow.id}`} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> {flow.name}
      </Link>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-muted">
            {d.position ? `Step ${d.position} of ${flow.mainPath.length}` : "Side screen"}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">{d.step.name}</h1>
        </div>
        <nav className="flex gap-2" aria-label="Neighbouring steps">
          {d.prev && (
            <Link href={`/flows/${flow.id}/steps/${d.prev.id}`} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm text-muted hover:bg-surface-2 hover:text-fg">
              <ArrowLeft className="size-4" /> {d.prev.name}
            </Link>
          )}
          {d.next && (
            <Link href={`/flows/${flow.id}/steps/${d.next.id}`} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm text-muted hover:bg-surface-2 hover:text-fg">
              {d.next.name} <ArrowRight className="size-4" />
            </Link>
          )}
        </nav>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card className="p-5">
          <h2 className="text-sm font-semibold">Screens</h2>
          <p className="mt-0.5 text-xs text-muted">The step&apos;s main screen, its version per platform, and states such as errors and sheets.</p>
          <ul className="mt-4 flex gap-4 overflow-x-auto pb-1">
            {d.screens.map((s) => (
              <li key={s.mappingId ?? s.nodeId} className="w-40 shrink-0">
                <ScreenThumb name={s.name} src={s.thumbnailUrl} className="h-64 w-40" />
                <div className="mt-2 flex items-center gap-1.5">
                  <span className="min-w-0 flex-1 truncate text-xs font-medium" title={s.name}>
                    {s.label === null ? "Main" : s.label === s.platform ? platformName(s.platform) : s.label}
                  </span>
                  {s.platform !== "all" && <Badge>{platformName(s.platform)}</Badge>}
                  {editor && s.mappingId && s.label !== null && (
                    <form action={removeStepScreenAction}>
                      <input type="hidden" name="id" value={s.mappingId} />
                      <input type="hidden" name="back" value={back} />
                      <button className="text-muted hover:text-danger" aria-label={`Remove ${s.name} from this step`} title="Remove">
                        <X className="size-3.5" />
                      </button>
                    </form>
                  )}
                </div>
                <span className="block truncate text-[11px] text-muted">{s.name}</span>
              </li>
            ))}
          </ul>
          {editor && d.frames.length > 0 && (
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-medium text-accent">Add a state or platform version</summary>
              <form action={addStepScreenAction} className="mt-3 grid gap-3 sm:grid-cols-[1fr_140px_1fr_auto] sm:items-end">
                <input type="hidden" name="flowId" value={flow.id} />
                <input type="hidden" name="nodeId" value={nodeId} />
                <label className="grid gap-1">
                  <span className="text-xs font-medium">Frame from the file</span>
                  <select name="screenNodeId" required className="h-10 rounded-xl border border-border bg-surface px-2 text-sm">
                    {d.frames.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.pageName ? `${f.pageName} / ` : ""}
                        {f.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1">
                  <span className="text-xs font-medium">Platform</span>
                  <select name="platform" className="h-10 rounded-xl border border-border bg-surface px-2 text-sm">
                    {["all", "android", "ios", "web"].map((p) => (
                      <option key={p} value={p}>
                        {platformName(p)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1">
                  <span className="text-xs font-medium">State name (optional)</span>
                  <Input name="label" maxLength={80} placeholder="Error, empty, sheet…" />
                </label>
                <SubmitButton variant="secondary">Add</SubmitButton>
              </form>
            </details>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <BarChart3 className="size-4 text-muted" /> Numbers
          </h2>
          {d.numbers.rows.length ? (
            <>
              <p className="mt-0.5 text-xs text-muted">
                {fmtDay(d.numbers.from)} – {fmtDay(d.numbers.anchor)}
              </p>
              {all && (
                <div className="mt-4">
                  <div className="text-2xl font-semibold tabular-nums">{fmtNum(all.users)}</div>
                  <div className="text-xs text-muted">people reached this step</div>
                  {all.rate !== null && (
                    <div className="mt-3 text-sm">
                      <b className="tabular-nums">{fmtPct(all.rate)}</b> went on to {d.numbers.nextName}
                      <span className="text-danger"> · {fmtPct(100 - all.rate)} left</span>
                    </div>
                  )}
                </div>
              )}
              <table className="mt-4 w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted">
                    <th className="py-1 font-medium">Platform</th>
                    <th className="py-1 text-right font-medium">Users</th>
                    {d.numbers.nextName && <th className="py-1 text-right font-medium">Next step</th>}
                  </tr>
                </thead>
                <tbody>
                  {d.numbers.rows
                    .filter((r) => r.platform !== "all")
                    .map((r) => (
                      <tr key={r.platform} className="border-t border-border">
                        <td className="py-1.5">{platformName(r.platform)}</td>
                        <td className="py-1.5 text-right tabular-nums">{fmtNum(r.users)}</td>
                        {d.numbers.nextName && <td className="py-1.5 text-right tabular-nums">{fmtPct(r.rate)}</td>}
                      </tr>
                    ))}
                </tbody>
              </table>
            </>
          ) : (
            <p className="mt-3 text-sm text-muted">
              No numbers for this step yet.{" "}
              {editor && (
                <Link href={`/flows/${flow.id}/import`} className="font-medium text-accent hover:underline">
                  Add numbers
                </Link>
              )}
            </p>
          )}
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Lightbulb className="size-4 text-muted" /> Ideas
          </h2>
          <p className="mt-0.5 text-xs text-muted">Idea → designing → shipped. Shipped ideas are measured 14 days before vs after.</p>
          <ul className="mt-4 grid gap-4">
            {data.ideas.map((idea) => (
              <li key={idea.id} className="rounded-xl border border-border p-3">
                <p className="text-sm font-medium">{idea.statement}</p>
                {idea.expected && <p className="mt-0.5 text-xs text-muted">Expected: {idea.expected}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                  {idea.by && <span>{idea.by}</span>}
                  <span>{timeAgo(idea.createdAt)}</span>
                  {idea.figmaUrl && (
                    <a href={idea.figmaUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-accent hover:underline">
                      Design <ExternalLink className="size-3" />
                    </a>
                  )}
                </div>
                {idea.result && (
                  <div className="mt-3 rounded-lg bg-surface-2 px-3 py-2 text-xs">
                    {idea.result.before && idea.result.after ? (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>
                          To {idea.result.nextName}: <b className="tabular-nums">{fmtPct(idea.result.before.rate)}</b> before →{" "}
                          <b className="tabular-nums">{fmtPct(idea.result.after.rate)}</b> after
                        </span>
                        <Delta value={idea.result.change} />
                        <span className="text-muted">
                          ({fmtNum(idea.result.before.users)} vs {fmtNum(idea.result.after.users)} people)
                        </span>
                      </div>
                    ) : (
                      <span className="text-muted">{idea.result.note}</span>
                    )}
                  </div>
                )}
                {editor && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <form action={updateIdeaAction} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="id" value={idea.id} />
                      <input type="hidden" name="back" value={back} />
                      <select name="status" defaultValue={idea.status} aria-label="Status" className="h-8 rounded-lg border border-border bg-surface px-2 text-xs">
                        {STATUSES.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="date"
                        name="shippedAt"
                        defaultValue={idea.shippedAt ?? ""}
                        aria-label="Shipped on"
                        title="Shipped on (for shipped ideas)"
                        className="h-8 rounded-lg border border-border bg-surface px-2 text-xs"
                      />
                      <SubmitButton size="sm" variant="secondary">
                        Update
                      </SubmitButton>
                    </form>
                    <form action={deleteIdeaAction}>
                      <input type="hidden" name="id" value={idea.id} />
                      <input type="hidden" name="back" value={back} />
                      <ConfirmSubmit message="Delete this idea?" variant="ghost" size="sm" label="Delete" />
                    </form>
                  </div>
                )}
                {!editor && <Badge className="mt-2 capitalize">{idea.status}</Badge>}
              </li>
            ))}
          </ul>
          {data.ideas.length === 0 && <p className="mt-3 text-sm text-muted">No ideas for this step yet.</p>}
          {editor && (
            <details className="mt-4" open={data.ideas.length === 0}>
              <summary className="cursor-pointer text-sm font-medium text-accent">Add an idea</summary>
              <form action={createIdeaAction} className="mt-3 grid gap-3">
                <input type="hidden" name="flowId" value={flow.id} />
                <input type="hidden" name="nodeId" value={nodeId} />
                <Field label="What would you change?" htmlFor="statement">
                  <Input id="statement" name="statement" required maxLength={1000} placeholder="Let people type their PAN instead of uploading a photo" />
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="What should happen" htmlFor="expected">
                    <Input id="expected" name="expected" maxLength={500} placeholder="+5 points to the next step" />
                  </Field>
                  <Field label="Figma link (optional)" htmlFor="figmaUrl">
                    <Input id="figmaUrl" name="figmaUrl" type="url" maxLength={500} placeholder="https://www.figma.com/design/…" />
                  </Field>
                </div>
                <div>
                  <SubmitButton>Add idea</SubmitButton>
                </div>
              </form>
            </details>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <BookOpen className="size-4 text-muted" /> Research
          </h2>
          <ul className="mt-4 grid gap-3">
            {data.notes.map((n) => (
              <li key={n.id} className="border-l-2 border-accent/40 pl-3">
                <p className="text-sm">{n.text}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {n.sourceLabel ?? "Note"}
                  {n.status === "suggested" && (
                    <>
                      {" · "}
                      <Link href="/research?status=suggested" className="text-accent hover:underline">
                        suggested, confirm
                      </Link>
                    </>
                  )}
                </p>
              </li>
            ))}
          </ul>
          {data.notes.length === 0 && <p className="mt-3 text-sm text-muted">No research linked to this step yet.</p>}
          {editor && (
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-medium text-accent">Add a note about this step</summary>
              <form action={addNoteAction} className="mt-3 grid gap-3">
                <input type="hidden" name="nodeId" value={nodeId} />
                <input type="hidden" name="back" value={back} />
                <textarea
                  name="text"
                  required
                  rows={3}
                  maxLength={5000}
                  aria-label="Note"
                  placeholder="What did people say or do here?"
                  className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-accent"
                />
                <Input name="sourceLabel" maxLength={120} placeholder="Source: usability test, survey, support…" aria-label="Source" />
                <div>
                  <SubmitButton size="sm">Add note</SubmitButton>
                </div>
              </form>
            </details>
          )}
        </Card>
      </div>

      {d.surface && (
        <div className="mt-6">
          <Comments comments={data.comments} targetType="surface" targetId={d.surface.id} back={back} userId={me.user.id} role={me.workspace.role} />
        </div>
      )}
    </>
  );
}
