"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { api, ApiError, type ColumnMapping, type DateFormat, type IdeaStatus } from "@/lib/api";

const q = (params: Record<string, string>) => `?${new URLSearchParams(params)}`;
const isRedirect = (e: unknown) =>
  typeof e === "object" && e !== null && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT");
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
/** Only same-app paths, never another site. */
const safeBack = (v: string, fallback: string) => (/^\/(?!\/)/.test(v) ? v : fallback);
const withParam = (url: string, params: Record<string, string>) => `${url}${url.includes("?") ? "&" : "?"}${new URLSearchParams(params)}`;

/** Call the API, then go back with a toast; on failure go back with the error. */
async function run<T>(back: string, call: () => Promise<T>, toast: string | ((r: T) => string), next?: (r: T) => string): Promise<never> {
  let res: T;
  try {
    res = await call();
  } catch (e) {
    if (isRedirect(e)) throw e;
    redirect(withParam(back, { error: e instanceof ApiError ? e.message : "Something went wrong." }));
  }
  revalidatePath("/", "layout");
  redirect(withParam(next ? next(res) : back, { toast: typeof toast === "string" ? toast : toast(res) }));
}

const post = (path: string, body?: unknown, method = "POST") => api(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

/* ---------------- workspaces & team ---------------- */

export async function switchWorkspaceAction(formData: FormData) {
  const id = str(formData, "id");
  try {
    await post(`/v1/workspaces/${id}/switch`);
  } catch (e) {
    if (isRedirect(e)) throw e;
    redirect("/home" + q({ error: "Couldn't switch workspace." }));
  }
  revalidatePath("/", "layout");
  redirect("/home");
}

export async function createInviteAction(formData: FormData) {
  await run("/settings/team", () => post("/v1/team/invites", { role: str(formData, "role") }), "Invite link created. Copy it and send it.");
}

export async function revokeInviteAction(formData: FormData) {
  await run("/settings/team", () => post(`/v1/team/invites/${str(formData, "id")}`, undefined, "DELETE"), "Invite link revoked.");
}

export async function setRoleAction(formData: FormData) {
  await run("/settings/team", () => post(`/v1/team/members/${encodeURIComponent(str(formData, "userId"))}`, { role: str(formData, "role") }, "PATCH"), "Role updated.");
}

export async function removeMemberAction(formData: FormData) {
  const self = str(formData, "self") === "1";
  await run(
    "/settings/team",
    () => post(`/v1/team/members/${encodeURIComponent(str(formData, "userId"))}`, undefined, "DELETE"),
    self ? "You left the workspace." : "Removed from the workspace.",
    () => (self ? "/home" : "/settings/team"),
  );
}

export async function acceptInviteAction(formData: FormData) {
  const token = str(formData, "token");
  await run(
    `/invite/${encodeURIComponent(token)}`,
    () => api<{ workspace: { name: string } }>(`/v1/invites/${encodeURIComponent(token)}/accept`, { method: "POST" }),
    (r) => `Welcome to ${r.workspace.name}.`,
    () => "/home",
  );
}

/* ---------------- Tableau & sample data ---------------- */

export async function connectTableauAction(formData: FormData) {
  await run(
    "/integrations",
    () =>
      post("/v1/integrations/tableau", {
        serverUrl: str(formData, "serverUrl"),
        site: str(formData, "site"),
        tokenName: str(formData, "tokenName"),
        tokenSecret: str(formData, "tokenSecret"),
      }),
    "Tableau connected. Add numbers from a flow's page.",
  );
}

export async function addDemoAction() {
  await run(
    "/home",
    () => api<{ flowId?: string; created: boolean }>("/v1/demo", { method: "POST" }),
    (r) => (r.created ? "Added the sample lending app." : "The sample is already here."),
    (r) => (r.flowId ? `/flows/${r.flowId}` : "/flows"),
  );
}

/* ---------------- imports ---------------- */

export async function uploadCsvAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  const back = `/flows/${flowId}/import`;
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) redirect(back + q({ error: "Choose a CSV file first." }));
  if (file.size > 4 * 1024 * 1024) redirect(back + q({ error: "Files up to 4 MB can be uploaded. Export fewer days, or connect Tableau." }));
  const csv = await file.text();
  await run(
    back,
    () => api<{ import: { id: string } }>(`/v1/flows/${flowId}/imports`, { method: "POST", body: JSON.stringify({ source: "csv", csv, fileName: file.name }) }),
    "File read. Check the columns.",
    (r) => `/flows/${flowId}/import/${r.import.id}`,
  );
}

export async function importTableauViewAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  const [viewId, ...name] = str(formData, "view").split("|");
  if (!viewId) redirect(`/flows/${flowId}/import?source=tableau&error=${encodeURIComponent("Pick a view first.")}`);
  await run(
    `/flows/${flowId}/import?source=tableau`,
    () => api<{ import: { id: string } }>(`/v1/flows/${flowId}/imports`, { method: "POST", body: JSON.stringify({ source: "tableau", viewId, viewName: name.join("|") }) }),
    "View downloaded. Check the columns.",
    (r) => `/flows/${flowId}/import/${r.import.id}`,
  );
}

export async function applyImportAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  const importId = str(formData, "importId");
  const mapping = JSON.parse(str(formData, "mapping")) as ColumnMapping;
  const dateFormat = (str(formData, "dateFormat") || "auto") as DateFormat;
  const labels = JSON.parse(str(formData, "labels")) as string[];
  const labelMap = Object.fromEntries(labels.map((l, i) => [l, str(formData, `label-${i}`) || null]));
  await run(
    `/flows/${flowId}/import/${importId}${q({ mapping: JSON.stringify(mapping), dateFormat })}`,
    () =>
      api<{ summary: { days: number; unmatched: string[] } }>(`/v1/imports/${importId}/apply`, {
        method: "POST",
        body: JSON.stringify({ mapping, dateFormat, labelMap }),
      }),
    (r) => `Saved ${r.summary.days} day${r.summary.days === 1 ? "" : "s"} of numbers${r.summary.unmatched.length ? ` (${r.summary.unmatched.length} steps skipped)` : ""}.`,
    () => `/flows/${flowId}`,
  );
}

export async function syncTableauAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  await run(
    safeBack(str(formData, "back"), `/flows/${flowId}`),
    () => api<{ summary: { days: number } }>(`/v1/flows/${flowId}/sync-tableau`, { method: "POST" }),
    (r) => `Synced from Tableau: ${r.summary.days} days.`,
  );
}

/* ---------------- paths ---------------- */

function pathBody(formData: FormData) {
  return {
    name: str(formData, "name"),
    description: str(formData, "description") || null,
    segment: str(formData, "segment") || null,
    nodeIds: formData.getAll("nodeIds").map(String),
  };
}

export async function createPathAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  await run(
    `/flows/${flowId}/paths`,
    () => api<{ path: { id: string } }>(`/v1/flows/${flowId}/paths`, { method: "POST", body: JSON.stringify(pathBody(formData)) }),
    "Path added.",
    (r) => `/flows/${flowId}?path=${r.path.id}`,
  );
}

export async function updatePathAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  await run(`/flows/${flowId}/paths`, () => post(`/v1/paths/${str(formData, "id")}`, pathBody(formData), "PATCH"), "Path saved.");
}

export async function deletePathAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  await run(`/flows/${flowId}/paths`, () => post(`/v1/paths/${str(formData, "id")}`, undefined, "DELETE"), "Path removed.");
}

/* ---------------- step screens & ideas ---------------- */

export async function addStepScreenAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  const nodeId = str(formData, "nodeId");
  await run(
    `/flows/${flowId}/steps/${nodeId}`,
    () =>
      post(`/v1/flows/${flowId}/steps/${nodeId}/screens`, {
        screenNodeId: str(formData, "screenNodeId"),
        platform: str(formData, "platform") || "all",
        label: str(formData, "label") || null,
      }),
    "Screen added to this step.",
  );
}

export async function removeStepScreenAction(formData: FormData) {
  await run(safeBack(str(formData, "back"), "/flows"), () => post(`/v1/step-screens/${str(formData, "id")}`, undefined, "DELETE"), "Screen removed from this step.");
}

export async function createIdeaAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  const nodeId = str(formData, "nodeId");
  await run(
    `/flows/${flowId}/steps/${nodeId}`,
    () =>
      post(`/v1/flows/${flowId}/steps/${nodeId}/ideas`, {
        statement: str(formData, "statement"),
        expected: str(formData, "expected") || null,
        figmaUrl: str(formData, "figmaUrl") || null,
      }),
    "Idea added.",
  );
}

export async function updateIdeaAction(formData: FormData) {
  const back = safeBack(str(formData, "back"), "/flows");
  const status = str(formData, "status") as IdeaStatus;
  const shippedAt = str(formData, "shippedAt") || null;
  await run(
    back,
    () => post(`/v1/ideas/${str(formData, "id")}`, { status, shippedAt, link: back.split("?")[0] }, "PATCH"),
    status === "shipped" ? "Marked as shipped. Loupe will measure before vs after." : "Idea updated.",
  );
}

export async function deleteIdeaAction(formData: FormData) {
  await run(safeBack(str(formData, "back"), "/flows"), () => post(`/v1/ideas/${str(formData, "id")}`, undefined, "DELETE"), "Idea deleted.");
}

/* ---------------- research ---------------- */

export async function addNoteAction(formData: FormData) {
  const back = safeBack(str(formData, "back"), "/research");
  await run(
    back,
    () =>
      api<{ note: { status: string } }>("/v1/research", {
        method: "POST",
        body: JSON.stringify({ text: str(formData, "text"), sourceLabel: str(formData, "sourceLabel") || null, nodeId: str(formData, "nodeId") || null }),
      }),
    (r) => (r.note.status === "suggested" ? "Note added, with a suggested step to confirm." : "Note added."),
  );
}

export async function importNotesAction(formData: FormData) {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) redirect("/research" + q({ error: "Choose a CSV file first." }));
  const csv = await file.text();
  await run(
    "/research",
    () => api<{ added: number; suggested: number }>("/v1/research/import", { method: "POST", body: JSON.stringify({ csv, source: str(formData, "source") || null }) }),
    (r) => `Imported ${r.added} notes; ${r.suggested} have a suggested step to confirm.`,
  );
}

export async function linkNoteAction(formData: FormData) {
  const raw = str(formData, "nodeId");
  const nodeId = raw === "keep" ? "keep" : raw || null;
  await run(safeBack(str(formData, "back"), "/research"), () => post(`/v1/research/${str(formData, "id")}/link`, { nodeId }), nodeId ? "Linked." : "Unlinked.");
}

export async function deleteNoteAction(formData: FormData) {
  await run(safeBack(str(formData, "back"), "/research"), () => post(`/v1/research/${str(formData, "id")}`, undefined, "DELETE"), "Note deleted.");
}

/* ---------------- comments & notifications ---------------- */

export async function addCommentAction(formData: FormData) {
  const back = safeBack(str(formData, "back"), "/flows");
  await run(
    back,
    () =>
      post("/v1/comments", {
        targetType: str(formData, "targetType"),
        targetId: str(formData, "targetId"),
        parentId: str(formData, "parentId") || null,
        body: str(formData, "body"),
        link: back.split("?")[0],
      }),
    str(formData, "parentId") ? "Reply posted." : "Comment posted.",
  );
}

export async function resolveCommentAction(formData: FormData) {
  const resolved = str(formData, "resolved") === "1";
  await run(safeBack(str(formData, "back"), "/flows"), () => post(`/v1/comments/${str(formData, "id")}/resolve`, { resolved }), resolved ? "Thread resolved." : "Thread reopened.");
}

export async function deleteCommentAction(formData: FormData) {
  await run(safeBack(str(formData, "back"), "/flows"), () => post(`/v1/comments/${str(formData, "id")}`, undefined, "DELETE"), "Comment deleted.");
}

export async function markReadAction() {
  await run("/activity", () => post("/v1/notifications/read"), "All caught up.");
}
