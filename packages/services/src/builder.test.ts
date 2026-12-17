import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { createTestDb } from "@loupe/db/testing";
import { AdapterRegistry, parseFigmaFileKey, type DesignAdapter, type SheetAdapter, type SheetWorkbookDTO } from "@loupe/connectors";
import {
  addDesignSource,
  addStep,
  addStepScreen,
  applyImport,
  copyFlow,
  createExperiment,
  createFlow,
  createPath,
  createVault,
  deleteFlow,
  flowAnalytics,
  flowSummaries,
  getFlow,
  getOrCreateWorkspace,
  guessMapping,
  listDesignSources,
  listExperiments,
  listFigmaScreens,
  listFlows,
  moveStep,
  nodeSurfaces,
  NEW_STEP,
  parseCsv,
  parseMonth,
  previewImport,
  removeStep,
  saveOAuthIntegration,
  startImport,
  stepDetail,
  syncDesignSource,
  syncDueSheets,
  listSheets,
  removeSheet,
  syncSheet,
  updateStep,
  workbookCsv,
  type ServiceDeps,
} from "./index.js";

const design: DesignAdapter = {
  meta: { id: "figma", name: "Figma", kind: "design", capabilities: ["design"], auth: "oauth" },
  parseFileKey: parseFigmaFileKey,
  testConnection: async () => ({ ok: true }),
  getSnapshot: async () => ({
    name: "Lending",
    version: "1",
    frames: ["apply_v2", "otp_screen", "otp_error", "pan_new"].map((name, i) => ({ externalId: `1:${i}`, name, pageName: "Flows" })),
    flows: [{ name: "Apply", startExternalId: "1:0", frameExternalIds: ["1:0", "1:1"], edges: [{ from: "1:0", to: "1:1" }] }],
  }),
  getThumbnails: async (_c, _k, ids) => Object.fromEntries(ids.map((id) => [id, `https://img/${id}.png`])),
};

/** A monthly sheet: one tab per month, steps as rows, one column per platform. */
const tab = (title: string, scale: number): SheetWorkbookDTO["tabs"][number] => ({
  title,
  rows: [
    ["Loan application funnel"],
    ["Step", "Persona", "Variant", "Android", "iOS"],
    ["Apply", "", "", String(1000 * scale), String(500 * scale)],
    ["OTP", "", "", String(800 * scale), String(300 * scale)],
    ["PAN", "", "", String(600 * scale), String(240 * scale)],
    ["Approved", "", "", String(300 * scale), String(120 * scale)],
    ["Apply", "Student", "", "200", "100"],
    ["OTP", "Student", "", "120", "50"],
    ["OTP", "", "control", "400", "150"],
    ["PAN", "", "control", "280", "110"],
    ["OTP", "", "new_pan", "400", "150"],
    ["PAN", "", "new_pan", "340", "135"],
  ],
});

describe("flow builder, Google Sheets and A/B tests", () => {
  let db: Db;
  let close: () => Promise<void>;
  let deps: ServiceDeps;
  let workbook: SheetWorkbookDTO;
  let reads: (string | null)[];

  beforeEach(async () => {
    ({ db, close } = await createTestDb());
    workbook = { id: "sheet1234567890123456789012", title: "Loan funnel", tabs: [tab("Oct 2026", 1), tab("Nov 2026", 2)] };
    reads = [];
    const sheets: SheetAdapter = {
      meta: { id: "google-sheets", name: "Google Sheets", kind: "reports", capabilities: ["reports"], auth: "oauth" },
      testConnection: async () => ({ ok: true }),
      parseSpreadsheetId: (s) => s.match(/d\/([\w-]{20,})/)?.[1] ?? null,
      readWorkbook: async (creds, id) => {
        reads.push(creds?.accessToken ?? null);
        return { ...workbook, id };
      },
    };
    deps = { db, vault: createVault("test-secret-at-least-16-chars"), registry: new AdapterRegistry().register(design).register(sheets), oauthApps: {} };
  });
  afterEach(async () => close());

  async function setup() {
    const id = crypto.randomUUID();
    await db.insert(schema.users).values({ id, name: "Dee Signer", email: "d@test.dev" });
    const ws = await getOrCreateWorkspace(db, { id, name: "Dee Signer", email: "d@test.dev" });
    const integ = await saveOAuthIntegration(deps, { orgId: ws.orgId, adapterId: "figma", tokens: { accessToken: "t", accountId: "1" } });
    const src = await addDesignSource(deps, { ...ws, integrationId: integ.id, adapterId: "figma", file: "https://www.figma.com/design/AbC123xyz456/x" });
    await syncDesignSource(deps, src.id, ws.orgId);
    const frames = await listFigmaScreens(db, ws.orgId);
    const frame = (name: string) => frames.find((f) => f.name === name)!.id;
    return { u: { id }, ws, frame };
  }

  it("builds a flow, links Figma screens, adds states, side steps and personas", async () => {
    const { u, ws, frame } = await setup();
    const { id: flowId } = await createFlow(db, ws, u.id, {
      name: "Loan application",
      area: "Lending",
      steps: [{ name: "Apply", figmaNodeId: frame("apply_v2") }, { name: "OTP" }, { name: "Approved" }],
    });
    let flow = (await getFlow(db, ws.orgId, flowId))!;
    expect(flow.built).toBe(true);
    expect(flow.area).toBe("Lending");
    expect(flow.mainPath.map((s) => s.name)).toEqual(["Apply", "OTP", "Approved"]);
    expect(flow.mainPath[0]!.thumbnailUrl).toBe("https://img/1:0.png");

    const otp = flow.mainPath[1]!.id;
    const { id: pan } = await addStep(db, ws, u.id, flowId, { name: "PAN", after: otp });
    const { id: college } = await addStep(db, ws, u.id, flowId, { name: "College details", branchFrom: otp });
    await updateStep(db, ws, flowId, otp, { figmaNodeId: frame("otp_screen"), name: "Verify OTP" });
    await moveStep(db, ws.orgId, flowId, pan, "down");
    await moveStep(db, ws.orgId, flowId, pan, "up");
    flow = (await getFlow(db, ws.orgId, flowId))!;
    expect(flow.mainPath.map((s) => s.name)).toEqual(["Apply", "Verify OTP", "PAN", "Approved"]);
    expect(flow.sideScreens.map((s) => s.name)).toEqual(["College details"]);
    expect(flow.mainPath[1]!.thumbnailUrl).toBe("https://img/1:1.png");

    // States: one from Figma, one still to design.
    await addStepScreen(db, ws, u.id, otp, { screenNodeId: frame("otp_error"), platform: "all", label: "Error · wrong code" });
    await addStepScreen(db, ws, u.id, otp, { platform: "all", label: "Loading" });
    const detail = (await stepDetail(db, ws.orgId, flow, otp))!;
    expect(detail.screens.map((s) => s.label)).toEqual([null, "Error · wrong code", "Loading"]);
    expect(detail.frames.some((f) => f.name === "pan_new")).toBe(true);

    // A persona path keeps the side step right after the step it branches from.
    const apply = flow.mainPath[0]!.id;
    const path = await createPath(db, ws.orgId, flowId, { name: "Students", segment: "Student", nodeIds: [pan, college, apply, otp] });
    expect(path.nodeIds).toEqual([apply, otp, college, pan]);

    await removeStep(db, ws.orgId, flowId, college);
    expect((await getFlow(db, ws.orgId, flowId))!.sideScreens).toEqual([]);

    // Board steps never show up as a design file, and an editable copy of a Figma flow works.
    expect((await listDesignSources(deps, ws.orgId)).map((s) => s.name)).toEqual(["Lending"]);
    const figmaFlow = (await listFlows(db, ws.orgId)).find((f) => !f.built)!;
    const copy = await copyFlow(db, ws, u.id, figmaFlow.id);
    const copied = (await getFlow(db, ws.orgId, copy.id))!;
    expect(copied.built).toBe(true);
    expect(copied.mainPath.map((s) => [s.name, s.thumbnailUrl])).toEqual([
      ["apply_v2", "https://img/1:0.png"],
      ["otp_screen", "https://img/1:1.png"],
    ]);
    await deleteFlow(db, ws.orgId, copy.id);
    expect(await getFlow(db, ws.orgId, copy.id)).toBeUndefined();
  });

  it("gives every built step its own numbers, even when added under one name", async () => {
    const { u, ws } = await setup();
    const { id: flowId } = await createFlow(db, ws, u.id, { name: "Same names", steps: [{ name: "New step" }, { name: "New step" }] });
    const flow = (await getFlow(db, ws.orgId, flowId))!;
    const ids = flow.mainPath.map((s) => s.id);
    const surfaces = await nodeSurfaces(db, ws.orgId, ids);
    expect(new Set(ids.map((i) => surfaces.get(i))).size).toBe(2);
  });

  it("repairs steps that share numbers and sample rows left on a real step", async () => {
    const { readFileSync } = await import("node:fs");
    const { u, ws } = await setup();
    const { id: flowId } = await createFlow(db, ws, u.id, { name: "Broken", steps: [{ name: "Phone Number" }, { name: "KFS" }, { name: "Sign Agreement" }] });
    const ids = (await getFlow(db, ws.orgId, flowId))!.mainPath.map((s) => s.id);
    const surfaces = await nodeSurfaces(db, ws.orgId, ids);
    const [phone, kfs, sign] = ids.map((i) => surfaces.get(i)!);
    // The old state: KFS and Sign Agreement on one surface, sample rows next to real ones.
    await db.update(schema.mappings).set({ surfaceId: kfs }).where(eq(schema.mappings.designNodeId, ids[2]!));
    await db.update(schema.productSurfaces).set({ name: "New step" }).where(eq(schema.productSurfaces.id, kfs!));
    await db.insert(schema.surfaceMetrics).values([
      { orgId: ws.orgId, surfaceId: phone!, platform: "all", segment: "", day: "2026-11-01", users: 1000 },
      { orgId: ws.orgId, surfaceId: phone!, platform: "android", segment: "Salaried", day: "2026-11-02", users: 50 },
    ]);
    const file = new URL("../../db/migrations/0011_repair_shared_steps.sql", import.meta.url);
    await db.execute(sql.raw(readFileSync(file, "utf8")));
    const after = await nodeSurfaces(db, ws.orgId, ids);
    expect(new Set(ids.map((i) => after.get(i))).size).toBe(3);
    expect(sign).toBeDefined();
    const left = await db.select().from(schema.surfaceMetrics).where(eq(schema.surfaceMetrics.surfaceId, phone!));
    expect(left.map((r) => r.platform)).toEqual(["all"]);
  });

  it("reads monthly Google Sheet tabs, maps columns to steps, A/B variants and keeps syncing", async () => {
    const { u, ws } = await setup();
    const { id: flowId } = await createFlow(db, ws, u.id, { name: "Loan application", steps: [{ name: "Apply" }, { name: "OTP" }] });
    const imp = await startImport(deps, ws, u.id, flowId, { source: "sheets", link: "https://docs.google.com/spreadsheets/d/sheet1234567890123456789012/edit" });
    expect(reads).toEqual([null]); // no Google connection: read as a link-shared sheet

    const preview = await previewImport(db, ws.orgId, imp.id);
    expect(preview.settings.mapping).toMatchObject({ format: "long", step: "Step", platformColumns: ["Android", "iOS"], date: "Sheet tab", segment: "Persona", variant: "Variant" });
    expect(preview.tabs).toEqual([
      { title: "Oct 2026", rows: 10, skipped: false },
      { title: "Nov 2026", rows: 10, skipped: false },
    ]);
    expect(preview.variants).toEqual(["control", "new_pan"]);
    expect(preview.segments).toEqual(["Student"]);
    expect(preview.labels.map((l) => [l.label, l.nodeId !== null])).toEqual([
      ["Apply", true],
      ["OTP", true],
      ["PAN", false],
      ["Approved", false],
    ]);

    // PAN and Approved aren't steps yet: take them from the data.
    const labelMap = { ...preview.settings.labelMap, PAN: NEW_STEP, Approved: NEW_STEP };
    const { summary } = await applyImport(deps, ws, u.id, imp.id, { ...preview.settings, labelMap });
    expect(summary).toMatchObject({ from: "2026-10-01", to: "2026-11-01", platforms: ["android", "ios"], variants: ["control", "new_pan"], unmatched: [], tabs: ["Oct 2026", "Nov 2026"] });

    let flow = (await getFlow(db, ws.orgId, flowId))!;
    expect(flow.mainPath.map((s) => s.name)).toEqual(["Apply", "OTP", "PAN", "Approved"]);
    const a = await flowAnalytics(db, ws.orgId, flow, { days: 30 });
    expect(a.granularity).toBe("month");
    expect(a.from).toBe("2026-11-01");
    // Nov only: A/B rows never add into the totals.
    expect(a.funnel!.steps.map((s) => s.users)).toEqual([3000, 2200, 1680, 840]);
    expect(a.change).toBe(0);
    expect(a.segments).toEqual(["Student"]);
    expect((await flowAnalytics(db, ws.orgId, flow, { days: 60 })).funnel!.steps[0]!.users).toBe(4500);
    expect((await flowSummaries(db, ws.orgId))[flowId]?.conversion).toBe(28);

    // An A/B test on OTP: the new PAN screen gets more people to PAN.
    const otp = flow.mainPath[1]!.id;
    await createExperiment(db, ws, u.id, flowId, otp, {
      name: "PAN typed instead of photo",
      startedAt: "2026-10-01",
      variants: [{ key: "control", name: "Photo upload" }, { key: "new_pan", name: "Typed PAN" }],
    });
    const [test] = await listExperiments(db, ws.orgId, flow, otp);
    expect(test!.variants.map((v) => [v.name, v.users, v.next, v.rate])).toEqual([
      ["Photo upload", 1100, 780, 70.9],
      ["Typed PAN", 1100, 950, 86.4],
    ]);
    expect(test!.variants[1]!.lift).toBe(15.5);
    expect(test!.variants[1]!.p).toBeLessThan(0.001);
    expect(test!.leader).toBe("Typed PAN");

    // A new month appears in the sheet: syncing picks it up with the saved mapping.
    workbook.tabs.push(tab("Dec 2026", 3));
    await db.update(schema.metricImports).set({ appliedAt: new Date(Date.now() - 7 * 3600_000) }).where(eq(schema.metricImports.id, imp.id));
    expect(await syncDueSheets(deps)).toEqual({ due: 1, ok: 1 });
    flow = (await getFlow(db, ws.orgId, flowId))!;
    const dec = await flowAnalytics(db, ws.orgId, flow, { days: 30, today: "2027-01-10" });
    expect(dec.from).toBe("2026-12-01");
    expect(dec.funnel!.steps[0]!.users).toBe(4500);
    expect(dec.monthsAvailable).toEqual(["2026-12-01", "2026-11-01", "2026-10-01"]);
    // While December is the current month it is still filling up: November shows unless asked.
    const midDec = await flowAnalytics(db, ws.orgId, flow, { days: 30, today: "2026-12-17" });
    expect(midDec).toMatchObject({ from: "2026-11-01", month: "2026-11", partialMonth: "2026-12-01" });
    expect((await flowAnalytics(db, ws.orgId, flow, { month: "2026-12", today: "2026-12-17" })).from).toBe("2026-12-01");
    expect((await flowAnalytics(db, ws.orgId, flow, { days: 90, today: "2027-01-10" })).months).toBe(3);
    expect(await syncDueSheets(deps)).toEqual({ due: 0, ok: 0 });

    // A sheet that can't be read keeps the error on the import.
    workbook.tabs = [];
    await expect(syncSheet(deps, ws, u.id, imp.id)).rejects.toThrow(/header row/);
    const [row] = await db.select().from(schema.metricImports).where(eq(schema.metricImports.id, imp.id));
    expect(row!.lastSyncError).toMatch(/header row/);

    // The Integrations page lists the sheet; removing it stops syncing but keeps the numbers.
    const sheets = await listSheets(db, ws.orgId);
    expect(sheets).toHaveLength(1);
    expect(sheets[0]).toMatchObject({ flowId, autoSync: true, tabs: 3 });
    expect(sheets[0]!.lastSyncError).toMatch(/header row/);
    expect(await removeSheet(db, ws.orgId, sheets[0]!.id)).toBeTruthy();
    expect(await listSheets(db, ws.orgId)).toEqual([]);
    expect((await flowAnalytics(db, ws.orgId, flow, { days: 30, today: "2027-01-10" })).funnel!.steps[0]!.users).toBe(4500);
  });

  it("reads month names and sheet layouts", () => {
    expect(["Jan 2026", "January-26", "Sept 2026", "2026-03", "04/2026", "Nov'26 data", "Market 2026", "Jan 26"].map(parseMonth)).toEqual([
      "2026-01-01", "2026-01-01", "2026-09-01", "2026-03-01", "2026-04-01", "2026-11-01", null, null,
    ]);
    const csv = workbookCsv({ tabs: [{ title: "Dec 2026", rows: [["Date", "Apply", "OTP"], ["2026-12-01", "10", "8"]] }, { title: "Notes", rows: [["just text"]] }] }, []);
    const rows = parseCsv(csv);
    expect(rows).toEqual([{ "Sheet tab": "Dec 2026", Date: "2026-12-01", Apply: "10", OTP: "8" }]);
    // A real date column wins over the tab name.
    expect(guessMapping(Object.keys(rows[0]!), rows)).toMatchObject({ format: "wide", date: "Date", steps: ["Apply", "OTP"] });
  });
});
