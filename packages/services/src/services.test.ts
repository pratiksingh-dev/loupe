import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { createTestDb } from "@loupe/db/testing";
import { AdapterRegistry, parseFigmaFileKey, type DesignAdapter, type DesignSnapshotDTO } from "@loupe/connectors";
import {
  addDesignSource,
  createVault,
  getOrCreateWorkspace,
  getCredentials,
  getDesignSource,
  listIntegrations,
  saveOAuthIntegration,
  signState,
  syncDesignSource,
  UserFacingError,
  verifyState,
  type ServiceDeps,
} from "./index.js";

const SECRET = "test-secret-at-least-16-chars";

function fakeDesignAdapter(snapshot: () => DesignSnapshotDTO, refresh?: () => void): DesignAdapter {
  return {
    meta: { id: "figma", name: "Figma", kind: "design", capabilities: ["design"], auth: "oauth" },
    parseFileKey: parseFigmaFileKey,
    testConnection: async () => ({ ok: true }),
    getSnapshot: async (creds) => {
      expect(creds.accessToken).toBeTruthy();
      return snapshot();
    },
    getThumbnails: async (_c, _k, ids) => Object.fromEntries(ids.map((id) => [id, `https://img/${id}.png`])),
    oauth: {
      authorizeUrl: () => "https://example/oauth",
      exchangeCode: async () => ({ accessToken: "a" }),
      refresh: async () => {
        refresh?.();
        return { accessToken: "refreshed", expiresAt: new Date(Date.now() + 3600_000).toISOString() };
      },
    },
  };
}

const checkout: DesignSnapshotDTO = {
  name: "Checkout v2",
  version: "100",
  frames: [
    { externalId: "1:1", name: "Cart", pageName: "Flows" },
    { externalId: "1:2", name: "Address", pageName: "Flows" },
    { externalId: "1:3", name: "Payment", pageName: "Flows" },
    { externalId: "9:9", name: "Scratch", pageName: "Ideas" },
  ],
  flows: [
    {
      name: "Checkout flow",
      startExternalId: "1:1",
      frameExternalIds: ["1:1", "1:2", "1:3"],
      edges: [
        { from: "1:1", to: "1:2", trigger: "ON_CLICK" },
        { from: "1:2", to: "1:3" },
      ],
    },
  ],
};

describe("crypto", () => {
  it("round-trips vault data and rejects tampering", () => {
    const vault = createVault(SECRET);
    const token = vault.encrypt({ accessToken: "abc" });
    expect(token).not.toContain("abc");
    expect(vault.decrypt(token)).toEqual({ accessToken: "abc" });
    expect(() => createVault("another-secret-16chars").decrypt(token)).toThrow();
  });

  it("signs and verifies state, rejecting forgeries and expiry", () => {
    const s = signState({ org: "o1" }, SECRET);
    expect(verifyState(s, SECRET)).toMatchObject({ org: "o1" });
    expect(verifyState(s, "wrong-secret-16-chars!")).toBeNull();
    // Change the signature's first character: the last one can carry only padding bits.
    const [body, sig] = s.split(".") as [string, string];
    expect(verifyState(`${body}.${sig[0] === "A" ? "B" : "A"}${sig.slice(1)}`, SECRET)).toBeNull();
    expect(verifyState(signState({}, SECRET, -1), SECRET)).toBeNull();
  });
});

describe("services against Postgres", () => {
  let db: Db;
  let close: () => Promise<void>;
  let snap: DesignSnapshotDTO;
  let refreshCalls: number;
  let deps: ServiceDeps;

  beforeEach(async () => {
    ({ db, close } = await createTestDb());
    snap = structuredClone(checkout);
    refreshCalls = 0;
    deps = {
      db,
      vault: createVault(SECRET),
      registry: new AdapterRegistry().register(fakeDesignAdapter(() => snap, () => refreshCalls++)),
      oauthApps: { figma: { clientId: "c", clientSecret: "s", redirectUri: "https://cb" } },
    };
  });
  afterEach(async () => close());

  async function makeUser(email = "a@test.dev") {
    const [existing] = await db.select().from(schema.users).where(eq(schema.users.email, email));
    if (existing) return existing;
    const id = crypto.randomUUID();
    await db.insert(schema.users).values({ id, name: "Ada Lovelace", email });
    return { id, name: "Ada Lovelace", email };
  }

  async function connect(expiresAt?: string) {
    const ws = await getOrCreateWorkspace(db, await makeUser());
    const integ = await saveOAuthIntegration(deps, {
      orgId: ws.orgId,
      adapterId: "figma",
      tokens: { accessToken: "tok", refreshToken: "ref", expiresAt, accountId: "u1", accountName: "pratik" },
    });
    return { ws, integ };
  }

  it("creates one personal workspace per user", async () => {
    const u = await makeUser();
    const a = await getOrCreateWorkspace(db, u);
    const b = await getOrCreateWorkspace(db, u);
    expect(a).toEqual(b);
    expect(a.name).toBe("Ada's workspace");
    const other = await getOrCreateWorkspace(db, await makeUser("b@test.dev"));
    expect(other.orgId).not.toBe(a.orgId);
  });

  it("stores encrypted credentials and upserts by account", async () => {
    const { ws } = await connect();
    await connect(); // reconnect same account
    const list = await listIntegrations(db, ws.orgId);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ adapterId: "figma", displayName: "pratik" });
    const [raw] = await db.select().from(schema.integrations);
    expect(raw?.credentialsEnc).not.toContain("tok");
  });

  it("refreshes expiring OAuth tokens", async () => {
    const { ws, integ } = await connect(new Date(Date.now() + 60_000).toISOString());
    const creds = await getCredentials(deps, integ.id, ws.orgId);
    expect(creds.accessToken).toBe("refreshed");
    expect(refreshCalls).toBe(1);
    // persisted: second call doesn't refresh again
    await getCredentials(deps, integ.id, ws.orgId);
    expect(refreshCalls).toBe(1);
  });

  it("rejects non-Figma links", async () => {
    const { ws, integ } = await connect();
    await expect(
      addDesignSource(deps, { ...ws, integrationId: integ.id, adapterId: "figma", file: "https://example.com/x" }),
    ).rejects.toBeInstanceOf(UserFacingError);
  });

  it("syncs frames and flows, then applies file changes on re-sync", async () => {
    const { ws, integ } = await connect();
    const src = await addDesignSource(deps, {
      ...ws,
      integrationId: integ.id,
      adapterId: "figma",
      file: "https://www.figma.com/design/AbC123xyz456/Checkout",
    });
    expect(src.externalKey).toBe("AbC123xyz456");

    const r1 = await syncDesignSource(deps, src.id, ws.orgId);
    expect(r1).toMatchObject({ name: "Checkout v2", frames: 4, flows: 1 });

    const view = await getDesignSource(deps, src.id, ws.orgId);
    expect(view?.source.syncStatus).toBe("ok");
    expect(view?.flows[0]?.steps.map((s) => s.name)).toEqual(["Cart", "Address", "Payment"]);
    expect(view?.flows[0]?.steps[0]?.thumbnailUrl).toBe("https://img/1:1.png");
    expect(view?.flows[0]?.edges).toHaveLength(2);

    // Designer renames a frame and deletes the scratch frame.
    snap.version = "101";
    snap.frames = snap.frames.filter((f) => f.externalId !== "9:9").map((f) =>
      f.externalId === "1:2" ? { ...f, name: "Shipping address" } : f,
    );
    await syncDesignSource(deps, src.id, ws.orgId);

    const view2 = await getDesignSource(deps, src.id, ws.orgId);
    expect(view2?.flows[0]?.steps.map((s) => s.name)).toEqual(["Cart", "Shipping address", "Payment"]);
    expect(view2?.flows[0]?.id).toBe(view?.flows[0]?.id); // flows keep their id, so numbers stay attached
    const nodes = await db.select().from(schema.designNodes).where(eq(schema.designNodes.sourceId, src.id));
    expect(nodes).toHaveLength(3);
    expect(new Set(nodes.map((n) => n.version))).toEqual(new Set(["101"]));
  });

  it("records sync errors on the source", async () => {
    const { ws, integ } = await connect();
    const src = await addDesignSource(deps, { ...ws, integrationId: integ.id, adapterId: "figma", file: "AbC123xyz456" });
    deps.registry = new AdapterRegistry().register(
      fakeDesignAdapter(() => {
        throw new Error("Figma API 403: no access");
      }),
    );
    await expect(syncDesignSource(deps, src.id, ws.orgId)).rejects.toThrow("403");
    const view = await getDesignSource(deps, src.id, ws.orgId);
    expect(view?.source).toMatchObject({ syncStatus: "error", syncError: expect.stringContaining("403") });
  });

  it("scopes reads to the org", async () => {
    const { ws, integ } = await connect();
    const src = await addDesignSource(deps, { ...ws, integrationId: integ.id, adapterId: "figma", file: "AbC123xyz456" });
    const [other] = await db.insert(schema.orgs).values({ name: "Other" }).returning();
    expect(await getDesignSource(deps, src.id, other!.id)).toBeUndefined();
    await expect(syncDesignSource(deps, src.id, other!.id)).rejects.toThrow("not found");
  });
});
