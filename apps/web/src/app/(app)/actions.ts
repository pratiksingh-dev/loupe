"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { api, ApiError } from "@/lib/api";

const q = (params: Record<string, string>) => `?${new URLSearchParams(params)}`;
const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
// redirect() throws a special error; let it through.
const isRedirect = (e: unknown) => typeof e === "object" && e !== null && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT");

export async function importFile(formData: FormData) {
  const file = String(formData.get("file") ?? "").trim();
  const back = String(formData.get("back") ?? "/files");
  if (!file) redirect(back + q({ error: "Paste a Figma file link first." }));
  let flows = 0;
  try {
    const res = await api<{ sync: { flows: number; name: string } }>("/v1/design-sources", { method: "POST", body: JSON.stringify({ file }) });
    flows = res.sync.flows;
  } catch (e) {
    if (isRedirect(e)) throw e;
    redirect(back + q({ error: message(e, "Import failed.") }));
  }
  revalidatePath("/", "layout");
  redirect(
    (flows > 0 ? "/flows" : "/files") +
      q({ toast: flows > 0 ? `Imported ${flows} flow${flows > 1 ? "s" : ""}.` : "File imported. Add a prototype flow in Figma, then re-sync." }),
  );
}

export async function resyncFile(formData: FormData) {
  const id = String(formData.get("id"));
  const back = String(formData.get("back") ?? "/files");
  try {
    await api(`/v1/design-sources/${id}/sync`, { method: "POST" });
  } catch (e) {
    if (isRedirect(e)) throw e;
    redirect(back + q({ error: message(e, "Re-sync failed.") }));
  }
  revalidatePath("/", "layout");
  redirect(back + q({ toast: "Up to date with Figma." }));
}

export async function deleteFile(formData: FormData) {
  const id = String(formData.get("id"));
  try {
    await api(`/v1/design-sources/${id}`, { method: "DELETE" });
  } catch (e) {
    if (isRedirect(e)) throw e;
    redirect("/files" + q({ error: message(e, "Couldn't remove the file.") }));
  }
  revalidatePath("/", "layout");
  redirect("/files" + q({ toast: "File removed from Loupe." }));
}

export async function disconnect(formData: FormData) {
  const id = String(formData.get("id"));
  try {
    await api(`/v1/integrations/${id}`, { method: "DELETE" });
  } catch (e) {
    if (isRedirect(e)) throw e;
    redirect("/integrations" + q({ error: message(e, "Couldn't disconnect.") }));
  }
  revalidatePath("/", "layout");
  redirect("/integrations" + q({ toast: "Disconnected. Your imported files are kept." }));
}

export async function updateProfile(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  try {
    await api("/v1/me", { method: "PATCH", body: JSON.stringify({ name }) });
  } catch (e) {
    if (isRedirect(e)) throw e;
    redirect("/settings" + q({ error: message(e, "Couldn't save.") }));
  }
  revalidatePath("/", "layout");
  redirect("/settings" + q({ toast: "Profile saved." }));
}

export async function updateWorkspace(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  try {
    await api("/v1/workspace", { method: "PATCH", body: JSON.stringify({ name }) });
  } catch (e) {
    if (isRedirect(e)) throw e;
    redirect("/settings" + q({ error: message(e, "Couldn't save.") }));
  }
  revalidatePath("/", "layout");
  redirect("/settings" + q({ toast: "Workspace renamed." }));
}

export async function deleteAccount(formData: FormData) {
  if (String(formData.get("confirm")) !== "DELETE") redirect("/settings" + q({ error: 'Type DELETE to confirm.' }));
  try {
    await api("/v1/me", { method: "DELETE" });
  } catch (e) {
    if (isRedirect(e)) throw e;
    redirect("/settings" + q({ error: message(e, "Couldn't delete the account.") }));
  }
  redirect("/?deleted=1");
}
