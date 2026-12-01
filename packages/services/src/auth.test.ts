import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { createTestDb } from "@loupe/db/testing";
import {
  addDesignSource,
  createAuth,
  createVault,
  deleteUserAndData,
  findWorkspace,
  getFlow,
  getOrCreateWorkspace,
  computeMainPath,
  isAllowedEmail,
  listFlows,
  saveOAuthIntegration,
  syncDesignSource,
  workspaceOverview,
  type Auth,
} from "./index.js";
import { AdapterRegistry, parseFigmaFileKey, type DesignAdapter } from "@loupe/connectors";

const BASE = "http://localhost:3000";

async function signUp(auth: Auth, email: string, password = "correct-horse-1") {
  const res = await auth.api.signUpEmail({ body: { email, password, name: "Ada Lovelace" }, asResponse: true });
  return { res, cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
}

describe("computeMainPath", () => {
  it("takes the longest real chain, whatever order Figma lists links in", () => {
    const edges = [
      { from: "cart", to: "coupon" }, // side sheet linked first
      { from: "cart", to: "address" },
      { from: "coupon", to: "cart" },
      { from: "address", to: "pay" },
      { from: "pay", to: "done" },
      { from: "done", to: "cart" },
    ];
    expect(computeMainPath("cart", edges)).toEqual(["cart", "address", "pay", "done"]);
    const primaryFirst = [edges[1]!, edges[0]!, ...edges.slice(2)];
    expect(computeMainPath("cart", primaryFirst)).toEqual(["cart", "address", "pay", "done"]);
    expect(computeMainPath("solo", [])).toEqual(["solo"]);
    // Huge flows fall back to greedy (first unvisited link).
    expect(computeMainPath("cart", edges, 2)).toEqual(["cart", "coupon"]);
  });
});

describe("isAllowedEmail", () => {
  it("allows everyone when no list is set, else exact emails and @domains", () => {
    expect(isAllowedEmail("x@y.com")).toBe(true);
    expect(isAllowedEmail("x@y.com", [])).toBe(true);
    expect(isAllowedEmail("Pat@Acme.com", ["@acme.com"])).toBe(true);
    expect(isAllowedEmail("pat@other.com", ["@acme.com", "boss@other.com"])).toBe(false);
    expect(isAllowedEmail("boss@other.com", ["@acme.com", "boss@other.com"])).toBe(true);
  });
});

describe("auth + workspaces against Postgres", () => {
  let db: Db;
  let close: () => Promise<void>;
  let auth: Auth;
  const vault = createVault("test-secret-at-least-16-chars");

  beforeEach(async () => {
    ({ db, close } = await createTestDb());
    auth = createAuth({ db, vault, baseURL: BASE, secret: "auth-secret-for-tests-0123456789abcdef" });
  });
  afterEach(async () => close());

  it("signs up with email, creates a personal workspace, and resolves the session", async () => {
    const { res, cookie } = await signUp(auth, "ada@test.dev");
    expect(res.status).toBe(200);
    expect(cookie).toContain("better-auth.session_token=");

    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user.email).toBe("ada@test.dev");

    const ws = await findWorkspace(db, session!.user.id);
    expect(ws).toMatchObject({ name: "Ada's workspace", role: "owner" });
  });

  it("rejects duplicate emails and wrong passwords", async () => {
    await signUp(auth, "ada@test.dev");
    const dup = await signUp(auth, "ada@test.dev");
    expect(dup.res.status).toBeGreaterThanOrEqual(400);

    const bad = await auth.api.signInEmail({ body: { email: "ada@test.dev", password: "wrong-password" }, asResponse: true });
    expect(bad.status).toBe(401);
    const good = await auth.api.signInEmail({ body: { email: "ada@test.dev", password: "correct-horse-1" }, asResponse: true });
    expect(good.status).toBe(200);
  });

  it("enforces the invite list when one is configured", async () => {
    auth = createAuth({ db, vault, baseURL: BASE, secret: "auth-secret-for-tests-0123456789abcdef", signupAllowlist: ["@acme.com"] });
    expect((await signUp(auth, "stranger@else.com")).res.status).toBe(403);
    expect((await signUp(auth, "pat@acme.com")).res.status).toBe(200);
    expect(await db.select().from(schema.users)).toHaveLength(1);
  });

  it("lists flows per workspace and deletes a user with all their data", async () => {
    const { cookie } = await signUp(auth, "ada@test.dev");
    const user = (await auth.api.getSession({ headers: new Headers({ cookie }) }))!.user;
    const ws = await getOrCreateWorkspace(db, user);

    const fake: DesignAdapter = {
      meta: { id: "figma", name: "Figma", kind: "design", capabilities: ["design"], auth: "oauth" },
      parseFileKey: parseFigmaFileKey,
      testConnection: async () => ({ ok: true }),
      getSnapshot: async () => ({
        name: "Checkout",
        version: "1",
        frames: ["Cart", "Address", "Pay"].map((n, i) => ({ externalId: `1:${i}`, name: n, pageName: "P" })),
        flows: [{ name: "Buy", startExternalId: "1:0", frameExternalIds: ["1:0", "1:1", "1:2"], edges: [{ from: "1:0", to: "1:1" }, { from: "1:1", to: "1:2" }, { from: "1:2", to: "1:0" }] }],
      }),
      getThumbnails: async () => ({}),
    };
    const deps = { db, vault, registry: new AdapterRegistry().register(fake), oauthApps: {} };
    const integ = await saveOAuthIntegration(deps, { orgId: ws.orgId, adapterId: "figma", tokens: { accessToken: "t", accountId: "f1" } });
    const src = await addDesignSource(deps, { ...ws, integrationId: integ.id, adapterId: "figma", file: "AbC123xyz456" });
    await syncDesignSource(deps, src.id, ws.orgId);

    const flows = await listFlows(db, ws.orgId);
    expect(flows).toHaveLength(1);
    expect(flows[0]).toMatchObject({ name: "Buy", screens: 3, branches: 1, source: { name: "Checkout" } });
    expect(flows[0]!.preview.map((p) => p.name)).toEqual(["Cart", "Address", "Pay"]);
    const detail = await getFlow(db, ws.orgId, flows[0]!.id);
    expect(detail?.mainPath.map((s) => s.name)).toEqual(["Cart", "Address", "Pay"]);
    expect(detail?.sideScreens).toEqual([]);

    // Another user's workspace sees nothing.
    const { cookie: c2 } = await signUp(auth, "bob@test.dev");
    const bob = (await auth.api.getSession({ headers: new Headers({ cookie: c2 }) }))!.user;
    const bobWs = await getOrCreateWorkspace(db, bob);
    expect(await listFlows(db, bobWs.orgId)).toEqual([]);
    expect(await getFlow(db, bobWs.orgId, flows[0]!.id)).toBeUndefined();

    expect(await workspaceOverview(db, ws.orgId)).toEqual({ figmaConnected: true, integrations: 1, files: 1, flows: 1 });

    await deleteUserAndData(db, user.id);
    expect(await db.select().from(schema.users).where(eq(schema.users.id, user.id))).toEqual([]);
    expect(await db.select().from(schema.orgs).where(eq(schema.orgs.id, ws.orgId))).toEqual([]);
    expect(await db.select().from(schema.flows)).toEqual([]);
    expect(await findWorkspace(db, bob.id)).toBeDefined(); // Bob untouched
  });
});
