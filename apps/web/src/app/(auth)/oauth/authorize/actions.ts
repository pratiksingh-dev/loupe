"use server";

import { redirect } from "next/navigation";
import { api, ApiError } from "@/lib/api";

const FIELDS = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

/** Allow or deny an app's request to read this workspace; the API says where to send the person next. */
export async function decideConnectionAction(formData: FormData) {
  const params: Record<string, string> = {};
  for (const k of FIELDS) {
    const v = formData.get(k);
    if (typeof v === "string" && v) params[k] = v;
  }
  const decision = formData.get("decision") === "allow" ? "allow" : "deny";
  const orgId = String(formData.get("orgId") ?? "") || undefined;
  let target: string;
  try {
    ({ redirect: target } = await api<{ redirect: string }>("/v1/oauth-server/approve", {
      method: "POST",
      body: JSON.stringify({ ...params, orgId, decision }),
    }));
  } catch (e) {
    const problem = e instanceof ApiError ? e.message : "Something went wrong.";
    redirect(`/oauth/authorize?${new URLSearchParams({ ...params, problem })}`);
  }
  redirect(target);
}
