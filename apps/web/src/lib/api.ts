import "server-only";

/** Server-side API client. The access password never reaches the browser. */
export const API_URL = (process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const password = process.env.LOUPE_ACCESS_PASSWORD;
  if (password) headers.set("authorization", `Bearer ${password}`);
  if (init.body) headers.set("content-type", "application/json");

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...init, headers, cache: "no-store" });
  } catch {
    throw new ApiError(0, "Can't reach the Loupe API. It may be waking up — try again in a few seconds.");
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, body.error ?? `API error ${res.status}`);
  return body as T;
}

/* ---------- response types ---------- */

export interface AdapterMeta {
  id: string;
  name: string;
  kind: string;
  capabilities: string[];
  configured: boolean;
}
export interface Integration {
  id: string;
  adapterId: string;
  displayName: string | null;
  createdAt: string;
}
export interface DesignSource {
  id: string;
  name: string;
  externalKey: string;
  version: string | null;
  syncStatus: "pending" | "syncing" | "ok" | "error";
  syncError: string | null;
  lastSyncedAt: string | null;
}
export interface FlowView {
  id: string;
  name: string;
  steps: { id: string; name: string; thumbnailUrl: string | null }[];
  edges: { from: string; to: string; trigger?: string }[];
}
