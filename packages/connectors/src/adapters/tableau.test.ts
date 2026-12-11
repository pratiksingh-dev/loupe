import { describe, expect, it } from "vitest";
import { IntegrationError } from "../types.js";
import { createTableauAdapter, normalizeServerUrl } from "./tableau.js";

const creds = { serverUrl: "https://prod.online.tableau.com/#/site/x", site: "acme", tokenName: "loupe", tokenSecret: "s3cret" };

function fakeTableau(overrides: Record<string, (init?: RequestInit) => Response> = {}) {
  const calls: string[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push(`${init?.method ?? "GET"} ${u}`);
    for (const [k, h] of Object.entries(overrides)) if (u.includes(k)) return h(init);
    if (u.endsWith("/auth/signin")) return Response.json({ credentials: { token: "tok", site: { id: "site-1" } } });
    if (u.endsWith("/auth/signout")) return new Response(null, { status: 204 });
    if (u.includes("/views?")) return Response.json({ views: { view: [{ id: "v2", name: "Funnel", workbook: { name: "B" } }, { id: "v1", name: "Daily", workbook: { name: "A" } }] }, pagination: { totalAvailable: "2" } });
    if (u.includes("/views/v1/data")) return new Response("Day,Step,Users\n2026-12-01,Cart,100\n");
    return new Response("nope", { status: 500 });
  }) as typeof fetch;
  return { f, calls };
}

describe("tableau adapter", () => {
  it("normalizes server URLs and rejects plain http", () => {
    expect(normalizeServerUrl("https://prod.online.tableau.com/#/site/x/views")).toBe("https://prod.online.tableau.com");
    expect(normalizeServerUrl("http://tableau.example.com")).toBeNull();
    expect(normalizeServerUrl("not a url")).toBeNull();
  });

  it("signs in with the token, lists views sorted by workbook, signs out", async () => {
    const { f, calls } = fakeTableau();
    const views = await createTableauAdapter(f).listViews(creds);
    expect(views.map((v) => v.id)).toEqual(["v1", "v2"]);
    expect(calls[0]).toBe("POST https://prod.online.tableau.com/api/3.21/auth/signin");
    expect(calls[1]).toContain("/sites/site-1/views?");
    await new Promise((r) => setTimeout(r, 0));
    expect(calls.at(-1)).toContain("/auth/signout");
  });

  it("downloads a view as CSV", async () => {
    const { f } = fakeTableau();
    expect(await createTableauAdapter(f).viewCsv(creds, "v1")).toContain("Cart,100");
  });

  it("turns a rejected token into a helpful auth error", async () => {
    const { f } = fakeTableau({ "/auth/signin": () => new Response('{"error":{"detail":"Signin failed"}}', { status: 401 }) });
    const a = createTableauAdapter(f);
    await expect(a.listViews(creds)).rejects.toBeInstanceOf(IntegrationError);
    expect(await a.testConnection(creds)).toEqual({ ok: false, message: expect.stringContaining("didn't accept") });
  });
});
