import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

/** Server-side API client: forwards the user's session cookie to the Loupe API. */
export const API_URL = (process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit & { allowAnonymous?: boolean } = {}): Promise<T> {
  const { allowAnonymous, ...rest } = init;
  const headers = new Headers(rest.headers);
  const jar = await cookies();
  const cookieHeader = jar
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
  if (cookieHeader) headers.set("cookie", cookieHeader);
  if (rest.body) headers.set("content-type", "application/json");

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...rest, headers, cache: "no-store" });
  } catch {
    throw new ApiError(0, "Can't reach Loupe right now. Please try again in a few seconds.");
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (res.status === 401 && !allowAnonymous) redirect("/login");
  if (res.status === 403 && body.error === "EMAIL_NOT_VERIFIED") redirect("/verify-email");
  if (!res.ok) throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`);
  return body as T;
}

/* ---------- response types ---------- */

export interface ServerConfig {
  auth: { enabled: boolean; email: boolean; emailVerification: boolean; google: boolean; figma: boolean };
  adapters: AdapterMeta[];
}
export interface AdapterMeta {
  id: string;
  name: string;
  kind: string;
  capabilities: string[];
  configured: boolean;
}
export interface Me {
  user: { id: string; name: string; email: string; image?: string | null };
  workspace: { id: string; name: string; role: "owner" | "member" };
  overview: { figmaConnected: boolean; integrations: number; files: number; flows: number };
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
  createdAt: string;
}
export interface FlowStep {
  id: string;
  name: string;
  thumbnailUrl: string | null;
}
export interface FlowSummary {
  id: string;
  name: string;
  source: { id: string; name: string; externalKey: string; lastSyncedAt: string | null };
  screens: number;
  branches: number;
  preview: FlowStep[];
}
export interface FlowDetail extends Omit<FlowSummary, "preview"> {
  steps: FlowStep[];
  edges: { from: string; to: string; trigger?: string }[];
  mainPath: FlowStep[];
  sideScreens: FlowStep[];
}

export const getMe = () => api<Me>("/v1/me");
export const getServerConfig = () => api<ServerConfig>("/v1/config", { allowAnonymous: true });
