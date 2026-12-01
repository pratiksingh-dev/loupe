"use server";

import { redirect } from "next/navigation";
import { api, ApiError } from "@/lib/api";

function errorRedirect(e: unknown, extra: Record<string, string> = {}): never {
  const msg = e instanceof ApiError ? e.message : "Something went wrong.";
  redirect(`/figma?${new URLSearchParams({ ...extra, error: msg })}`);
}

export async function importFile(formData: FormData) {
  const file = String(formData.get("file") ?? "").trim();
  if (!file) redirect("/figma?error=" + encodeURIComponent("Paste a Figma file link first."));
  let sourceId: string;
  try {
    const res = await api<{ source: { id: string } }>("/v1/design-sources", {
      method: "POST",
      body: JSON.stringify({ file }),
    });
    sourceId = res.source.id;
  } catch (e) {
    errorRedirect(e);
  }
  redirect(`/figma?source=${sourceId}&imported=1`);
}

export async function resyncFile(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  try {
    await api(`/v1/design-sources/${id}/sync`, { method: "POST" });
  } catch (e) {
    errorRedirect(e, { source: id });
  }
  redirect(`/figma?source=${id}&synced=1`);
}
