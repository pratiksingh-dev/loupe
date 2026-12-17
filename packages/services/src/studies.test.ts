import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { createTestDb } from "@loupe/db/testing";
import {
  createRequest,
  createSampleResearch,
  createStudy,
  draftFindings,
  getOrCreateWorkspace,
  getStudy,
  listNotifications,
  listRequests,
  listStudies,
  researchForStep,
  startStudyFromRequest,
  stepChoices,
  updateRequest,
  updateStudy,
  UserFacingError,
  type Workspace,
} from "./index.js";

const TODAY = "2026-12-18";

describe("research studies and requests", () => {
  let db: Db;
  let close: () => Promise<void>;
  let ws: Workspace;
  const pm = { id: "u-pm", name: "Arjun PM", email: "pm@test.dev" };
  const researcher = { id: "u-res", name: "Riya Researcher", email: "riya@test.dev" };

  beforeEach(async () => {
    ({ db, close } = await createTestDb());
    await db.insert(schema.users).values([pm, researcher]);
    ws = await getOrCreateWorkspace(db, researcher);
    await db.insert(schema.memberships).values({ userId: pm.id, orgId: ws.orgId, role: "editor" });
  });
  afterEach(async () => close());

  it("adds sample studies of every kind, linked to the sample flows, once", async () => {
    expect(await createSampleResearch(db, ws, researcher, TODAY)).toEqual({ created: 8 });
    expect(await createSampleResearch(db, ws, researcher, TODAY)).toEqual({ created: 0 });

    const all = await listStudies(db, ws.orgId);
    expect(all).toHaveLength(8);
    expect(new Set(all.map((s) => s.type))).toEqual(new Set(["usability", "interviews", "benchmarking", "analytics", "survey", "field_visit"]));

    const kyc = all.find((s) => s.title === "KYC flow usability, round 2")!;
    expect(kyc).toMatchObject({ status: "published", counts: { sources: 3, findings: 3, suggestions: 3 }, flows: [{ name: "Loan application" }] });

    expect(await listStudies(db, ws.orgId, { type: "benchmarking" })).toHaveLength(1);
    expect((await listStudies(db, ws.orgId, { q: "GST" })).map((s) => s.title)).toEqual(["Why self-employed users stall at Employment"]);
    const loanFlowId = kyc.flows[0]!.id;
    expect((await listStudies(db, ws.orgId, { flowId: loanFlowId })).length).toBeGreaterThanOrEqual(5);

    const full = (await getStudy(db, ws.orgId, kyc.id))!;
    expect(full.researcher?.name).toBe("Riya Researcher");
    expect(full.linkViews.map((l) => l.nodeName)).toEqual(["Upload PAN", "Upload failed"]);
    const first = full.findings[0]!;
    expect(full.findingSteps[first.id]).toMatchObject({ flowName: "Loan application", nodeName: "Upload failed" });
    expect(first.evidence[0]).toMatchObject({ label: "P4", at: "14:32", sourceId: full.sources[0]!.id });

    // The step shows the research about it.
    const uploadPan = full.linkViews[0]!.nodeId!;
    const onStep = await researchForStep(db, ws.orgId, uploadPan);
    expect(onStep.map((r) => r.title)).toEqual(["KYC flow usability, round 2"]);
    expect(onStep[0]!.findings.map((f) => f.statement)).toHaveLength(2);

    const reqs = await listRequests(db, ws.orgId);
    expect(reqs).toHaveLength(3);
    expect(reqs.find((r) => r.status === "done")?.studyTitle).toBe("Loan offer screen — benchmark of 6 lending apps");
  });

  it("cleans a study on save: ids, empty rows, foreign links, sources and findings references", async () => {
    await createSampleResearch(db, ws, researcher, TODAY);
    const step = (await stepChoices(db, ws.orgId)).find((c) => c.name === "Verify OTP")!;
    const { id } = await createStudy(db, ws, researcher.id, {
      title: "  OTP quick test  ",
      type: "usability",
      status: "planned",
      links: [{ flowId: "00000000-0000-0000-0000-000000000000", nodeId: null }],
      sources: [
        { id: "s1", kind: "video", title: "", url: "drive.google.com/file/d/abc", note: null },
        { kind: "doc", title: "", url: null, note: null },
        { kind: "link", title: "Evil", url: "javascript:alert(1)", note: null },
      ],
      findings: [
        { id: "f1", statement: "People wait for the SMS", detail: null, flowId: null, nodeId: step.nodeId, evidence: [{ sourceId: "s1", label: "P1", at: "01:02", quote: null }, { sourceId: "nope" }] },
        { statement: "   ", detail: null, flowId: null, nodeId: null },
      ],
      suggestions: [{ text: "Autofill", findingId: "f1", status: "new" }, { text: "Orphan", findingId: "missing", status: "new" }],
      metrics: [{ label: "Time to OTP", value: "38s", note: null }, { label: "", value: "", note: null }],
    });
    const s = (await getStudy(db, ws.orgId, id))!;
    expect(s.title).toBe("OTP quick test");
    expect(s.sources.map((x) => [x.title, x.url])).toEqual([
      ["drive.google.com", "https://drive.google.com/file/d/abc"],
      ["Evil", null],
    ]);
    expect(s.findings).toHaveLength(1);
    expect(s.findings[0]).toMatchObject({ flowId: step.flowId, nodeId: step.nodeId });
    expect(s.findings[0]!.evidence).toEqual([
      { sourceId: "s1", label: "P1", at: "01:02", quote: null },
      { sourceId: null, label: null, at: null, quote: null },
    ].filter((e) => e.sourceId || e.label));
    expect(s.suggestions.map((g) => [g.text, g.findingId])).toEqual([
      ["Autofill", "f1"],
      ["Orphan", null],
    ]);
    expect(s.metrics).toHaveLength(1);
    expect(s.links).toEqual([{ flowId: step.flowId, nodeId: step.nodeId }]); // from the finding; the foreign flow was dropped
    await expect(createStudy(db, ws, researcher.id, { title: " ", type: "other", status: "planned" })).rejects.toBeInstanceOf(UserFacingError);
  });

  it("takes a request from ask to published study, and tells the person who asked", async () => {
    await createSampleResearch(db, ws, researcher, TODAY);
    const step = (await stepChoices(db, ws.orgId)).find((c) => c.name === "Loan offer")!;
    await expect(createRequest(db, ws, pm.id, { type: "usability", question: "Hmm?" })).rejects.toThrow("Pick the flow");
    const req = await createRequest(db, ws, pm.id, {
      type: "usability",
      question: "Do people understand the new tenure slider?",
      decision: "Ship slider or keep dropdown",
      flowId: step.flowId,
      nodeIds: [step.nodeId, "not-a-step"],
    });
    let [mine] = (await listRequests(db, ws.orgId)).filter((r) => r.id === req.id);
    expect(mine).toMatchObject({ status: "new", requester: "Arjun PM", flowName: "Loan application", stepNames: ["Loan offer"] });

    await updateRequest(db, ws, researcher.id, req.id, { status: "planned", assigneeId: researcher.id });
    const study = await startStudyFromRequest(db, ws, researcher.id, req.id);
    [mine] = (await listRequests(db, ws.orgId)).filter((r) => r.id === req.id);
    expect(mine).toMatchObject({ status: "in_progress", assignee: "Riya Researcher", studyId: study.id });

    const draft = (await getStudy(db, ws.orgId, study.id))!;
    expect(draft).toMatchObject({ type: "usability", status: "in_progress", request: { question: "Do people understand the new tenure slider?" } });
    expect(draft.objective).toContain("Decision it informs: Ship slider or keep dropdown");

    await updateStudy(db, ws, researcher.id, study.id, { ...draft, status: "published" });
    [mine] = (await listRequests(db, ws.orgId)).filter((r) => r.id === req.id);
    expect(mine!.status).toBe("done");
    const notes = await listNotifications(db, ws.orgId, pm.id);
    expect(notes.map((n) => n.text)).toEqual(
      expect.arrayContaining([expect.stringContaining("was planned"), expect.stringContaining("is published")]),
    );
    const [row] = await db.select().from(schema.researchRequests).where(eq(schema.researchRequests.id, req.id));
    expect(row!.studyId).toBe(study.id);
  });
});

describe("draftFindings (free AI)", () => {
  const cfg = { apiKey: "test", baseUrl: "https://ai.test/v1", model: "m" };
  const material = `P4 (14:32): It just said upload failed. I tried three times with the same photo.
P7 (08:15): What's wrong with it? It's my PAN card.
Moderator: did you see the help text? P4: No, I didn't notice anything.`;

  const reply = (content: unknown, status = 200) =>
    (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.response_format).toEqual({ type: "json_object" });
      expect(body.messages[1].content).toContain("Upload PAN");
      return new Response(JSON.stringify({ choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }] }), { status });
    }) as typeof fetch;

  it("returns findings with real quotes only, and steps only from the list", async () => {
    const out = await draftFindings(
      cfg,
      { text: material, steps: ["Upload PAN", "Upload failed"] },
      reply({
        findings: [
          {
            statement: "Upload errors give no reason",
            step: "Upload failed",
            quotes: [
              { quote: "It just said upload failed. I tried three times with the same photo.", speaker: "P4", at: "14:32" },
              { quote: "This app is the best I have ever used", speaker: "P9", at: "99:99" },
            ],
          },
          { statement: "Nobody noticed the help text", step: "Some other screen", quotes: [] },
        ],
        suggestions: [{ text: "Explain why the upload failed", finding: 0 }, { text: "x y z", finding: 7 }],
      }),
    );
    expect(out.findings[0]!.quotes.map((q) => q.speaker)).toEqual(["P4"]); // invented quote dropped
    expect(out.findings[0]!.step).toBe("Upload failed");
    expect(out.findings[1]!.step).toBeNull();
    expect(out.suggestions.map((s) => s.finding)).toEqual([0, null]);
  });

  it("explains limits and errors plainly", async () => {
    await expect(draftFindings({ ...cfg, apiKey: undefined }, { text: material, steps: [] })).rejects.toThrow("isn't set up");
    await expect(draftFindings(cfg, { text: "too short", steps: [] })).rejects.toThrow("Paste a bit more");
    await expect(draftFindings(cfg, { text: "x".repeat(25_000), steps: [] })).rejects.toThrow("Paste up to 16k");
    await expect(draftFindings(cfg, { text: material, steps: ["Upload PAN"] }, reply({ error: "busy" }, 429))).rejects.toThrow("free AI limit");
    await expect(draftFindings(cfg, { text: material, steps: ["Upload PAN"] }, reply("not json at all"))).rejects.toThrow("unexpected way");
  });
});
