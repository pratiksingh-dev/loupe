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
    expect(cfg.adapters.map((a: { id: string }) => a.id)).toEqual(["figma", "amplitude"]);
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
    expect(flows[0]).toMatchObject({ name: "Onboarding", screens: 2, source: { name: "Onboarding" } });
    const detail = await app.inject({ method: "GET", url: `/v1/flows/${flows[0].id}`, headers: as(ada.cookie) });
    expect(detail.json().flow.steps.map((s: { name: string }) => s.name)).toEqual(["Welcome", "Sign up"]);

    // A second user sees none of it and can't reach it by id.
    const bob = await signUp("bob@test.dev", "Bob Builder");
    expect((await app.inject({ method: "GET", url: "/v1/flows", headers: as(bob.cookie) })).json().flows).toEqual([]);
    expect((await app.inject({ method: "GET", url: `/v1/flows/${flows[0].id}`, headers: as(bob.cookie) })).statusCode).toBe(404);
    const srcId = (await app.inject({ method: "GET", url: "/v1/design-sources", headers: as(ada.cookie) })).json().sources[0].id;
    expect((await app.inject({ method: "DELETE", url: `/v1/design-sources/${srcId}`, headers: as(bob.cookie) })).statusCode).toBe(404);

    // Owner can delete their file.
    expect((await app.inject({ method: "DELETE", url: `/v1/design-sources/${srcId}`, headers: as(ada.cookie) })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/v1/flows", headers: as(ada.cookie) })).json().flows).toEqual([]);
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
