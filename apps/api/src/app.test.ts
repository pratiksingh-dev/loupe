import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { createTestDb } from "@loupe/db/testing";
import { AdapterRegistry, amplitudeAdapter, parseFigmaFileKey, type DesignAdapter } from "@loupe/connectors";
import { buildApp } from "./app.js";
import type { ApiConfig } from "./config.js";

const PASSWORD = "correct horse battery staple";
const auth = { authorization: `Bearer ${PASSWORD}` };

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
    accessPassword: PASSWORD,
    devOpen: false,
    encryptionKey: "encryption-key-for-tests-123",
    publicApiUrl: "https://api.test",
    webUrl: "https://web.test",
    corsOrigins: ["https://web.test"],
    oauthApps: { figma: { clientId: "cid", clientSecret: "sec", redirectUri: "https://api.test/v1/oauth/figma/callback" } },
    ...overrides,
  };
}

describe("api without database", () => {
  it("reports health", async () => {
    const app = await buildApp({ config: config() });
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "ok", db: "not_configured" });
  });

  it("lists adapters with configured flag", async () => {
    const app = await buildApp({ config: config() });
    const res = await app.inject({ method: "GET", url: "/v1/adapters" });
    const adapters = res.json().adapters as { id: string; configured: boolean }[];
    expect(adapters.map((a) => [a.id, a.configured])).toEqual([
      ["figma", true],
      ["amplitude", true],
    ]);
  });

  it("refuses protected routes when no password is configured", async () => {
    const app = await buildApp({ config: config({ accessPassword: undefined }) });
    const res = await app.inject({ method: "GET", url: "/v1/integrations" });
    expect(res.statusCode).toBe(503);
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

  it("rejects requests without the access password", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/integrations" })).statusCode).toBe(401);
    expect(
      (await app.inject({ method: "GET", url: "/v1/integrations", headers: { authorization: "Bearer nope" } })).statusCode,
    ).toBe(401);
  });

  async function connectFigma() {
    const start = await app.inject({ method: "POST", url: "/v1/oauth/figma/start", headers: auth });
    expect(start.statusCode).toBe(200);
    const state = new URL(start.json().url).searchParams.get("state")!;
    return app.inject({
      method: "GET",
      url: `/v1/oauth/figma/callback?code=good-code&state=${encodeURIComponent(state)}`,
    });
  }

  it("completes the OAuth round-trip", async () => {
    const cb = await connectFigma();
    expect(cb.statusCode).toBe(302);
    expect(cb.headers.location).toBe("https://web.test/figma?connected=1");

    const list = await app.inject({ method: "GET", url: "/v1/integrations", headers: auth });
    expect(list.json().integrations).toEqual([expect.objectContaining({ adapterId: "figma", displayName: "pratik" })]);
  });

  it("rejects forged or missing OAuth state", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/oauth/figma/callback?code=good-code&state=forged.sig" });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toContain("error=");
    const list = await app.inject({ method: "GET", url: "/v1/integrations", headers: auth });
    expect(list.json().integrations).toEqual([]);
  });

  it("asks to connect Figma before importing", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/design-sources", headers: auth, payload: { file: "AbC123xyz456" } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/Connect Figma/);
  });

  it("imports a Figma file and returns its flows", async () => {
    await connectFigma();

    const bad = await app.inject({
      method: "POST",
      url: "/v1/design-sources",
      headers: auth,
      payload: { file: "https://example.com/not-figma" },
    });
    expect(bad.statusCode).toBe(400);

    const res = await app.inject({
      method: "POST",
      url: "/v1/design-sources",
      headers: auth,
      payload: { file: "https://www.figma.com/design/AbC123xyz456/Onboarding" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().sync).toMatchObject({ name: "Onboarding", frames: 2, flows: 1 });

    const list = await app.inject({ method: "GET", url: "/v1/design-sources", headers: auth });
    const [source] = list.json().sources;
    expect(source).toMatchObject({ name: "Onboarding", syncStatus: "ok", externalKey: "AbC123xyz456" });

    const detail = await app.inject({ method: "GET", url: `/v1/design-sources/${source.id}`, headers: auth });
    expect(detail.json().flows[0].steps.map((s: { name: string }) => s.name)).toEqual(["Welcome", "Sign up"]);

    const resync = await app.inject({ method: "POST", url: `/v1/design-sources/${source.id}/sync`, headers: auth });
    expect(resync.statusCode).toBe(200);
  });
});
