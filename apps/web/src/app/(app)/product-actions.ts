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
/** Add query params to a path, keeping any #fragment at the end. */
const withParam = (url: string, params: Record<string, string>) => {
  const [path, hash] = url.split("#", 2) as [string, string | undefined];
  return `${path}${path.includes("?") ? "&" : "?"}${new URLSearchParams(params)}${hash ? `#${hash}` : ""}`;
};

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
  const skipTabs = formData.has("skipTabs") ? (JSON.parse(str(formData, "skipTabs")) as string[]) : undefined;
  const labelMap = Object.fromEntries(labels.map((l, i) => [l, str(formData, `label-${i}`) || null]));
  const autoSync = formData.has("sheet") ? str(formData, "autoSync") === "1" : undefined;
  await run(
    `/flows/${flowId}/import/${importId}${q({ mapping: JSON.stringify(mapping), dateFormat, ...(skipTabs ? { skipTabs: JSON.stringify(skipTabs) } : {}) })}`,
    () =>
      api<{ summary: { days: number; unmatched: string[] } }>(`/v1/imports/${importId}/apply`, {
        method: "POST",
        body: JSON.stringify({ mapping, dateFormat, labelMap, skipTabs, autoSync }),
      }),
    (r) => `Saved ${r.summary.days} ${r.summary.days === 1 ? "period" : "periods"} of numbers${r.summary.unmatched.length ? ` (${r.summary.unmatched.length} steps skipped)` : ""}.`,
    () => `/flows/${flowId}`,
  );
}

export async function importSheetAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  const link = str(formData, "link");
  const back = safeBack(str(formData, "back"), `/flows/${flowId}/import?source=sheets`);
  if (!flowId) redirect(withParam(back, { error: "Pick the flow this sheet's numbers belong to." }));
  if (!link) redirect(withParam(back, { error: "Paste the link of your Google Sheet." }));
  await run(
    back,
    () => api<{ import: { id: string } }>(`/v1/flows/${flowId}/imports`, { method: "POST", body: JSON.stringify({ source: "sheets", link }) }),
    "Sheet read. Check the columns and tabs.",
    (r) => `/flows/${flowId}/import/${r.import.id}`,
  );
}

export async function syncSheetAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  await run(
    safeBack(str(formData, "back"), `/flows/${flowId}`),
    () => api<{ summary: { days: number; tabs?: string[] } }>(`/v1/imports/${str(formData, "importId")}/sync`, { method: "POST" }),
    (r) => `Synced from Google Sheets${r.summary.tabs ? `: ${r.summary.tabs.length} tabs` : ""}.`,
  );
}

export async function removeSheetAction(formData: FormData) {
  await run(
    safeBack(str(formData, "back"), "/integrations"),
    () => post(`/v1/imports/${str(formData, "importId")}`, undefined, "DELETE"),
    "Sheet removed. Numbers already brought in stay on the flow.",
  );
}

export async function setAutoSyncAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  const on = str(formData, "autoSync") === "1";
  await run(
    safeBack(str(formData, "back"), `/flows/${flowId}`),
    () => post(`/v1/imports/${str(formData, "importId")}`, { autoSync: on }, "PATCH"),
    on ? "This sheet now syncs every few hours." : "Automatic sync is off.",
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
        screenNodeId: str(formData, "screenNodeId") || null,
        platform: str(formData, "platform") || "all",
        label: [str(formData, "kind"), str(formData, "label")].filter(Boolean).join(" · ") || null,
      }),
    "Added to this step.",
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
  const back = safeBack(str(formData, "back"), "/research/notes");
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
  if (!(file instanceof File) || file.size === 0) redirect("/research/notes" + q({ error: "Choose a CSV file first." }));
  const csv = await file.text();
  await run(
    "/research/notes",
    () => api<{ added: number; suggested: number }>("/v1/research/import", { method: "POST", body: JSON.stringify({ csv, source: str(formData, "source") || null }) }),
    (r) => `Imported ${r.added} notes; ${r.suggested} have a suggested step to confirm.`,
  );
}

export async function linkNoteAction(formData: FormData) {
  const raw = str(formData, "nodeId");
  const nodeId = raw === "keep" ? "keep" : raw || null;
  await run(safeBack(str(formData, "back"), "/research/notes"), () => post(`/v1/research/${str(formData, "id")}/link`, { nodeId }), nodeId ? "Linked." : "Unlinked.");
}

export async function deleteNoteAction(formData: FormData) {
  await run(safeBack(str(formData, "back"), "/research/notes"), () => post(`/v1/research/${str(formData, "id")}`, undefined, "DELETE"), "Note deleted.");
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

/* ---------------- building flows ---------------- */

/** One step name per line, in funnel order. */
const stepLines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => ({ name: l }));

/** Steps picked from Figma screens (name + frame per step), else one per line of text. */
const formSteps = (formData: FormData) => {
  const frames = formData.getAll("stepFrame").map(String);
  if (!frames.length) return stepLines(str(formData, "steps"));
  const names = formData.getAll("stepName").map((n) => String(n).trim());
  return frames.map((figmaNodeId, i) => ({ name: names[i] || "Step", figmaNodeId }));
};

export async function createFlowAction(formData: FormData) {
  const from = str(formData, "from");
  if (from) {
    await run(
      "/flows",
      () => api<{ flow: { id: string } }>(`/v1/flows/${from}/copy`, { method: "POST" }),
      "Editable copy made. Change anything you like.",
      (r) => `/flows/${r.flow.id}/edit`,
    );
  }
  await run(
    "/flows?new=1",
    () =>
      api<{ flow: { id: string } }>("/v1/flows", {
        method: "POST",
        body: JSON.stringify({ name: str(formData, "name"), area: str(formData, "area") || null, steps: formSteps(formData) }),
      }),
    "Flow created. Add Figma screens, states and personas.",
    (r) => `/flows/${r.flow.id}/edit`,
  );
}

export async function copyFlowAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  await run(
    `/flows/${flowId}`,
    () => api<{ flow: { id: string } }>(`/v1/flows/${flowId}/copy`, { method: "POST" }),
    "Editable copy made. Its numbers came along.",
    (r) => `/flows/${r.flow.id}/edit`,
  );
}

export async function updateFlowAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  await run(
    safeBack(str(formData, "back"), `/flows/${flowId}/edit`),
    () => post(`/v1/flows/${flowId}`, { name: str(formData, "name") || undefined, area: str(formData, "area") || null }, "PATCH"),
    "Flow saved.",
  );
}

export async function deleteFlowAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  await run(safeBack(str(formData, "back"), `/flows/${flowId}`), () => post(`/v1/flows/${flowId}`, undefined, "DELETE"), "Flow deleted.", () => "/flows");
}

export async function archiveFlowAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  const archived = str(formData, "archived") === "1";
  await run(
    safeBack(str(formData, "back"), `/flows/${flowId}`),
    () => post(`/v1/flows/${flowId}/archive`, { archived }),
    archived ? "Flow archived. Find it under Flows → Archived." : "Flow restored.",
    () => (archived ? "/flows" : `/flows/${flowId}`),
  );
}

export async function addFlowStepAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  const place = str(formData, "place"); // "end" | "after:<id>" | "start" | "branch:<id>"
  const body: Record<string, unknown> = { name: str(formData, "name"), figmaNodeId: str(formData, "figmaNodeId") || null };
  if (place === "start") body.after = null;
  else if (place.startsWith("after:")) body.after = place.slice(6);
  else if (place.startsWith("branch:")) body.branchFrom = place.slice(7);
  await run(`/flows/${flowId}/edit`, () => post(`/v1/flows/${flowId}/steps`, body), "Step added.");
}

export async function updateFlowStepAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  const nodeId = str(formData, "nodeId");
  const body: Record<string, unknown> = {};
  if (formData.has("name")) body.name = str(formData, "name");
  if (formData.has("figmaNodeId")) body.figmaNodeId = str(formData, "figmaNodeId") || null;
  await run(
    safeBack(str(formData, "back"), `/flows/${flowId}/edit`),
    () => post(`/v1/flows/${flowId}/steps/${nodeId}`, body, "PATCH"),
    body.figmaNodeId === null ? "Screen removed from the step." : "Step saved.",
  );
}

export async function moveFlowStepAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  const to = str(formData, "to");
  await run(
    `/flows/${flowId}/edit`,
    () => post(`/v1/flows/${flowId}/steps/${str(formData, "nodeId")}/move`, { to: to.startsWith("branch:") ? { branchFrom: to.slice(7) } : to }),
    "Step moved.",
  );
}

export async function removeFlowStepAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  await run(`/flows/${flowId}/edit`, () => post(`/v1/flows/${flowId}/steps/${str(formData, "nodeId")}`, undefined, "DELETE"), "Step removed.");
}

/* ---------------- A/B tests ---------------- */

function experimentBody(formData: FormData) {
  const keys = formData.getAll("variantKey").map(String);
  const names = formData.getAll("variantName").map(String);
  const screens = formData.getAll("variantScreen").map(String);
  return {
    name: str(formData, "name"),
    hypothesis: str(formData, "hypothesis") || null,
    startedAt: str(formData, "startedAt"),
    endedAt: str(formData, "endedAt") || null,
    status: (str(formData, "status") || undefined) as "running" | "ended" | undefined,
    variants: keys
      .map((key, i) => ({ key: key.trim(), name: names[i]?.trim() || null, nodeId: screens[i] || null }))
      .filter((v) => v.key),
  };
}

export async function createExperimentAction(formData: FormData) {
  const flowId = str(formData, "flowId");
  const nodeId = str(formData, "nodeId");
  await run(`/flows/${flowId}/steps/${nodeId}`, () => post(`/v1/flows/${flowId}/steps/${nodeId}/experiments`, experimentBody(formData)), "A/B test added.");
}

export async function updateExperimentAction(formData: FormData) {
  await run(safeBack(str(formData, "back"), "/flows"), () => post(`/v1/experiments/${str(formData, "id")}`, experimentBody(formData), "PATCH"), "A/B test saved.");
}

export async function deleteExperimentAction(formData: FormData) {
  await run(safeBack(str(formData, "back"), "/flows"), () => post(`/v1/experiments/${str(formData, "id")}`, undefined, "DELETE"), "A/B test removed.");
}

export async function revokeMcpAction(formData: FormData) {
  await run("/integrations#claude", () => post(`/v1/mcp/connections/${str(formData, "id")}`, undefined, "DELETE"), "Disconnected.");
}
