import { IntegrationError, type Credentials, type ReportAdapter, type ReportViewDTO } from "../types.js";

/**
 * Tableau (Cloud or Server) through its REST API with a personal access token.
 * Read-only in use: sign in, list views, download a view's data as CSV.
 * Credentials: serverUrl, site (content URL; "" = Default), tokenName, tokenSecret.
 */
export const TABLEAU_API_VERSION = "3.21";

type Fetch = typeof fetch;

export function normalizeServerUrl(input: string): string | null {
  try {
    const u = new URL(input.trim());
    if (u.protocol !== "https:" && u.hostname !== "localhost") return null;
    return u.origin;
  } catch {
    return null;
  }
}

function fail(kind: IntegrationError["kind"], userMessage: string, detail: string): never {
  throw new IntegrationError("tableau", kind, userMessage, detail);
}

async function call(f: Fetch, url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await f(url, init);
  } catch (e) {
    fail("unavailable", `Could not reach Tableau at ${new URL(url).host}.`, (e as Error).message);
  }
  if (res.ok) return res;
  const text = await res.text().catch(() => "");
  const detail = text.match(/"detail"\s*:\s*"([^"]+)"/)?.[1] ?? text.slice(0, 200);
  if (res.status === 401) fail("auth", "Tableau didn't accept that token. Check the token name, secret and site.", detail);
  if (res.status === 403) fail("access", "That Tableau account can't open this view.", detail);
  if (res.status === 404) fail("access", "Tableau couldn't find that site or view.", detail);
  if (res.status === 429) fail("rate_limit", "Tableau is rate limiting requests. Try again in a minute.", detail);
  fail("unavailable", `Tableau answered ${res.status}${detail ? `: ${detail}` : ""}.`, detail);
}

interface Session {
  base: string;
  siteId: string;
  headers: Record<string, string>;
}

export async function withTableau<T>(creds: Credentials, fn: (s: Session) => Promise<T>, f: Fetch = fetch): Promise<T> {
  const server = normalizeServerUrl(creds.serverUrl ?? "");
  if (!server) fail("auth", "The Tableau server URL should look like https://prod-useast-a.online.tableau.com.", "bad url");
  if (!creds.tokenName || !creds.tokenSecret) fail("auth", "Add the token name and secret.", "missing token");
  const base = `${server}/api/${creds.apiVersion || TABLEAU_API_VERSION}`;
  const res = await call(f, `${base}/auth/signin`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      credentials: {
        personalAccessTokenName: creds.tokenName,
        personalAccessTokenSecret: creds.tokenSecret,
        site: { contentUrl: creds.site ?? "" },
      },
    }),
  });
  const body = (await res.json()) as { credentials: { token: string; site: { id: string } } };
  const headers = { "x-tableau-auth": body.credentials.token, accept: "application/json" };
  try {
    return await fn({ base, siteId: body.credentials.site.id, headers });
  } finally {
    f(`${base}/auth/signout`, { method: "POST", headers }).catch(() => {});
  }
}

export function createTableauAdapter(f: Fetch = (...a) => fetch(...a)): ReportAdapter {
  return {
    meta: {
      id: "tableau",
      name: "Tableau",
      kind: "reports",
      capabilities: ["reports", "funnels"],
      auth: "apiKey",
      credentialFields: [
        { key: "serverUrl", label: "Server URL", secret: false },
        { key: "site", label: "Site", secret: false },
        { key: "tokenName", label: "Token name", secret: false },
        { key: "tokenSecret", label: "Token secret", secret: true },
      ],
    },
    async testConnection(creds) {
      try {
        await withTableau(creds, async () => undefined, f);
        return { ok: true };
      } catch (e) {
        return { ok: false, message: e instanceof IntegrationError ? e.userMessage : (e as Error).message };
      }
    },
    listViews(creds) {
      return withTableau(
        creds,
        async ({ base, siteId, headers }) => {
          const out: ReportViewDTO[] = [];
          for (let page = 1; page <= 10; page++) {
            const res = await call(f, `${base}/sites/${siteId}/views?pageSize=200&pageNumber=${page}&fields=_default_,workbook.name`, { headers });
            const b = (await res.json()) as {
              views?: { view?: { id: string; name: string; workbook?: { name?: string } }[] };
              pagination?: { totalAvailable: string };
            };
            for (const v of b.views?.view ?? []) out.push({ id: v.id, name: v.name, group: v.workbook?.name ?? null });
            if (out.length >= Number(b.pagination?.totalAvailable ?? 0)) break;
          }
          return out.sort((a, b) => `${a.group} ${a.name}`.localeCompare(`${b.group} ${b.name}`));
        },
        f,
      );
    },
    viewCsv(creds, viewId) {
      return withTableau(
        creds,
        async ({ base, siteId, headers }) => {
          const res = await call(f, `${base}/sites/${siteId}/views/${encodeURIComponent(viewId)}/data?maxAge=1`, {
            headers: { ...headers, accept: "text/csv" },
          });
          return res.text();
        },
        f,
      );
    },
  };
}

export const tableauAdapter = createTableauAdapter();
