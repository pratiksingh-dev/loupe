import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Trash2 } from "lucide-react";
import { api, ApiError, can, getMe, type FlowAnalytics, type FlowDetail, type PathInfo } from "@/lib/api";
import { Card, Field, Input } from "@/components/ui";
import { ConfirmSubmit, SubmitButton } from "@/components/client";
import { createPathAction, deletePathAction, updatePathAction } from "../../../product-actions";

export const metadata: Metadata = { title: "Paths" };

function PathForm({ flow, segments, path }: { flow: FlowDetail; segments: string[]; path?: PathInfo }) {
  const screens = [...flow.mainPath, ...flow.sideScreens];
  const chosen = new Set(path?.nodeIds ?? flow.mainPath.map((s) => s.id));
  const listId = `segments-${path?.id ?? "new"}`;
  return (
    <form action={path ? updatePathAction : createPathAction} className="grid gap-4">
      <input type="hidden" name="flowId" value={flow.id} />
      {path && <input type="hidden" name="id" value={path.id} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" htmlFor={`name-${path?.id ?? "new"}`}>
          <Input id={`name-${path?.id ?? "new"}`} name="name" required maxLength={80} defaultValue={path?.name} placeholder="Students" />
        </Field>
        <Field label="Numbers from segment" htmlFor={`seg-${path?.id ?? "new"}`} hint={segments.length ? `In your data: ${segments.join(", ")}` : "Import data with a segment column to split numbers."}>
          <Input id={`seg-${path?.id ?? "new"}`} name="segment" list={listId} maxLength={120} defaultValue={path?.segment ?? ""} placeholder="Everyone" />
          <datalist id={listId}>
            {segments.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </Field>
      </div>
      <Field label="Description" htmlFor={`desc-${path?.id ?? "new"}`}>
        <Input id={`desc-${path?.id ?? "new"}`} name="description" maxLength={300} defaultValue={path?.description ?? ""} placeholder="Who goes this way, and why" />
      </Field>
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">Screens on this path</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
          {screens.map((s, i) => (
            <label key={s.id} className="flex items-center gap-1.5">
              <input type="checkbox" name="nodeIds" value={s.id} defaultChecked={chosen.has(s.id)} />
              <span className={i >= flow.mainPath.length ? "text-muted" : ""}>{s.name}</span>
            </label>
          ))}
        </div>
        <p className="mt-1.5 text-xs text-muted">They keep the flow&apos;s order. Greyed screens are side screens.</p>
      </fieldset>
      <div>
        <SubmitButton pendingText="Saving…">{path ? "Save path" : "Add path"}</SubmitButton>
      </div>
    </form>
  );
}

export default async function PathsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let flow: FlowDetail;
  let analytics: FlowAnalytics;
  try {
    [flow, { analytics }] = await Promise.all([
      api<{ flow: FlowDetail }>(`/v1/flows/${id}`).then((r) => r.flow),
      api<{ analytics: FlowAnalytics }>(`/v1/flows/${id}/analytics?days=365`),
    ]);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 400)) notFound();
    throw e;
  }
  const me = await getMe();
  if (!can(me.workspace.role, "editor")) notFound();

  return (
    <>
      <Link href={`/flows/${flow.id}`} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> {flow.name}
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">Paths</h1>
      <p className="mt-1 max-w-2xl text-sm text-muted">
        A flow can branch: by persona, new or repeat users, or a KYC route. A path is the version one kind of user goes through — a set of the flow&apos;s screens,
        with numbers from one segment of your data.
      </p>

      <div className="mt-6 grid gap-4">
        {analytics.paths.map((p) => (
          <Card key={p.id} className="p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold">{p.name}</h2>
              <form action={deletePathAction}>
                <input type="hidden" name="flowId" value={flow.id} />
                <input type="hidden" name="id" value={p.id} />
                <ConfirmSubmit message={`Remove the path “${p.name}”? Numbers stay.`} variant="ghost" size="sm" label={<Trash2 className="size-4" />} />
              </form>
            </div>
            <PathForm flow={flow} segments={analytics.segments} path={p} />
          </Card>
        ))}
        <Card className="p-5">
          <h2 className="mb-4 font-semibold">New path</h2>
          <PathForm flow={flow} segments={analytics.segments} />
        </Card>
      </div>
    </>
  );
}
