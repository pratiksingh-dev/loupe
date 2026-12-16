"use server";

import { redirect } from "next/navigation";
import { api, ApiError } from "@/lib/api";

export async function approvePluginAction(formData: FormData) {
  const code = String(formData.get("code") ?? "").trim().toUpperCase();
  const orgId = String(formData.get("orgId") ?? "") || undefined;
  try {
    await api(`/v1/plugin/pairings/${encodeURIComponent(code)}/approve`, { method: "POST", body: JSON.stringify({ orgId }) });
  } catch (e) {
    redirect(`/figma/connect?${new URLSearchParams({ code, problem: e instanceof ApiError ? e.message : "Something went wrong." })}`);
  }
  redirect(`/figma/connect?${new URLSearchParams({ code, done: "1" })}`);
}
