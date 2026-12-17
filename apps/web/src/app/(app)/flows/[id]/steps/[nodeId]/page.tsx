import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, BarChart3, BookOpen, ExternalLink, FlaskConical, Lightbulb, Pencil, X } from "lucide-react";
import { api, ApiError, can, getMe, type Comment, type Experiment, type FigmaScreen, type FlowStep, type Idea, type Note, type StepDetail, type StepResearch } from "@/lib/api";
import { Badge, Card, Field, Input, ScreenThumb } from "@/components/ui";
import { ConfirmSubmit, SubmitButton } from "@/components/client";
import { Comments } from "@/components/comments";
import { FigmaSelect } from "@/components/figma-select";
import { Delta, fmtDay, fmtNum, fmtPct, platformName } from "@/components/numbers";
import {
  addNoteAction,
  addStepScreenAction,
  createExperimentAction,
  createIdeaAction,
  deleteExperimentAction,
  deleteIdeaAction,
  removeStepScreenAction,
  updateExperimentAction,
  updateFlowStepAction,
  updateIdeaAction,
} from "../../../../product-actions";
import { timeAgo } from "@/lib/utils";
import { StudyTypeBadge } from "@/components/research";

export const metadata: Metadata = { title: "Step" };

const STATUSES = [
  { id: "idea", label: "Idea" },
  { id: "designing", label: "Designing" },
  { id: "shipped", label: "Shipped" },
] as const;

const STATE_KINDS = ["Error", "Empty", "Loading", "Success", "Edge case", "Other"];

interface StepResponse {
  flow: { id: string; name: string; source: { externalKey: string }; mainPath: FlowStep[]; built?: boolean };
  step: StepDetail;
  notes: Note[];
  ideas: Idea[];
  comments: Comment[];
  experiments?: Experiment[];
}

const today = () => new Date().toISOString().slice(0, 10);

/** Variant rows for the A/B form: two blank rows for a new test, or the test's own variants. */
function VariantFields({ screens, variants }: { screens: FigmaScreen[]; variants?: Experiment["variants"] }) {
  const rows = variants?.length ? [...variants.map((v) => ({ key: v.key, name: v.name, nodeId: v.nodeId })), { key: "", name: "", nodeId: null }] : [
    { key: "control", name: "Control", nodeId: null },
    { key: "", name: "", nodeId: null },
    { key: "", name: "", nodeId: null },
  ];
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-xs font-medium">Variants · the first one is the control</legend>
      {rows.map((v, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_1.3fr]">
          <Input name="variantKey" defaultValue={v.key} maxLength={80} placeholder={i === 0 ? "control" : "Value in the sheet, e.g. B"} aria-label={`Variant ${i + 1}: value in the sheet`} />
          <Input name="variantName" defaultValue={v.name === v.key ? "" : v.name} maxLength={80} placeholder="Name, e.g. Typed PAN" aria-label={`Variant ${i + 1}: name`} />
          <FigmaSelect screens={screens} name="variantScreen" defaultValue={v.nodeId} emptyLabel="Same screen as the step" />
        </div>
      ))}
    </fieldset>
  );
}

function ExperimentCard({ x, editor, back, screens }: { x: Experiment; editor: boolean; back: string; screens: FigmaScreen[] }) {
  return (
    <li className="rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-medium">{x.name}</p>
          {x.hypothesis && <p className="mt-0.5 text-xs text-muted">{x.hypothesis}</p>}
        </div>
        <Badge tone={x.status === "running" ? "success" : "neutral"}>{x.status === "running" ? "Running" : "Ended"}</Badge>
      </div>
      <p className="mt-1 text-xs text-muted">
        {x.endedAt ? `${fmtDay(x.startedAt)} – ${fmtDay(x.endedAt)}` : `Since ${fmtDay(x.startedAt)}`}
      </p>
      {x.hasData ? (
        <table className="mt-3 w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="py-1 font-medium">Variant</th>
              <th className="py-1 text-right font-medium">Users</th>
              {x.nextName && <th className="py-1 text-right font-medium">To {x.nextName}</th>}
              {x.endName && <th className="py-1 text-right font-medium">Finished</th>}
              <th className="py-1 text-right font-medium">Lift</th>
            </tr>
          </thead>
          <tbody>
            {x.variants.map((v, i) => (
              <tr key={v.key} className="border-t border-border">
                <td className="py-1.5">
                  {v.name}
                  {i === 0 && <span className="text-xs text-muted"> · control</span>}
                  {x.leader === v.key && (
                    <Badge tone="success" className="ml-1.5">
                      Winning
                    </Badge>
                  )}
                </td>
                <td className="py-1.5 text-right tabular-nums">{fmtNum(v.users)}</td>
                {x.nextName && <td className="py-1.5 text-right tabular-nums">{fmtPct(v.rate)}</td>}
                {x.endName && <td className="py-1.5 text-right tabular-nums">{fmtPct(v.finishRate)}</td>}
                <td className="py-1.5 text-right">
                  {i === 0 || v.lift === null ? (
                    <span className="text-xs text-muted">–</span>
                  ) : (
                    <span className="inline-flex items-center gap-1">
                      <Delta value={v.lift} />
                      {v.p !== null && <span className={v.p < 0.05 ? "text-[11px] text-fg" : "text-[11px] text-muted"}>{v.p < 0.05 ? "sure" : "too early"}</span>}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="mt-3 rounded-lg bg-surface-2 px-3 py-2 text-xs text-muted">
          No numbers yet. Add a column to your sheet that says which variant each row is ({x.variants.map((v) => `“${v.key}”`).join(", ")}) and pick it as the
          A/B variant column when you add numbers.
        </p>
      )}
      {editor && (
        <details className="mt-3">
          <summary className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-accent">
            <Pencil className="size-3" /> Edit
          </summary>
          <form action={updateExperimentAction} className="mt-3 grid gap-3">
            <input type="hidden" name="id" value={x.id} />
            <input type="hidden" name="back" value={back} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Input name="name" defaultValue={x.name} required maxLength={120} aria-label="Test name" />
              <select name="status" defaultValue={x.status} aria-label="Status" className="h-10 rounded-xl border border-border bg-surface px-2 text-sm">
                <option value="running">Running</option>
                <option value="ended">Ended</option>
              </select>
            </div>
            <Input name="hypothesis" defaultValue={x.hypothesis ?? ""} maxLength={500} placeholder="What do you expect?" aria-label="Hypothesis" />
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1">
                <span className="text-xs font-medium">Started</span>
                <Input type="date" name="startedAt" defaultValue={x.startedAt} required />
              </label>
              <label className="grid gap-1">
                <span className="text-xs font-medium">Ended (optional)</span>
                <Input type="date" name="endedAt" defaultValue={x.endedAt ?? ""} />
              </label>
            </div>
            <VariantFields screens={screens} variants={x.variants} />
            <div className="flex gap-2">
              <SubmitButton size="sm" variant="secondary">
                Save
              </SubmitButton>
            </div>
          </form>
          <form action={deleteExperimentAction} className="mt-2">
            <input type="hidden" name="id" value={x.id} />
            <input type="hidden" name="back" value={back} />
            <ConfirmSubmit message="Delete this A/B test? Its numbers stay." variant="ghost" size="sm" label="Delete test" />
          </form>
        </details>
      )}
    </li>
  );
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
  const [me, { research }] = await Promise.all([getMe(), api<{ research: StepResearch[] }>(`/v1/flows/${id}/steps/${nodeId}/research`)]);
  const editor = can(me.workspace.role, "editor");
  const { flow, step: d } = data;
  const back = `/flows/${flow.id}/steps/${nodeId}`;
  const all = d.numbers.rows.find((r) => r.platform === "all");
  const built = !!flow.built;
  const experiments = data.experiments ?? [];
  const frames: FigmaScreen[] = d.frames.map((f) => ({ id: f.id, name: f.name, pageName: f.pageName, thumbnailUrl: null, sourceId: "", sourceName: f.sourceName ?? "Figma" }));

  return (
    <>
      <Link href={`/flows/${flow.id}`} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> {flow.name}
      </Link>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-muted">
            {d.position ? `Step ${d.position} of ${flow.mainPath.length}` : built ? "Side step" : "Side screen"}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">{d.step.name}</h1>
        </div>
        <nav className="flex flex-wrap gap-2" aria-label="Neighbouring steps">
          {built && editor && (
            <Link href={`/flows/${flow.id}/edit`} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm text-muted hover:bg-surface-2 hover:text-fg">
              <Pencil className="size-4" /> Edit flow
            </Link>
          )}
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
        <Card className="scroll-mt-20 p-5" id="states">
          <h2 className="text-sm font-semibold">Screens and states</h2>
          <p className="mt-0.5 text-xs text-muted">The step&apos;s main screen, its version per platform, and states such as errors, empty and loading.</p>
          {built && editor && (
            <form action={updateFlowStepAction} className="mt-3 flex flex-wrap items-end gap-2">
              <input type="hidden" name="flowId" value={flow.id} />
              <input type="hidden" name="nodeId" value={nodeId} />
              <input type="hidden" name="back" value={back} />
              <label className="grid min-w-0 flex-1 gap-1">
                <span className="text-xs font-medium">Main screen from Figma</span>
                <FigmaSelect screens={frames} defaultValue={d.step.linkedNodeId} />
              </label>
              <SubmitButton size="sm" variant="secondary">
                Save
              </SubmitButton>
            </form>
          )}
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
                {s.name !== s.label && <span className="block truncate text-[11px] text-muted">{s.name}</span>}
              </li>
            ))}
          </ul>
          {editor && (
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-medium text-accent">Add a state or platform version</summary>
              <form action={addStepScreenAction} className="mt-3 grid gap-3 sm:grid-cols-2 sm:items-end">
                <input type="hidden" name="flowId" value={flow.id} />
                <input type="hidden" name="nodeId" value={nodeId} />
                <label className="grid gap-1">
                  <span className="text-xs font-medium">Kind</span>
                  <select name="kind" className="h-10 rounded-xl border border-border bg-surface px-2 text-sm">
                    <option value="">Platform version (no state)</option>
                    {STATE_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1">
                  <span className="text-xs font-medium">Figma frame</span>
                  <FigmaSelect screens={frames} name="screenNodeId" emptyLabel="No frame yet (add it later)" />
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
                  <span className="text-xs font-medium">Describe it (optional)</span>
                  <Input name="label" maxLength={80} placeholder="PAN doesn't match, no internet…" />
                </label>
                <div>
                  <SubmitButton variant="secondary">Add</SubmitButton>
                </div>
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

      <Card className="mt-6 scroll-mt-20 p-5" id="ab-tests">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <FlaskConical className="size-4 text-muted" /> A/B tests
        </h2>
        <p className="mt-0.5 text-xs text-muted">
          Tests running on this step. Numbers come from a variant column in your sheet; Loupe compares each variant with the control.
        </p>
        {experiments.length > 0 ? (
          <ul className="mt-4 grid gap-3 lg:grid-cols-2">
            {experiments.map((x) => (
              <ExperimentCard key={x.id} x={x} editor={editor} back={back} screens={frames} />
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-muted">No A/B tests on this step.</p>
        )}
        {editor && (
          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-medium text-accent">Add an A/B test</summary>
            <form action={createExperimentAction} className="mt-3 grid gap-3">
              <input type="hidden" name="flowId" value={flow.id} />
              <input type="hidden" name="nodeId" value={nodeId} />
              <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
                <Field label="Test name" htmlFor="ab-name">
                  <Input id="ab-name" name="name" required maxLength={120} placeholder="Typed PAN vs photo upload" />
                </Field>
                <Field label="Started" htmlFor="ab-start">
                  <Input id="ab-start" type="date" name="startedAt" required defaultValue={today()} />
                </Field>
              </div>
              <Field label="What do you expect? (optional)" htmlFor="ab-hyp">
                <Input id="ab-hyp" name="hypothesis" maxLength={500} placeholder="Typing is faster than taking a photo, so more people finish KYC" />
              </Field>
              <VariantFields screens={frames} />
              <div>
                <SubmitButton>Add test</SubmitButton>
              </div>
            </form>
          </details>
        )}
      </Card>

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
          {research.length > 0 && (
            <ul className="mt-4 grid gap-3">
              {research.map((r) => (
                <li key={r.studyId} className="rounded-xl border border-border p-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StudyTypeBadge type={r.type} />
                    {r.status !== "published" && <span className="text-[11px] text-muted">{r.status === "planned" ? "Planned" : "In progress"}</span>}
                  </div>
                  <Link href={`/research/studies/${r.studyId}`} className="mt-1.5 block text-sm font-medium hover:text-accent">
                    {r.title}
                  </Link>
                  {r.findings.length > 0 && (
                    <ul className="mt-2 grid gap-2">
                      {r.findings.map((f) => (
                        <li key={f.id} className="flex gap-2 text-sm">
                          <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                          <div className="min-w-0">
                            <p>{f.statement}</p>
                            {f.quote && <p className="mt-0.5 font-serif text-xs italic text-muted">“{f.quote}”</p>}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
          <ul className="mt-4 grid gap-3">
            {data.notes.map((n) => (
              <li key={n.id} className="border-l-2 border-accent/40 pl-3">
                <p className="text-sm">{n.text}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {n.sourceLabel ?? "Note"}
                  {n.status === "suggested" && (
                    <>
                      {" · "}
                      <Link href="/research/notes?status=suggested" className="text-accent hover:underline">
                        suggested, confirm
                      </Link>
                    </>
                  )}
                </p>
              </li>
            ))}
          </ul>
          {data.notes.length === 0 && research.length === 0 && <p className="mt-3 text-sm text-muted">No research linked to this step yet.</p>}
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <Link href={`/research/requests/new?flowId=${flow.id}`} className="font-medium text-accent hover:underline">
              Request research
            </Link>
            <Link href={`/ask?q=${encodeURIComponent(`What do we know about ${d.step.name} in ${flow.name}?`)}`} className="font-medium text-accent hover:underline">
              Ask Loupe about this step
            </Link>
          </div>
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
