import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BarChart3,
  CornerDownRight,
  FlaskConical,
  Layers,
  Plus,
  Route,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { api, ApiError, can, getMe, type Experiment, type FigmaScreen, type FlowAnalytics, type FlowDetail, type FlowStep, type ImportRecord } from "@/lib/api";
import { Badge, ButtonLink, Card, Field, Input, ScreenThumb, buttonClass } from "@/components/ui";
import { ConfirmSubmit, SubmitButton } from "@/components/client";
import { FigmaSelect } from "@/components/figma-select";
import {
  addFlowStepAction,
  archiveFlowAction,
  deleteFlowAction,
  moveFlowStepAction,
  removeFlowStepAction,
  updateFlowAction,
  updateFlowStepAction,
} from "../../../product-actions";

export const metadata: Metadata = { title: "Edit flow" };

const small = "h-8 rounded-lg px-2.5 text-[13px]";

export default async function EditFlowPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let flow: FlowDetail;
  let data: { analytics: FlowAnalytics; imports: ImportRecord[]; experiments: Experiment[] };
  let screens: FigmaScreen[];
  try {
    [flow, data, { screens }] = await Promise.all([
      api<{ flow: FlowDetail }>(`/v1/flows/${id}`).then((r) => r.flow),
      api<typeof data>(`/v1/flows/${id}/analytics?days=30`),
      api<{ screens: FigmaScreen[] }>("/v1/figma-screens"),
    ]);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 400)) notFound();
    throw e;
  }
  const me = await getMe();
  if (!can(me.workspace.role, "editor")) redirect(`/flows/${id}`);
  if (!flow.built) redirect(`/flows/${id}?error=${encodeURIComponent("This flow comes from Figma. Make an editable copy to change its steps.")}`);

  const back = `/flows/${flow.id}/edit`;
  const sideOf = (parent: string) => flow.sideScreens.filter((s) => flow.edges.some((e) => e.from === parent && e.to === s.id));
  const placed = new Set(flow.sideScreens.filter((s) => flow.edges.some((e) => e.to === s.id && flow.steps.some((p) => p.id === e.from))).map((s) => s.id));
  const loose = flow.sideScreens.filter((s) => !placed.has(s.id));
  const frameName = new Map(screens.map((s) => [s.id, `${s.name} · ${s.sourceName}`]));
  const testsOn = (nodeId: string) => data.experiments.filter((e) => e.nodeId === nodeId);
  const sheet = data.imports.find((i) => i.source === "sheets");

  const hidden = (nodeId?: string) => (
    <>
      <input type="hidden" name="flowId" value={flow.id} />
      {nodeId && <input type="hidden" name="nodeId" value={nodeId} />}
    </>
  );

  function StepRow({ step, index, side }: { step: FlowStep; index?: number; side?: boolean }) {
    const tests = testsOn(step.id);
    const isFirst = index === 0;
    const isLast = index === flow.mainPath.length - 1;
    return (
      <li className={side ? "ml-10" : ""}>
        <div className="flex gap-4 rounded-2xl border border-border bg-surface p-3 shadow-[var(--shadow-card)]">
          <Link href={`/flows/${flow.id}/steps/${step.id}`} className="shrink-0" title="Open the step">
            <ScreenThumb name={step.name} src={step.thumbnailUrl} className="h-28 w-[68px]" />
          </Link>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {side ? (
                <Badge tone="warning">
                  <CornerDownRight className="size-3" /> Side step
                </Badge>
              ) : (
                <span className="flex size-6 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent">{(index ?? 0) + 1}</span>
              )}
              <form action={updateFlowStepAction} className="flex min-w-0 flex-1 gap-1.5">
                {hidden(step.id)}
                <Input name="name" defaultValue={step.name} maxLength={120} aria-label="Step name" className="h-8 max-w-xs font-medium" />
                <SubmitButton variant="ghost" size="sm" pendingText="…">
                  Rename
                </SubmitButton>
              </form>
            </div>
            <form action={updateFlowStepAction} className="mt-2 flex flex-wrap items-center gap-1.5">
              {hidden(step.id)}
              <div className="min-w-0 flex-1 sm:max-w-sm">
                <FigmaSelect screens={screens} defaultValue={step.linkedNodeId} emptyLabel="No Figma screen (placeholder)" className={small} />
              </div>
              <SubmitButton variant="secondary" size="sm" pendingText="…">
                {step.linkedNodeId ? "Change screen" : "Show screen"}
              </SubmitButton>
            </form>
            <p className="mt-1.5 truncate text-xs text-muted">
              {step.linkedNodeId ? `Figma: ${frameName.get(step.linkedNodeId) ?? "a frame"}` : screens.length ? "Pick the Figma frame for this step, or leave a placeholder." : "Import a Figma file to show real screens."}
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <ButtonLink href={`/flows/${flow.id}/steps/${step.id}#states`} variant="ghost" size="sm">
                <Layers className="size-3.5" /> States & platforms
              </ButtonLink>
              <ButtonLink href={`/flows/${flow.id}/steps/${step.id}#ab-tests`} variant="ghost" size="sm">
                <FlaskConical className="size-3.5" /> A/B tests{tests.length ? ` (${tests.length})` : ""}
              </ButtonLink>
              <span className="mx-1 h-4 w-px bg-border" />
              {!side && (
                <>
                  <form action={moveFlowStepAction}>
                    {hidden(step.id)}
                    <input type="hidden" name="to" value="up" />
                    <button disabled={isFirst} className={buttonClass("ghost", "sm")} aria-label="Move earlier" title="Move earlier">
                      <ArrowUp className="size-3.5" />
                    </button>
                  </form>
                  <form action={moveFlowStepAction}>
                    {hidden(step.id)}
                    <input type="hidden" name="to" value="down" />
                    <button disabled={isLast} className={buttonClass("ghost", "sm")} aria-label="Move later" title="Move later">
                      <ArrowDown className="size-3.5" />
                    </button>
                  </form>
                </>
              )}
              {side && (
                <form action={moveFlowStepAction}>
                  {hidden(step.id)}
                  <input type="hidden" name="to" value="main" />
                  <button className={buttonClass("ghost", "sm")}>Move to main path</button>
                </form>
              )}
              {!side && flow.mainPath.length > 1 && (
                <details className="relative">
                  <summary className={buttonClass("ghost", "sm", "cursor-pointer list-none")}>Make side step</summary>
                  <form action={moveFlowStepAction} className="absolute z-10 mt-1 flex w-72 flex-col gap-2 rounded-xl border border-border bg-surface p-3 shadow-[var(--shadow-pop)]">
                    {hidden(step.id)}
                    <label className="text-xs text-muted" htmlFor={`branch-${step.id}`}>
                      Only some people see it. It branches from:
                    </label>
                    <select id={`branch-${step.id}`} name="to" className="h-9 rounded-lg border border-border bg-surface px-2 text-sm">
                      {flow.mainPath
                        .filter((s) => s.id !== step.id)
                        .map((s) => (
                          <option key={s.id} value={`branch:${s.id}`}>
                            {s.name}
                          </option>
                        ))}
                    </select>
                    <SubmitButton size="sm">Move</SubmitButton>
                  </form>
                </details>
              )}
              <form action={removeFlowStepAction} className="ml-auto">
                {hidden(step.id)}
                <ConfirmSubmit
                  message={`Remove “${step.name}” from this flow? Its numbers stay saved, and come back if you add a step with the same name.`}
                  variant="ghost"
                  size="sm"
                  label="Remove"
                />
              </form>
            </div>
          </div>
        </div>
        {!side && (
          <ul className="mt-2 grid gap-2">
            {sideOf(step.id).map((s) => (
              <StepRow key={s.id} step={s} side />
            ))}
          </ul>
        )}
      </li>
    );
  }

  return (
    <>
      <Link href={`/flows/${flow.id}`} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Back to the flow
      </Link>

      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <form action={updateFlowAction} className="flex min-w-0 flex-wrap items-end gap-2">
          <input type="hidden" name="flowId" value={flow.id} />
          <input type="hidden" name="back" value={back} />
          <Field label="Flow name" htmlFor="flow-name">
            <Input id="flow-name" name="name" defaultValue={flow.name} required maxLength={120} className="w-72 text-base font-semibold" />
          </Field>
          <Field label="Area" htmlFor="flow-area">
            <Input id="flow-area" name="area" defaultValue={flow.area ?? ""} maxLength={80} placeholder="e.g. Onboarding" className="w-48" />
          </Field>
          <SubmitButton variant="secondary" pendingText="Saving…">
            Save
          </SubmitButton>
        </form>
        <div className="flex flex-wrap gap-2">
          <ButtonLink href={`/flows/${flow.id}`} variant="secondary">
            <BarChart3 className="size-4" /> See numbers
          </ButtonLink>
          <ButtonLink href={`/flows/${flow.id}/import`}>
            <Upload className="size-4" /> {data.analytics.hasData ? "Update numbers" : "Add numbers"}
          </ButtonLink>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">Main path</h2>
            <span className="text-xs text-muted">The funnel, in the order people go through it</span>
          </div>
          <ol className="grid gap-3">
            {flow.mainPath.map((s, i) => (
              <StepRow key={s.id} step={s} index={i} />
            ))}
          </ol>
          {loose.length > 0 && (
            <ul className="mt-3 grid gap-2">
              {loose.map((s) => (
                <StepRow key={s.id} step={s} side />
              ))}
            </ul>
          )}

          <Card className="mt-5 p-4">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <Plus className="size-4" /> Add a step
            </h3>
            <form action={addFlowStepAction} className="grid gap-3 sm:grid-cols-2">
              {hidden()}
              <Field label="Name" htmlFor="new-name" hint="The same name as in your sheet makes numbers match on their own.">
                <Input id="new-name" name="name" required maxLength={120} placeholder="e.g. Bank details" />
              </Field>
              <Field label="Figma screen" htmlFor="new-figma">
                <FigmaSelect id="new-figma" screens={screens} emptyLabel="None yet (placeholder)" />
              </Field>
              <Field label="Where" htmlFor="new-place" hint="A side step is a screen only some people see: one persona's step, an error screen, a retry.">
                <select id="new-place" name="place" defaultValue="end" className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm">
                  <optgroup label="Main path">
                    <option value="end">At the end</option>
                    <option value="start">At the start</option>
                    {flow.mainPath.slice(0, -1).map((s) => (
                      <option key={s.id} value={`after:${s.id}`}>
                        After {s.name}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Side step, branching from">
                    {flow.mainPath.map((s) => (
                      <option key={s.id} value={`branch:${s.id}`}>
                        {s.name}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </Field>
              <div className="flex items-end">
                <SubmitButton pendingText="Adding…">Add step</SubmitButton>
              </div>
            </form>
          </Card>
        </section>

        <aside className="grid content-start gap-4">
          <Card className="p-4">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <Users className="size-4" /> Personas & paths
            </h3>
            <p className="mt-1 text-xs text-muted">The route one kind of user takes (students, new vs repeat), with that segment's numbers.</p>
            <ul className="mt-3 grid gap-1.5 text-sm">
              {data.analytics.paths.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2">
                  <span className="truncate">{p.name}</span>
                  <span className="shrink-0 text-xs text-muted">{p.nodeIds.length} steps</span>
                </li>
              ))}
            </ul>
            <ButtonLink href={`/flows/${flow.id}/paths`} variant="secondary" size="sm" className="mt-3">
              <Route className="size-3.5" /> {data.analytics.paths.length ? "Edit personas" : "Add a persona"}
            </ButtonLink>
          </Card>

          <Card className="p-4">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <FlaskConical className="size-4" /> A/B tests
            </h3>
            {data.experiments.length ? (
              <ul className="mt-2 grid gap-1.5 text-sm">
                {data.experiments.map((e) => (
                  <li key={e.id}>
                    <Link href={`/flows/${flow.id}/steps/${e.nodeId}#ab-tests`} className="hover:text-accent">
                      {e.name}
                    </Link>
                    <span className="block text-xs text-muted">
                      on {e.stepName} · {e.status === "running" ? "running" : "ended"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-xs text-muted">Open a step and add the test running on it. Its numbers come from your data's variant column.</p>
            )}
          </Card>

          <Card className="p-4">
            <h3 className="text-sm font-semibold">Numbers</h3>
            <p className="mt-1 text-xs text-muted">
              {sheet
                ? `From ${sheet.sourceName ?? "a Google Sheet"}${sheet.autoSync ? ", synced every few hours" : ""}.`
                : data.analytics.hasData
                  ? "Numbers are in. Update them any time."
                  : "Connect a Google Sheet (one tab per month works), Tableau, or upload a CSV. Each step matches a row or column by name."}
            </p>
          </Card>

          <Card className="p-4">
            <h3 className="text-sm font-semibold">Archive or delete</h3>
            <p className="mt-1 text-xs text-muted">
              Archiving hides the flow and keeps everything, so you can restore it. Deleting removes its steps, states and A/B tests; numbers, ideas and notes stay with the
              steps&apos; names.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <form action={archiveFlowAction}>
                {hidden()}
                <input type="hidden" name="archived" value={flow.archivedAt ? "0" : "1"} />
                <SubmitButton variant="secondary" size="sm" pendingText="Saving…">
                  {flow.archivedAt ? "Restore flow" : "Archive flow"}
                </SubmitButton>
              </form>
              <form action={deleteFlowAction}>
                {hidden()}
                <ConfirmSubmit message={`Delete “${flow.name}”? This can't be undone.`} variant="danger" size="sm" label={<><Trash2 className="size-3.5" /> Delete flow</>} />
              </form>
            </div>
          </Card>
        </aside>
      </div>
    </>
  );
}
