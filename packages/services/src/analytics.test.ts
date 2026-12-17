import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { createTestDb } from "@loupe/db/testing";
import { AdapterRegistry, parseFigmaFileKey, type DesignAdapter, type ReportAdapter } from "@loupe/connectors";
import {
  acceptInvite,
  addComment,
  addNote,
  addStepScreen,
  applyImport,
  createDemoData,
  createFlow,
  createIdea,
  createInvite,
  createPath,
  createVault,
  describeInvite,
  findWorkspace,
  flowAnalytics,
  flowSummaries,
  getFlow,
  getOrCreateWorkspace,
  importNotes,
  linkNote,
  listComments,
  listIdeas,
  listMembers,
  listNotes,
  listNotifications,
  listWorkspaces,
  previewImport,
  removeMember,
  saveApiKeyIntegration,
  saveOAuthIntegration,
  setMemberRole,
  startImport,
  stepDetail,
  switchWorkspace,
  syncDesignSource,
  syncTableau,
  addDesignSource,
  updateIdea,
  UserFacingError,
  type ServiceDeps,
} from "./index.js";

const SECRET = "test-secret-at-least-16-chars";
const TODAY = "2026-12-10";

const design: DesignAdapter = {
  meta: { id: "figma", name: "Figma", kind: "design", capabilities: ["design"], auth: "oauth" },
  parseFileKey: parseFigmaFileKey,
  testConnection: async () => ({ ok: true }),
  getSnapshot: async () => ({
    name: "Checkout",
    version: "1",
    frames: ["Cart", "Address", "Delivery slot", "Payment", "Coupon sheet"].map((name, i) => ({ externalId: `1:${i}`, name, pageName: "Flows" })),
    flows: [
      {
        name: "Checkout",
        startExternalId: "1:0",
        frameExternalIds: ["1:0", "1:1", "1:2", "1:3", "1:4"],
        edges: [
          { from: "1:0", to: "1:1" },
          { from: "1:1", to: "1:2" },
          { from: "1:2", to: "1:3" },
          { from: "1:0", to: "1:4" },
        ],
      },
    ],
  }),
  getThumbnails: async () => ({}),
};

const TABLEAU_CSV = [
  "Day,Platform,Measure Names,Measure Values",
  "2026-12-08,Android,Cart,100",
  "2026-12-08,Android,Address,60",
  "2026-12-08,Android,Delivery Slot,45",
  "2026-12-08,Android,Payment,30",
  "2026-12-08,iOS,Cart,50",
  "2026-12-08,iOS,Address,40",
  "2026-12-08,iOS,Payment,20",
  "2026-12-08,iOS,Order placed,18",
].join("\n");

describe("analytics, research, ideas and teams", () => {
  let db: Db;
  let close: () => Promise<void>;
  let deps: ServiceDeps;
  let tableauCsv: string;

  beforeEach(async () => {
    ({ db, close } = await createTestDb());
    tableauCsv = TABLEAU_CSV;
    const tableau: ReportAdapter = {
      meta: { id: "tableau", name: "Tableau", kind: "reports", capabilities: ["reports"], auth: "apiKey" },
      testConnection: async (c) => (c.tokenSecret === "good" ? { ok: true } : { ok: false, message: "bad token" }),
      listViews: async () => [{ id: "v1", name: "Checkout funnel", group: "Growth" }],
      viewCsv: async () => tableauCsv,
    };
    deps = { db, vault: createVault(SECRET), registry: new AdapterRegistry().register(design).register(tableau), oauthApps: {} };
  });
  afterEach(async () => close());

  async function user(email: string, name = "Ada Lovelace") {
    const id = crypto.randomUUID();
    await db.insert(schema.users).values({ id, name, email });
    return { id, name, email };
  }

  async function checkoutFlow() {
    const u = await user("a@test.dev");
    const ws = await getOrCreateWorkspace(db, u);
    const integ = await saveOAuthIntegration(deps, { orgId: ws.orgId, adapterId: "figma", tokens: { accessToken: "t", accountId: "1" } });
    const src = await addDesignSource(deps, { ...ws, integrationId: integ.id, adapterId: "figma", file: "https://www.figma.com/design/AbC123xyz456/x" });
    await syncDesignSource(deps, src.id, ws.orgId);
    const [flow] = await db.select().from(schema.flows).where(eq(schema.flows.orgId, ws.orgId));
    return { u, ws, flowId: flow!.id, sourceId: src.id };
  }

  it("imports a Tableau view, maps steps to screens, and syncs again", async () => {
    const { u, ws, flowId, sourceId } = await checkoutFlow();
    await expect(saveApiKeyIntegration(deps, ws.orgId, "tableau", { serverUrl: "https://t.example.com", site: "", tokenName: "n", tokenSecret: "bad" })).rejects.toThrow(
      "bad token",
    );
    await saveApiKeyIntegration(deps, ws.orgId, "tableau", { serverUrl: "https://t.example.com", site: "", tokenName: "n", tokenSecret: "good" });

    const imp = await startImport(deps, ws, u.id, flowId, { source: "tableau", viewId: "v1", viewName: "Checkout funnel" });
    const preview = await previewImport(db, ws.orgId, imp.id);
    expect(preview.settings.mapping).toMatchObject({ format: "long", step: "Measure Names", platform: "Platform" });
    const byLabel = Object.fromEntries(preview.labels.map((l) => [l.label, l.nodeId]));
    const flow = (await getFlow(db, ws.orgId, flowId))!;
    const nodeId = (name: string) => flow.steps.find((s) => s.name === name)!.id;
    expect(byLabel).toEqual({ Cart: nodeId("Cart"), Address: nodeId("Address"), "Delivery Slot": nodeId("Delivery slot"), Payment: nodeId("Payment"), "Order placed": null });

    const { summary } = await applyImport(deps, ws, u.id, imp.id, preview.settings);
    expect(summary).toMatchObject({ days: 1, unmatched: ["Order placed"], platforms: expect.arrayContaining(["android", "ios"]) });

    const a = await flowAnalytics(db, ws.orgId, flow, { days: 7 });
    expect(a.hasData).toBe(true);
    expect(a.funnel!.steps.map((s) => s.users)).toEqual([150, 100, 45, 50]);
    expect(a.funnel!.conversion).toBe(33.3);
    expect(a.platforms).toEqual(["android", "ios"]);
    expect(a.biggestDrop).toMatchObject({ name: "Address", drop: 55 });

    // Figma re-sync keeps the flow, so the numbers stay attached.
    await syncDesignSource(deps, sourceId, ws.orgId);
    expect((await flowSummaries(db, ws.orgId))[flowId]?.conversion).toBe(33.3);

    // Sync from Tableau repeats the import with the saved mapping.
    tableauCsv = TABLEAU_CSV.replace("Android,Payment,30", "Android,Payment,90");
    await syncTableau(deps, ws, u.id, flowId);
    const b = await flowAnalytics(db, ws.orgId, flow, { days: 7 });
    expect(b.funnel!.steps.at(-1)!.users).toBe(110);

    const step = await stepDetail(db, ws.orgId, flow, nodeId("Address"));
    expect(step?.numbers.rows.find((r) => r.platform === "all")).toMatchObject({ users: 100, next: 45, rate: 45 });
    await addStepScreen(db, ws, u.id, nodeId("Address"), { screenNodeId: nodeId("Coupon sheet"), platform: "all", label: "Error" });
    const step2 = await stepDetail(db, ws.orgId, flow, nodeId("Address"));
    expect(step2?.screens.map((s) => s.label)).toEqual([null, "Error"]);
  });

  it("imports a wide CSV with a segment and reads it through a path", async () => {
    const { u, ws, flowId } = await checkoutFlow();
    const csv = "Date,Persona,Cart,Address,Payment\n08/12/2026,Student,100,50,10\n08/12/2026,Salaried,100,80,60";
    const imp = await startImport(deps, ws, u.id, flowId, { source: "csv", csv, fileName: "export.csv" });
    const preview = await previewImport(db, ws.orgId, imp.id, { dateFormat: "dmy" });
    expect(preview).toMatchObject({ segments: ["Salaried", "Student"], from: "2026-12-08" });
    await applyImport(deps, ws, u.id, imp.id, preview.settings);
    await expect(applyImport(deps, ws, u.id, imp.id, preview.settings)).rejects.toBeInstanceOf(UserFacingError);

    const flow = (await getFlow(db, ws.orgId, flowId))!;
    const ids = flow.mainPath.map((s) => s.id);
    const path = await createPath(db, ws.orgId, flowId, { name: "Students", segment: "Student", nodeIds: [ids[3]!, ids[0]!, ids[1]!] });
    expect(path.nodeIds).toEqual([ids[0], ids[1], ids[3]]); // kept in flow order
    const everyone = await flowAnalytics(db, ws.orgId, flow);
    const students = await flowAnalytics(db, ws.orgId, flow, { pathId: path.id });
    expect(everyone.funnel!.conversion).toBe(35);
    expect(students.funnel!.conversion).toBe(10);
    expect(students.segments).toEqual(["Salaried", "Student"]);
  });

  it("builds the sample lending app with numbers, a path, ideas and research", async () => {
    const u = await user("demo@test.dev");
    const ws = await getOrCreateWorkspace(db, u);
    const demo = await createDemoData(db, ws, u, TODAY);
    expect((await createDemoData(db, ws, u, TODAY)).created).toBe(false);
    const flow = (await getFlow(db, ws.orgId, demo.flowId!))!;
    const a = await flowAnalytics(db, ws.orgId, flow, { days: 30 });
    expect(a.platforms).toEqual(["android", "ios", "web"]);
    expect(a.outliers.some((o) => o.platform === "ios" && flow.steps.find((s) => s.id === o.key)?.name === "Verify OTP")).toBe(true);
    expect(a.markers).toHaveLength(1);
    expect(a.trend).toHaveLength(30);
    expect(a.paths.map((p) => p.name)).toEqual(["Students", "Self-employed"]);
    const students = await flowAnalytics(db, ws.orgId, flow, { pathId: a.paths[0]!.id });
    expect(students.funnel!.conversion!).toBeLessThan(a.funnel!.conversion!);

    const ideas = await listIdeas(db, ws.orgId, { flowId: flow.id });
    const shipped = ideas.find((i) => i.status === "shipped")!;
    expect(shipped.result?.change).toBeGreaterThan(5);

    const notes = await listNotes(db, ws.orgId);
    expect(notes.find((n) => n.text.includes("employment question"))?.step?.name).toBe("Employment");
    expect(Object.keys(await flowSummaries(db, ws.orgId))).toHaveLength(2);
  });

  it("keeps the sample's numbers off a real step with the same name", async () => {
    const u = await user("mix@test.dev");
    const ws = await getOrCreateWorkspace(db, u);
    await createDemoData(db, ws, u, TODAY);
    const { id: flowId } = await createFlow(db, ws, u.id, { name: "Real loan", steps: [{ name: "Phone Number" }, { name: "PAN" }, { name: "Approved" }] });
    let flow = (await getFlow(db, ws.orgId, flowId))!;
    const fresh = await flowAnalytics(db, ws.orgId, flow);
    expect(fresh.hasData).toBe(false);

    const csv = "Month,Phone Number,PAN,Approved,Unlock ATS,PF %\nOct 2026,1000,700,100,20500,5.9%\nNov 2026,1200,900,150,19000,6.1%";
    const imp = await startImport(deps, ws, u.id, flowId, { source: "csv", csv, fileName: "monthly.csv" });
    const preview = await previewImport(db, ws.orgId, imp.id);
    const { summary } = await applyImport(deps, ws, u.id, imp.id, preview.settings);
    expect(summary.metrics).toEqual(["Unlock ATS", "PF %"]);
    flow = (await getFlow(db, ws.orgId, flowId))!;
    const a = await flowAnalytics(db, ws.orgId, flow, { today: TODAY });
    expect(a.platforms).toEqual([]);
    expect(a).toMatchObject({ granularity: "month", month: "2026-11", partialMonth: null, monthsAvailable: ["2026-11-01", "2026-10-01"] });
    expect(a.funnel!.steps.map((s) => s.users)).toEqual([1200, 900, 150]);
    const ats = a.metrics.find((m) => m.name === "Unlock ATS")!;
    expect(ats).toMatchObject({ unit: "money", value: 19000, previous: 20500, series: [{ day: "2026-10-01", value: 20500 }, { day: "2026-11-01", value: 19000 }] });
    expect(a.metrics.find((m) => m.name === "PF %")!.value).toBeCloseTo(0.061);
    // The sample flow still has its own numbers.
    const [sample] = (await db.select().from(schema.flows).where(eq(schema.flows.orgId, ws.orgId))).filter((f) => f.name === "Loan application");
    const s = await flowAnalytics(db, ws.orgId, (await getFlow(db, ws.orgId, sample!.id))!, { days: 30 });
    expect(s.platforms).toEqual(["android", "ios", "web"]);
  });

  it("flags a step with more people than the one before instead of a negative drop", async () => {
    const { u, ws, flowId } = await checkoutFlow();
    const csv = "Date,Cart,Address,Payment\n2026-12-08,100,40,60";
    const imp = await startImport(deps, ws, u.id, flowId, { source: "csv", csv });
    await applyImport(deps, ws, u.id, imp.id, (await previewImport(db, ws.orgId, imp.id)).settings);
    const a = await flowAnalytics(db, ws.orgId, (await getFlow(db, ws.orgId, flowId))!);
    const [cart, address, , payment] = a.funnel!.steps;
    expect(address).toMatchObject({ users: 40, dropFromPrev: 60, rise: null, leave: null });
    expect(payment).toMatchObject({ users: 60, dropFromPrev: null, rise: 50 });
    expect(cart!.leave).toBe(60);
  });

  it("suggests, confirms and imports research notes; tracks ideas", async () => {
    const { u, ws, flowId } = await checkoutFlow();
    const flow = (await getFlow(db, ws.orgId, flowId))!;
    const note = await addNote(db, ws, u.id, { text: "Couldn't pick a delivery slot on Sunday" });
    expect(note.status).toBe("suggested");
    await linkNote(db, ws, u.id, note.id, "keep");
    expect((await listNotes(db, ws.orgId, { status: "confirmed" }))[0]?.step?.name).toBe("Delivery slot");
    expect(await importNotes(db, ws, u.id, "text,source\nPayment failed with my card,Survey\nNice app,Survey\n")).toEqual({ added: 2, suggested: 1 });

    const payment = flow.mainPath.find((s) => s.name === "Payment")!.id;
    const idea = await createIdea(db, ws, u.id, { flowId, nodeId: payment, statement: "Show UPI first" });
    await expect(createIdea(db, ws, u.id, { flowId, nodeId: payment, statement: "x", figmaUrl: "https://evil.com/x" })).rejects.toThrow("figma.com");
    const shipped = await updateIdea(db, ws.orgId, idea.id, { status: "shipped", shippedAt: "2026-12-01" });
    expect(shipped.shippedAt).toBe("2026-12-01");
    expect((await listIdeas(db, ws.orgId))[0]?.result?.note).toMatch(/next step/);
  });

  it("invites people with a role, switches workspaces, and notifies @mentions", async () => {
    const { u: owner, ws, flowId } = await checkoutFlow();
    const grace = await user("grace@test.dev", "Grace Hopper");
    const own = await getOrCreateWorkspace(db, grace);

    const invite = await createInvite(db, ws, owner.id, "viewer");
    expect(await describeInvite(db, invite.token)).toMatchObject({ workspace: "Ada's workspace", role: "viewer" });
    await acceptInvite(db, invite.token, grace.id);
    await expect(acceptInvite(db, invite.token, grace.id)).rejects.toThrow("expired or was already used");
    expect((await findWorkspace(db, grace.id))?.orgId).toBe(ws.orgId);
    expect((await listWorkspaces(db, grace.id)).map((w) => w.role).sort()).toEqual(["owner", "viewer"]);
    await switchWorkspace(db, grace.id, own.orgId);
    expect((await findWorkspace(db, grace.id))?.orgId).toBe(own.orgId);

    await expect(setMemberRole(db, ws, owner.id, "editor")).rejects.toThrow("at least one owner");
    await setMemberRole(db, ws, grace.id, "editor");
    expect((await listMembers(db, ws.orgId)).map((m) => m.role)).toEqual(["owner", "editor"]);

    await addComment(db, ws, owner, { targetType: "flow", targetId: flowId, body: "@Grace can you check the drop at Address?", link: `/flows/${flowId}`, where: "Checkout" });
    const threads = await listComments(db, ws.orgId, "flow", flowId);
    const graceWs = { ...ws, role: "editor" as const };
    await addComment(db, graceWs, grace, { targetType: "flow", targetId: flowId, parentId: threads[0]!.id, body: "On it", link: "/x", where: "Checkout" });
    expect((await listComments(db, ws.orgId, "flow", flowId))[0]?.replies).toHaveLength(1);
    expect((await listNotifications(db, ws.orgId, grace.id))[0]?.text).toContain("mentioned you");
    expect((await listNotifications(db, ws.orgId, owner.id))[0]?.text).toContain("replied");

    await removeMember(db, ws, grace.id);
    expect(await listMembers(db, ws.orgId)).toHaveLength(1);
  });
});
