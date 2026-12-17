import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { createTestDb } from "@loupe/db/testing";
import { AdapterRegistry, amplitudeAdapter, parseFigmaFileKey, type DesignAdapter } from "@loupe/connectors";
import { buildApp } from "./app.js";
import type { ApiConfig } from "./config.js";
import type { EmailMessage } from "@loupe/services";

const WEB = "https://web.test";

const fakeFigma: DesignAdapter = {
  meta: { id: "figma", name: "Figma", kind: "design", capabilities: ["design"], auth: "oauth" },
  parseFileKey: parseFigmaFileKey,
  testConnection: async () => ({ ok: true }),
  getSnapshot: async () => ({
    name: "Onboarding",
    version: "7",
    frames: [
      { externalId: "1:1", name: "Welcome", pageName: "P" },
      { externalId: "1:2", name: "Sign up", pageName: "P" },
    ],
    flows: [{ name: "Onboarding", startExternalId: "1:1", frameExternalIds: ["1:1", "1:2"], edges: [{ from: "1:1", to: "1:2" }] }],
  }),
  getThumbnails: async () => ({}),
  oauth: {
    authorizeUrl: (app, state) => `https://figma.test/oauth?client_id=${app.clientId}&state=${encodeURIComponent(state)}`,
    exchangeCode: async (_app, code) => {
      if (code !== "good-code") throw new Error("bad code");
      return { accessToken: "tok", refreshToken: "ref", accountId: "u1", accountName: "pratik" };
    },
    refresh: async () => ({ accessToken: "tok2" }),
  },
};

function config(overrides: Partial<ApiConfig> = {}): ApiConfig {
  return {
    encryptionKey: "encryption-key-for-tests-123",
    authSecret: "auth-secret-for-tests-0123456789abcdef",
    publicApiUrl: "https://api.test",
    webUrl: WEB,
    corsOrigins: [WEB],
    oauthApps: { figma: { clientId: "cid", clientSecret: "sec", redirectUri: "https://api.test/v1/oauth/figma/callback" } },
    email: { kind: "console", send: async () => {} }, // verification off unless devEmail
    ...overrides,
  };
}

describe("api without database", () => {
  it("reports health and config", async () => {
    const app = await buildApp({ config: config() });
    expect((await app.inject({ method: "GET", url: "/health" })).json()).toMatchObject({ status: "ok", db: "not_configured" });
    const cfg = (await app.inject({ method: "GET", url: "/v1/config" })).json();
    expect(cfg.auth.enabled).toBe(false);
    expect(cfg.adapters.map((a: { id: string }) => a.id)).toEqual(["figma", "amplitude", "tableau", "google-sheets"]);
  });
});

describe("api with database", () => {
  let app: FastifyInstance;
  let close: () => Promise<void>;

  beforeEach(async () => {
    const t = await createTestDb();
    close = t.close;
    app = await buildApp({
      db: t.db,
      config: config(),
      registry: new AdapterRegistry().register(fakeFigma).register(amplitudeAdapter),
    });
  });
  afterEach(async () => {
    await app.close();
    await close();
  });

  /** Sign up over HTTP (as the browser would via the web proxy) and return the session cookie. */
  async function signUp(email: string, name = "Ada Lovelace") {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/sign-up/email",
      headers: { origin: WEB, "content-type": "application/json" },
      payload: { email, password: "correct-horse-1", name },
    });
    expect(res.statusCode).toBe(200);
    const raw = res.headers["set-cookie"];
    const cookies = (Array.isArray(raw) ? raw : [raw]).filter(Boolean) as string[];
    return { cookie: cookies.map((c) => c.split(";")[0]).join("; ") };
  }

  const as = (cookie: string) => ({ cookie });

  it("requires a session for workspace routes", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/me" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/v1/me", headers: { cookie: "better-auth.session_token=nope" } })).statusCode).toBe(401);
  });

  it("signs up, returns me + empty overview, and signs out", async () => {
    const { cookie } = await signUp("ada@test.dev");
    const me = await app.inject({ method: "GET", url: "/v1/me", headers: as(cookie) });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      user: { email: "ada@test.dev", name: "Ada Lovelace" },
      workspace: { name: "Ada's workspace", role: "owner" },
      overview: { figmaConnected: false, files: 0, flows: 0 },
    });

    const out = await app.inject({ method: "POST", url: "/api/auth/sign-out", headers: { ...as(cookie), origin: WEB } });
    expect(out.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/v1/me", headers: as(cookie) })).statusCode).toBe(401);
  });

  it("signs in with email and password", async () => {
    await signUp("ada@test.dev");
    const bad = await app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      headers: { origin: WEB, "content-type": "application/json" },
      payload: { email: "ada@test.dev", password: "nope-nope-nope" },
    });
    expect(bad.statusCode).toBe(401);
    const good = await app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      headers: { origin: WEB, "content-type": "application/json" },
      payload: { email: "ada@test.dev", password: "correct-horse-1" },
    });
    expect(good.statusCode).toBe(200);
  });

  async function connectFigma(cookie: string) {
    const start = await app.inject({ method: "POST", url: "/v1/oauth/figma/start", headers: as(cookie) });
    expect(start.statusCode).toBe(200);
    const state = new URL(start.json().url).searchParams.get("state")!;
    return app.inject({ method: "GET", url: `/v1/oauth/figma/callback?code=good-code&state=${encodeURIComponent(state)}` });
  }

  it("connects Figma, imports a file, and keeps it private to the workspace", async () => {
    const ada = await signUp("ada@test.dev");
    const cb = await connectFigma(ada.cookie);
    expect(cb.statusCode).toBe(302);
    expect(cb.headers.location).toBe(`${WEB}/integrations?adapter=figma&connected=1`);

    const imp = await app.inject({
      method: "POST",
      url: "/v1/design-sources",
      headers: as(ada.cookie),
      payload: { file: "https://www.figma.com/design/AbC123xyz456/Onboarding" },
    });
    expect(imp.statusCode).toBe(200);

    const flows = (await app.inject({ method: "GET", url: "/v1/flows", headers: as(ada.cookie) })).json().flows;
    expect(flows).toHaveLength(1);
    // Screens are listed in the file's canvas order ("Welcome" before "Sign up"), not by name.
    const screens = (await app.inject({ method: "GET", url: "/v1/figma-screens", headers: as(ada.cookie) })).json().screens;
    expect(screens.map((x: { name: string }) => x.name)).toEqual(["Welcome", "Sign up"]);
    // A copy of the file (same name, another key) is listed after it, not mixed in.
    const copy = await app.inject({
      method: "POST",
      url: "/v1/design-sources",
      headers: as(ada.cookie),
      payload: { file: "https://www.figma.com/design/CoPy00000000/Onboarding" },
    });
    expect(copy.statusCode).toBe(200);
    const both = (await app.inject({ method: "GET", url: "/v1/figma-screens", headers: as(ada.cookie) })).json().screens;
    expect(both.map((x: { name: string }) => x.name)).toEqual(["Welcome", "Sign up", "Welcome", "Sign up"]);
    expect(new Set(both.slice(0, 2).map((x: { sourceId: string }) => x.sourceId)).size).toBe(1);
    expect(both[2].sourceId).toBe(copy.json().source.id);
    await app.inject({ method: "DELETE", url: `/v1/design-sources/${copy.json().source.id}`, headers: as(ada.cookie) });
    expect(flows[0]).toMatchObject({ name: "Onboarding", screens: 2, source: { name: "Onboarding" } });
    const detail = await app.inject({ method: "GET", url: `/v1/flows/${flows[0].id}`, headers: as(ada.cookie) });
    expect(detail.json().flow.steps.map((s: { name: string }) => s.name)).toEqual(["Welcome", "Sign up"]);

    // Archive hides a flow from the list; restore brings it back.
    const flowUrl = `/v1/flows/${flows[0].id}`;
    expect((await app.inject({ method: "POST", url: `${flowUrl}/archive`, headers: as(ada.cookie), payload: { archived: true } })).statusCode).toBe(200);
    const listed = (await app.inject({ method: "GET", url: "/v1/flows", headers: as(ada.cookie) })).json();
    expect(listed).toMatchObject({ flows: [], archivedCount: 1 });
    expect((await app.inject({ method: "GET", url: "/v1/flows?archived=1", headers: as(ada.cookie) })).json().flows[0].archivedAt).toBeTruthy();
    expect((await app.inject({ method: "GET", url: flowUrl, headers: as(ada.cookie) })).statusCode).toBe(200);
    await app.inject({ method: "POST", url: `${flowUrl}/archive`, headers: as(ada.cookie), payload: { archived: false } });
    expect((await app.inject({ method: "GET", url: "/v1/flows", headers: as(ada.cookie) })).json().flows).toHaveLength(1);

    // A second user sees none of it and can't reach it by id.
    const bob = await signUp("bob@test.dev", "Bob Builder");
    expect((await app.inject({ method: "GET", url: "/v1/flows", headers: as(bob.cookie) })).json().flows).toEqual([]);
    expect((await app.inject({ method: "GET", url: `/v1/flows/${flows[0].id}`, headers: as(bob.cookie) })).statusCode).toBe(404);
    const srcId = (await app.inject({ method: "GET", url: "/v1/design-sources", headers: as(ada.cookie) })).json().sources[0].id;
    expect((await app.inject({ method: "DELETE", url: `/v1/design-sources/${srcId}`, headers: as(bob.cookie) })).statusCode).toBe(404);

    // Deleting a Figma flow keeps it gone after the file is synced again.
    expect((await app.inject({ method: "DELETE", url: flowUrl, headers: as(bob.cookie) })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: flowUrl, headers: as(ada.cookie) })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: flowUrl, headers: as(ada.cookie) })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/v1/design-sources/${srcId}/sync`, headers: as(ada.cookie) })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/v1/flows", headers: as(ada.cookie) })).json()).toMatchObject({ flows: [], archivedCount: 0 });

    // Owner can delete their file.
    expect((await app.inject({ method: "DELETE", url: `/v1/design-sources/${srcId}`, headers: as(ada.cookie) })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/v1/flows", headers: as(ada.cookie) })).json().flows).toEqual([]);
  });

  it("connects Claude over OAuth (PKCE) and answers MCP tool calls about flows", async () => {
    const { createHash } = await import("node:crypto");
    const ada = await signUp("ada@test.dev");
    await app.inject({ method: "POST", url: "/v1/demo", headers: as(ada.cookie) });

    // Discovery
    expect((await app.inject({ method: "GET", url: "/.well-known/oauth-protected-resource/mcp" })).json()).toMatchObject({
      resource: "https://api.test/mcp",
      authorization_servers: ["https://api.test"],
    });
    const meta = (await app.inject({ method: "GET", url: "/.well-known/oauth-authorization-server" })).json();
    expect(meta.authorization_endpoint).toBe(`${WEB}/oauth/authorize`);
    const unauth = await app.inject({ method: "POST", url: "/mcp", payload: {} });
    expect(unauth.statusCode).toBe(401);
    expect(unauth.headers["www-authenticate"]).toContain('resource_metadata="https://api.test/.well-known/oauth-protected-resource/mcp"');

    // Registration
    expect((await app.inject({ method: "POST", url: "/oauth/register", payload: { redirect_uris: ["http://evil.example/cb"] } })).statusCode).toBe(400);
    const reg = await app.inject({ method: "POST", url: "/oauth/register", payload: { client_name: "Claude", redirect_uris: ["https://claude.test/api/mcp/auth_callback"] } });
    expect(reg.statusCode).toBe(201);
    const clientId = reg.json().client_id as string;

    // Consent (signed in on the web app)
    const verifier = "v".repeat(20) + "-verifier-for-tests-0123456789";
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const params = {
      client_id: clientId,
      redirect_uri: "https://claude.test/api/mcp/auth_callback",
      response_type: "code",
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: "xyz",
      resource: "https://api.test/mcp",
    };
    const req = await app.inject({ method: "GET", url: `/v1/oauth-server/request?${new URLSearchParams(params)}`, headers: as(ada.cookie) });
    expect(req.json()).toMatchObject({ app: "Claude", redirectHost: "claude.test", errorRedirect: null });
    const badRedirect = await app.inject({ method: "GET", url: `/v1/oauth-server/request?${new URLSearchParams({ ...params, redirect_uri: "https://evil.test/cb" })}`, headers: as(ada.cookie) });
    expect(badRedirect.statusCode).toBe(400);
    const denied = (await app.inject({ method: "POST", url: "/v1/oauth-server/approve", headers: as(ada.cookie), payload: { ...params, decision: "deny" } })).json();
    expect(denied.redirect).toContain("error=access_denied");
    const approved = (await app.inject({ method: "POST", url: "/v1/oauth-server/approve", headers: as(ada.cookie), payload: { ...params, decision: "allow" } })).json();
    const back = new URL(approved.redirect);
    expect(back.searchParams.get("state")).toBe("xyz");
    const code = back.searchParams.get("code")!;

    // Token exchange: wrong verifier fails and burns the code
    const form = (o: Record<string, string>) => ({
      method: "POST" as const,
      url: "/oauth/token",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams(o).toString(),
    });
    const bad = await app.inject(form({ grant_type: "authorization_code", code, client_id: clientId, redirect_uri: params.redirect_uri, code_verifier: "wrong".repeat(10) }));
    expect(bad.json().error).toBe("invalid_grant");
    const again = (await app.inject({ method: "POST", url: "/v1/oauth-server/approve", headers: as(ada.cookie), payload: { ...params, decision: "allow" } })).json();
    const code2 = new URL(again.redirect).searchParams.get("code")!;
    const tok = await app.inject(form({ grant_type: "authorization_code", code: code2, client_id: clientId, redirect_uri: params.redirect_uri, code_verifier: verifier }));
    expect(tok.statusCode).toBe(200);
    const { access_token, refresh_token } = tok.json();
    expect((await app.inject(form({ grant_type: "authorization_code", code: code2, client_id: clientId, code_verifier: verifier }))).statusCode).toBe(400);

    // MCP
    const rpc = (token: string, method: string, p: unknown = {}, id = 1) =>
      app.inject({
        method: "POST",
        url: "/mcp",
        headers: { authorization: `Bearer ${token}`, accept: "application/json, text/event-stream", "content-type": "application/json" },
        payload: { jsonrpc: "2.0", id, method, params: p },
      });
    const init = await rpc(access_token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.statusCode).toBe(200);
    expect(init.json().result.serverInfo.name).toBe("loupe");
    const tools = (await rpc(access_token, "tools/list")).json().result.tools.map((t: { name: string }) => t.name);
    expect(tools).toEqual(expect.arrayContaining(["list_flows", "get_flow", "get_funnel", "get_step", "list_experiments", "search_research", "recent_activity"]));
    const call = async (token: string, name: string, args: Record<string, unknown> = {}) => {
      const r = (await rpc(token, "tools/call", { name, arguments: args })).json().result;
      return { isError: !!r.isError, data: r.isError ? r.content[0].text : JSON.parse(r.content[0].text) };
    };
    const flows = (await call(access_token, "list_flows")).data;
    const loan = flows.find((f: { name: string }) => f.name === "Loan application");
    expect(loan.url).toBe(`${WEB}/flows/${loan.id}`);
    expect(loan.last30Days.conversionPct).toBeTypeOf("number");
    const flow = (await call(access_token, "get_flow", { flow_id: loan.id })).data;
    expect(flow.mainPath.length).toBeGreaterThan(2);
    const funnel = (await call(access_token, "get_funnel", { flow_id: loan.id, days: 14, platform: "android" })).data;
    expect(funnel).toMatchObject({ hasNumbers: true });
    expect(funnel.funnel.steps[0].users).toBeGreaterThan(0);
    const step = (await call(access_token, "get_step", { flow_id: loan.id, step_id: flow.mainPath[1].stepId })).data;
    expect(step.step).toBe(flow.mainPath[1].name);
    expect((await call(access_token, "get_flow", { flow_id: "00000000-0000-0000-0000-000000000000" })).isError).toBe(true);
    expect(Array.isArray((await call(access_token, "search_research", { query: "a" })).data.notes)).toBe(true);
    expect(Array.isArray((await call(access_token, "list_experiments")).data)).toBe(true);
    expect((await call(access_token, "recent_activity")).data.length).toBeGreaterThan(0);

    // Refresh rotates both tokens: the new access token works, the old one and the old refresh token stop.
    const ref = await app.inject(form({ grant_type: "refresh_token", refresh_token, client_id: clientId }));
    expect(ref.statusCode).toBe(200);
    expect((await rpc(access_token, "tools/list")).statusCode).toBe(401);
    const fresh = ref.json().access_token;
    expect((await rpc(fresh, "tools/list")).statusCode).toBe(200);
    expect((await app.inject(form({ grant_type: "refresh_token", refresh_token, client_id: clientId }))).statusCode).toBe(400);

    // Connected apps list and revoke
    const conns = (await app.inject({ method: "GET", url: "/v1/mcp/connections", headers: as(ada.cookie) })).json();
    expect(conns.url).toBe("https://api.test/mcp");
    expect(conns.connections).toHaveLength(1);
    expect(conns.connections[0]).toMatchObject({ app: "Claude" });
    const bob = await signUp("bob@test.dev", "Bob Builder");
    expect((await app.inject({ method: "DELETE", url: `/v1/mcp/connections/${conns.connections[0].id}`, headers: as(bob.cookie) })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: `/v1/mcp/connections/${conns.connections[0].id}`, headers: as(ada.cookie) })).statusCode).toBe(200);
    expect((await rpc(fresh, "tools/list")).statusCode).toBe(401);
  });

  it("pairs the Figma plugin and turns a sent section into a flow", async () => {
    const ada = await signUp("ada@test.dev");
    // Any origin may call the plugin routes (Figma plugins run with origin "null"), without cookies.
    const pre = await app.inject({ method: "OPTIONS", url: "/v1/plugin/pair", headers: { origin: "null", "access-control-request-method": "POST" } });
    expect(pre.headers["access-control-allow-origin"]).toBe("*");
    const me = await app.inject({ method: "GET", url: "/v1/me", headers: { ...as(ada.cookie), origin: "https://evil.test" } });
    expect(me.headers["access-control-allow-origin"]).toBeUndefined();

    const pair = (await app.inject({ method: "POST", url: "/v1/plugin/pair" })).json();
    expect(pair.approveUrl).toBe(`${WEB}/figma/connect?code=${pair.code}`);
    const poll = () => app.inject({ method: "POST", url: "/v1/plugin/pair/poll", payload: { device: pair.device } }).then((r) => r.json());
    expect((await poll()).status).toBe("waiting");
    expect((await app.inject({ method: "GET", url: `/v1/plugin/pairings/${pair.code}`, headers: as(ada.cookie) })).json()).toMatchObject({ approved: false });
    expect((await app.inject({ method: "POST", url: `/v1/plugin/pairings/${pair.code}/approve`, headers: as(ada.cookie), payload: {} })).statusCode).toBe(200);
    const tokens = await poll();
    expect(tokens.status).toBe("approved");
    expect((await poll()).status).toBe("expired"); // one time
    const auth = { authorization: `Bearer ${tokens.access_token}` };

    const home = (await app.inject({ method: "GET", url: "/v1/plugin/home", headers: auth })).json();
    expect(home).toMatchObject({ canSend: true, webUrl: WEB, flows: [] });

    const screens = ["Phone Number", "PAN Empty", "Selfie"].map((name, i) => ({ id: `12:${i + 1}`, name, image: "aGVsbG8=", imageType: "jpeg" }));
    const sent = await app.inject({
      method: "POST",
      url: "/v1/plugin/import",
      headers: auth,
      payload: { fileKey: "AbC123xyz456", fileName: "Android", pageName: "Screens", sectionName: "Signup to Disbursal", screens, target: { kind: "new", name: "Android signup" } },
    });
    expect(sent.statusCode).toBe(200);
    const flowId = sent.json().flowId;
    expect(sent.json().url).toContain(`${WEB}/flows/${flowId}?toast=`);
    const flow = (await app.inject({ method: "GET", url: `/v1/flows/${flowId}`, headers: as(ada.cookie) })).json().flow;
    expect(flow.mainPath.map((s: { name: string }) => s.name)).toEqual(["Phone Number", "PAN Empty", "Selfie"]);
    const picked = (await app.inject({ method: "GET", url: "/v1/figma-screens", headers: as(ada.cookie) })).json().screens;
    expect(picked.map((x: { name: string; pageName: string }) => `${x.pageName}: ${x.name}`)).toEqual([
      "Screens / Signup to Disbursal: Phone Number",
      "Screens / Signup to Disbursal: PAN Empty",
      "Screens / Signup to Disbursal: Selfie",
    ]);
    expect(picked[0].thumbnailUrl).toBe("data:image/jpeg;base64,aGVsbG8=");

    // A flow typed from the numbers sheet: screens are shown on the steps whose names match.
    const typed = (await app.inject({ method: "POST", url: "/v1/flows", headers: as(ada.cookie), payload: { name: "Loan", steps: [{ name: "Phone number" }, { name: "Reg Done" }, { name: "Selfie" }] } })).json().flow;
    const into = (
      await app.inject({ method: "POST", url: "/v1/plugin/import", headers: auth, payload: { fileName: "Android", fileKey: "AbC123xyz456", pageName: "Screens", sectionName: "Signup to Disbursal", screens, target: { kind: "existing", flowId: typed.id } } })
    ).json();
    expect(into).toMatchObject({ linked: 2, path: `/flows/${typed.id}/edit` });
    const typedFlow = (await app.inject({ method: "GET", url: `/v1/flows/${typed.id}`, headers: as(ada.cookie) })).json().flow;
    expect(typedFlow.mainPath.map((s: { linkedNodeId: string | null }) => !!s.linkedNodeId)).toEqual([true, false, true]);

    // Loupe can't re-read a plugin-sent file without a Figma connection: it says how to update it.
    const src = (await app.inject({ method: "GET", url: "/v1/design-sources", headers: as(ada.cookie) })).json().sources[0];
    const resync = await app.inject({ method: "POST", url: `/v1/design-sources/${src.id}/sync`, headers: as(ada.cookie) });
    expect(resync.json().error).toContain("Send to Loupe");

    // Disconnecting it from Integrations stops the plugin.
    const conn = (await app.inject({ method: "GET", url: "/v1/mcp/connections", headers: as(ada.cookie) })).json().connections[0];
    expect(conn.app).toBe("Loupe plugin for Figma");
    await app.inject({ method: "DELETE", url: `/v1/mcp/connections/${conn.id}`, headers: as(ada.cookie) });
    expect((await app.inject({ method: "GET", url: "/v1/plugin/home", headers: auth })).statusCode).toBe(401);
  });

  it("adds sample data, serves numbers, and imports a CSV onto a flow", async () => {
    const ada = await signUp("ada@test.dev");
    expect((await app.inject({ method: "POST", url: "/v1/demo", headers: as(ada.cookie) })).statusCode).toBe(200);
    const metrics = (await app.inject({ method: "GET", url: "/v1/flows/metrics", headers: as(ada.cookie) })).json().metrics;
    expect(Object.keys(metrics)).toHaveLength(2);
    const flows = (await app.inject({ method: "GET", url: "/v1/flows", headers: as(ada.cookie) })).json().flows;
    const loan = flows.find((f: { name: string }) => f.name === "Loan application");
    const res = await app.inject({ method: "GET", url: `/v1/flows/${loan.id}/analytics?days=14`, headers: as(ada.cookie) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.analytics).toMatchObject({ hasData: true, days: 14, platforms: ["android", "ios", "web"] });
    expect(body.ideas.length).toBe(3);
    expect(body.comments.length).toBe(1);

    const step = body.analytics.steps[2];
    const stepRes = (await app.inject({ method: "GET", url: `/v1/flows/${loan.id}/steps/${step.id}`, headers: as(ada.cookie) })).json();
    expect(stepRes.step.step.name).toBe("Verify OTP");
    expect(stepRes.step.screens.map((s: { label: string | null }) => s.label)).toEqual([null, "Wrong code"]);

    const csv = "Day,Step,Users\n2026-12-01,Welcome,10\n2026-12-01,Phone number,5\n";
    const started = await app.inject({ method: "POST", url: `/v1/flows/${loan.id}/imports`, headers: as(ada.cookie), payload: { source: "csv", csv, fileName: "a.csv" } });
    expect(started.statusCode).toBe(200);
    const importId = started.json().import.id;
    const preview = (await app.inject({ method: "GET", url: `/v1/imports/${importId}`, headers: as(ada.cookie) })).json().preview;
    expect(preview.labels.map((l: { nodeId: string | null }) => !!l.nodeId)).toEqual([true, true]);
    const applied = await app.inject({ method: "POST", url: `/v1/imports/${importId}/apply`, headers: as(ada.cookie), payload: preview.settings });
    expect(applied.json().summary).toMatchObject({ days: 1, saved: 2 });

    const activity = (await app.inject({ method: "GET", url: "/v1/activity", headers: as(ada.cookie) })).json().activity;
    expect(activity[0].summary).toContain("added numbers to Loan application");
  });

  it("builds a flow step by step, tracks an A/B test, and makes an editable copy", async () => {
    const ada = await signUp("ada@test.dev");
    const call = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) =>
      app.inject({ method, url, headers: as(ada.cookie), ...(payload ? { payload } : {}) });

    const created = await call("POST", "/v1/flows", { name: "KYC", area: "Onboarding", steps: [{ name: "KYC intro" }, { name: "Selfie" }] });
    expect(created.statusCode).toBe(200);
    const flowId = created.json().flow.id;
    const steps = (await call("GET", `/v1/flows/${flowId}`)).json().flow.mainPath;
    const added = await call("POST", `/v1/flows/${flowId}/steps`, { name: "PAN details", after: steps[0].id });
    expect(added.statusCode).toBe(200);
    expect((await call("POST", `/v1/flows/${flowId}/steps`, { name: "Aadhaar fail", branchFrom: steps[0].id })).statusCode).toBe(200);
    expect((await call("PATCH", `/v1/flows/${flowId}/steps/${steps[1].id}`, { name: "Selfie check" })).statusCode).toBe(200);
    expect((await call("POST", `/v1/flows/${flowId}/steps/${steps[1].id}/move`, { to: "up" })).statusCode).toBe(200);
    const flow = (await call("GET", `/v1/flows/${flowId}`)).json().flow;
    expect(flow).toMatchObject({ built: true, area: "Onboarding" });
    expect(flow.mainPath.map((s: { name: string }) => s.name)).toEqual(["KYC intro", "Selfie check", "PAN details"]);
    expect(flow.sideScreens.map((s: { name: string }) => s.name)).toEqual(["Aadhaar fail"]);

    // A state with no design yet, and an A/B test on a step.
    expect((await call("POST", `/v1/flows/${flowId}/steps/${steps[0].id}/screens`, { label: "Empty" })).statusCode).toBe(200);
    const exp = await call("POST", `/v1/flows/${flowId}/steps/${steps[0].id}/experiments`, {
      name: "Shorter intro",
      startedAt: "2026-11-01",
      variants: [{ key: "A" }, { key: "B", name: "Short" }],
    });
    expect(exp.statusCode).toBe(200);
    const step = (await call("GET", `/v1/flows/${flowId}/steps/${steps[0].id}`)).json();
    expect(step.step.screens.map((s: { label: string | null }) => s.label)).toEqual([null, "Empty"]);
    expect(step.experiments[0]).toMatchObject({ name: "Shorter intro", hasData: false, nextName: "Selfie check" });

    // Figma flows can't be edited directly, but can be copied.
    await call("POST", "/v1/demo");
    const demo = (await call("GET", "/v1/flows")).json().flows.find((f: { name: string }) => f.name === "Repay EMI");
    expect((await call("POST", `/v1/flows/${demo.id}/steps`, { name: "x" })).statusCode).toBe(400);
    const copy = await call("POST", `/v1/flows/${demo.id}/copy`);
    expect(copy.statusCode).toBe(200);
    const copied = (await call("GET", `/v1/flows/${copy.json().flow.id}/analytics`)).json();
    expect(copied.analytics.hasData).toBe(true); // numbers follow the steps
    expect((await call("DELETE", `/v1/flows/${flowId}`)).statusCode).toBe(200);
    expect((await call("GET", "/v1/figma-screens")).json().screens.length).toBeGreaterThan(5);
  });

  it("runs the research hub: sample studies, editing, requests from anyone, and the step's research", async () => {
    const ada = await signUp("ada@test.dev");
    expect((await app.inject({ method: "POST", url: "/v1/research/sample", headers: as(ada.cookie) })).json()).toEqual({ created: 8 });
    const studies = (await app.inject({ method: "GET", url: "/v1/studies?type=usability", headers: as(ada.cookie) })).json().studies;
    expect(studies.map((s: { title: string }) => s.title)).toEqual(expect.arrayContaining(["KYC flow usability, round 2"]));
    const kyc = studies.find((s: { title: string }) => s.title === "KYC flow usability, round 2");
    const study = (await app.inject({ method: "GET", url: `/v1/studies/${kyc.id}`, headers: as(ada.cookie) })).json().study;
    expect(study.findings).toHaveLength(3);

    const opts = (await app.inject({ method: "GET", url: "/v1/research/options", headers: as(ada.cookie) })).json();
    expect(opts).toMatchObject({ ai: false, members: [{ name: "Ada Lovelace" }] });
    const pan = opts.steps.find((s: { name: string }) => s.name === "Upload PAN");
    const onStep = (await app.inject({ method: "GET", url: `/v1/flows/${pan.flowId}/steps/${pan.nodeId}/research`, headers: as(ada.cookie) })).json();
    expect(onStep.research[0].title).toBe("KYC flow usability, round 2");

    // Edit: add a finding on Upload PAN and publish.
    const put = await app.inject({
      method: "PUT",
      url: `/v1/studies/${kyc.id}`,
      headers: as(ada.cookie),
      payload: { ...study, findings: [...study.findings, { statement: "New finding", flowId: pan.flowId, nodeId: pan.nodeId, evidence: [] }] },
    });
    expect(put.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: `/v1/studies/${kyc.id}`, headers: as(ada.cookie) })).json().study.findings).toHaveLength(4);

    // Without an AI key, drafting explains it's off.
    const draft = await app.inject({ method: "POST", url: "/v1/research/draft-findings", headers: as(ada.cookie), payload: { text: "P1: hello there this is some material that is long enough." } });
    expect(draft.statusCode).toBe(400);
    expect(draft.json().error).toMatch(/isn't set up/);

    // Ask Loupe without an AI key: no answer, but the matching sources.
    const asked = (await app.inject({ method: "POST", url: "/v1/ask", headers: as(ada.cookie), payload: { question: "Why do people leave at Upload PAN?" } })).json();
    expect(asked).toMatchObject({ answer: null, ai: false });
    expect(asked.sources.length).toBeGreaterThan(0);
    expect((await app.inject({ method: "GET", url: "/v1/ask", headers: as(ada.cookie) })).json().starters.length).toBeGreaterThan(0);

    // A viewer can ask for research but not write studies.
    const invite = (await app.inject({ method: "POST", url: "/v1/team/invites", headers: as(ada.cookie), payload: { role: "viewer" } })).json().invite;
    const bob = await signUp("bob@test.dev", "Bob Builder");
    await app.inject({ method: "POST", url: `/v1/invites/${invite.token}/accept`, headers: as(bob.cookie) });
    expect((await app.inject({ method: "POST", url: "/v1/studies", headers: as(bob.cookie), payload: { title: "x", type: "other", status: "planned" } })).statusCode).toBe(403);
    const ask = await app.inject({
      method: "POST",
      url: "/v1/research/requests",
      headers: as(bob.cookie),
      payload: { type: "benchmarking", question: "How do others show EMI?", featureName: "EMI calculator" },
    });
    expect(ask.statusCode).toBe(200);
    const reqId = ask.json().request.id;
    expect((await app.inject({ method: "POST", url: `/v1/research/requests/${reqId}/start`, headers: as(bob.cookie) })).statusCode).toBe(403);
    const started = await app.inject({ method: "POST", url: `/v1/research/requests/${reqId}/start`, headers: as(ada.cookie) });
    expect(started.statusCode).toBe(200);
    const reqs = (await app.inject({ method: "GET", url: "/v1/research/requests", headers: as(bob.cookie) })).json().requests;
    expect(reqs.find((r: { id: string }) => r.id === reqId)).toMatchObject({ status: "in_progress", requester: "Bob Builder" });
  });

  it("invites a viewer who can comment but not change anything, and shows presence", async () => {
    const ada = await signUp("ada@test.dev");
    await app.inject({ method: "POST", url: "/v1/demo", headers: as(ada.cookie) });
    const flows = (await app.inject({ method: "GET", url: "/v1/flows", headers: as(ada.cookie) })).json().flows;
    const invite = (await app.inject({ method: "POST", url: "/v1/team/invites", headers: as(ada.cookie), payload: { role: "viewer" } })).json().invite;
    expect((await app.inject({ method: "GET", url: `/v1/invites/${invite.token}` })).json().invite).toMatchObject({ role: "viewer" });

    const bob = await signUp("bob@test.dev", "Bob Builder");
    expect((await app.inject({ method: "POST", url: `/v1/invites/${invite.token}/accept`, headers: as(bob.cookie) })).statusCode).toBe(200);
    const me = (await app.inject({ method: "GET", url: "/v1/me", headers: as(bob.cookie) })).json();
    expect(me.workspace).toMatchObject({ name: "Ada's workspace", role: "viewer" });
    expect(me.workspaces).toHaveLength(2);

    expect((await app.inject({ method: "POST", url: "/v1/demo", headers: as(bob.cookie) })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/v1/team/invites", headers: as(bob.cookie), payload: { role: "admin" } })).statusCode).toBe(403);
    const comment = await app.inject({
      method: "POST",
      url: "/v1/comments",
      headers: as(bob.cookie),
      payload: { targetType: "flow", targetId: flows[0].id, body: "@Ada why the iOS drop?", link: `/flows/${flows[0].id}` },
    });
    expect(comment.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/v1/me", headers: as(ada.cookie) })).json().unread).toBe(1);

    const where = `/flows/${flows[0].id}`;
    const before = (await app.inject({ method: "GET", url: `/v1/live?where=${encodeURIComponent(where)}`, headers: as(ada.cookie) })).json();
    const live = (await app.inject({ method: "GET", url: `/v1/live?where=${encodeURIComponent(where)}`, headers: as(bob.cookie) })).json();
    expect(live.here.map((h: { name: string }) => h.name)).toEqual(["Ada Lovelace"]);
    expect(live.version).toBeGreaterThanOrEqual(before.version);

    // Ada makes Bob an editor; Bob leaves.
    expect((await app.inject({ method: "PATCH", url: `/v1/team/members/${me.user.id}`, headers: as(ada.cookie), payload: { role: "editor" } })).statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url: `/v1/team/members/${me.user.id}`, headers: as(bob.cookie) })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/v1/me", headers: as(bob.cookie) })).json().workspace.name).toBe("Bob's workspace");
  });

  it("rejects forged OAuth state", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/oauth/figma/callback?code=good-code&state=forged.sig" });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toContain("error=");
  });

  it("updates profile and workspace name, disconnects, and deletes the account", async () => {
    const { cookie } = await signUp("ada@test.dev");
    await connectFigma(cookie);
    expect((await app.inject({ method: "PATCH", url: "/v1/me", headers: as(cookie), payload: { name: "Ada L." } })).statusCode).toBe(200);
    expect(
      (await app.inject({ method: "PATCH", url: "/v1/workspace", headers: as(cookie), payload: { name: "Growth team" } })).statusCode,
    ).toBe(200);
    const me = (await app.inject({ method: "GET", url: "/v1/me", headers: as(cookie) })).json();
    expect(me).toMatchObject({ user: { name: "Ada L." }, workspace: { name: "Growth team" }, overview: { figmaConnected: true } });

    const [integ] = (await app.inject({ method: "GET", url: "/v1/integrations", headers: as(cookie) })).json().integrations;
    expect((await app.inject({ method: "DELETE", url: `/v1/integrations/${integ.id}`, headers: as(cookie) })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/v1/integrations", headers: as(cookie) })).json().integrations).toEqual([]);

    expect((await app.inject({ method: "DELETE", url: "/v1/me", headers: as(cookie) })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/v1/me", headers: as(cookie) })).statusCode).toBe(401);
  });

  it("requires email verification when an email provider is configured", async () => {
    const inbox: EmailMessage[] = [];
    const t = await createTestDb();
    const verifying = await buildApp({
      db: t.db,
      config: config({ devEmail: true, email: { kind: "console", send: async (m) => void inbox.push(m) } }),
      registry: new AdapterRegistry().register(fakeFigma),
    });
    const post = (url: string, payload: object, cookie?: string) =>
      verifying.inject({ method: "POST", url, headers: { origin: WEB, "content-type": "application/json", ...(cookie ? { cookie } : {}) }, payload });

    expect((await verifying.inject({ method: "GET", url: "/v1/config" })).json().auth.emailVerification).toBe(true);
    const signUp = await post("/api/auth/sign-up/email", { email: "ada@test.dev", password: "correct-horse-1", name: "Ada" });
    expect(signUp.statusCode).toBe(200);
    expect(String(signUp.headers["set-cookie"] ?? "")).not.toContain("session_token=");
    expect((await post("/api/auth/sign-in/email", { email: "ada@test.dev", password: "correct-horse-1" })).statusCode).toBe(403);

    await new Promise((r) => setTimeout(r, 50));
    const otp = inbox.at(-1)!.text.match(/\b(\d{6})\b/)![1]!;
    const verified = await post("/api/auth/email-otp/verify-email", { email: "ada@test.dev", otp });
    expect(verified.statusCode).toBe(200);
    const raw = verified.headers["set-cookie"];
    const cookie = (Array.isArray(raw) ? raw : [raw]).filter(Boolean).map((c) => String(c).split(";")[0]).join("; ");
    expect((await verifying.inject({ method: "GET", url: "/v1/me", headers: { cookie } })).statusCode).toBe(200);
    await verifying.close();
    await t.close();
  });
});
