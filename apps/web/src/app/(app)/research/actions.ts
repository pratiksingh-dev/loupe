"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { api, ApiError } from "@/lib/api";

const isRedirect = (e: unknown) =>
  typeof e === "object" && e !== null && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT");
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const withParam = (url: string, params: Record<string, string>) => `${url}${url.includes("?") ? "&" : "?"}${new URLSearchParams(params)}`;
const message = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong.");

async function run<T>(back: string, call: () => Promise<T>, toast: string, next?: (r: T) => string): Promise<never> {
  let res: T;
  try {
    res = await call();
  } catch (e) {
    if (isRedirect(e)) throw e;
    redirect(withParam(back, { error: message(e) }));
  }
  revalidatePath("/research", "layout");
  redirect(withParam(next ? next(res) : back, { toast }));
}

/* ---------------- studies ---------------- */

/** Save a study from the editor. Returns an error message instead of redirecting, so the editor keeps the work. */
export async function saveStudyAction(id: string | null, study: unknown): Promise<{ error: string } | never> {
  let target: string;
  try {
    if (id) {
      await api(`/v1/studies/${id}`, { method: "PUT", body: JSON.stringify(study) });
      target = id;
    } else {
      target = (await api<{ study: { id: string } }>("/v1/studies", { method: "POST", body: JSON.stringify(study) })).study.id;
    }
  } catch (e) {
    if (isRedirect(e)) throw e;
    return { error: message(e) };
  }
  revalidatePath("/research", "layout");
  redirect(withParam(`/research/studies/${target}`, { toast: "Study saved." }));
}

export async function deleteStudyAction(formData: FormData) {
  const id = str(formData, "id");
  await run(`/research/studies/${id}`, () => api(`/v1/studies/${id}`, { method: "DELETE" }), "Study deleted.", () => "/research");
}

export async function addSampleResearchAction() {
  await run("/research", () => api<{ created: number }>("/v1/research/sample", { method: "POST" }), "Sample studies added.");
}

export interface DraftedFinding {
  statement: string;
  detail?: string | null;
  flowId: string | null;
  nodeId: string | null;
  quotes: { quote: string; speaker?: string | null; at?: string | null }[];
}

/** Free AI: draft findings from pasted material. Nothing is saved until the researcher saves the study. */
export async function draftFindingsAction(text: string, flowIds: string[]) {
  try {
    return {
      ok: true as const,
      ...(await api<{ findings: DraftedFinding[]; suggestions: { text: string; finding: number | null }[] }>("/v1/research/draft-findings", {
        method: "POST",
        body: JSON.stringify({ text, flowIds }),
      })),
    };
  } catch (e) {
    if (isRedirect(e)) throw e;
    return { ok: false as const, error: message(e) };
  }
}

/* ---------------- requests ---------------- */

export async function createRequestAction(formData: FormData) {
  const about = str(formData, "about");
  const body = {
    type: str(formData, "type"),
    question: str(formData, "question"),
    decision: str(formData, "decision") || null,
    context: str(formData, "context") || null,
    flowId: about === "flow" ? str(formData, "flowId") || null : null,
    nodeIds: about === "flow" ? formData.getAll("nodeIds").map(String).filter(Boolean) : [],
    featureName: about === "feature" ? str(formData, "featureName") || null : null,
    neededBy: str(formData, "neededBy") || null,
    priority: str(formData, "priority") || "normal",
  };
  await run("/research/requests/new", () => api("/v1/research/requests", { method: "POST", body: JSON.stringify(body) }), "Request sent to the research team.", () => "/research/requests");
}

export async function updateRequestAction(formData: FormData) {
  const id = str(formData, "id");
  const patch: Record<string, string | null> = {};
  if (formData.has("status")) patch.status = str(formData, "status");
  if (formData.has("assigneeId")) patch.assigneeId = str(formData, "assigneeId") || null;
  await run("/research/requests", () => api(`/v1/research/requests/${id}`, { method: "PATCH", body: JSON.stringify(patch) }), "Request updated.");
}

export async function startStudyAction(formData: FormData) {
  const id = str(formData, "id");
  await run(
    "/research/requests",
    () => api<{ study: { id: string } }>(`/v1/research/requests/${id}/start`, { method: "POST" }),
    "Study started from the request. Add the details.",
    (r) => `/research/studies/${r.study.id}/edit`,
  );
}
