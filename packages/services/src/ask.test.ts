import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schema, type Db } from "@loupe/db";
import { createTestDb } from "@loupe/db/testing";
import { askCorpus, askLoupe, askStarters, isSmallTalk, createSampleResearch, getOrCreateWorkspace, rankSources, terms, type AskSource, type Workspace } from "./index.js";

const TODAY = "2026-12-18";
const cfg = { apiKey: "test", baseUrl: "https://ai.test/v1", model: "m" };

describe("Ask Loupe", () => {
  let db: Db;
  let close: () => Promise<void>;
  let ws: Workspace;
  let corpus: AskSource[];
  const user = { id: "u-1", name: "Riya", email: "riya@test.dev" };

  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    await db.insert(schema.users).values(user);
    ws = await getOrCreateWorkspace(db, user);
    await createSampleResearch(db, ws, user, TODAY);
    corpus = await askCorpus(db, ws.orgId);
  });
  afterAll(async () => close());

  it("turns studies, notes and numbers into citable snippets", () => {
    const kinds = new Set(corpus.map((s) => s.kind));
    for (const k of ["study", "finding", "suggestion", "funnel"] as const) expect(kinds).toContain(k);
    const f = corpus.find((s) => s.kind === "finding" && s.text.includes("Upload failed"))!;
    expect(f).toMatchObject({ stepName: "Upload failed", flowName: "Loan application" });
    expect(f.href).toMatch(/^\/research\/studies\/.+#finding-1$/);
    expect(f.text).toContain('"It just said upload failed.');
    const funnel = corpus.find((s) => s.kind === "funnel" && s.flowName === "Loan application")!;
    expect(funnel.text).toMatch(/% of people who start the flow finish it/);
  });

  it("stems words and ranks what the question is about first", () => {
    expect(terms("Uploading the PAN failed for users")).toEqual(["upload", "pan", "fail"]);
    const top = rankSources("Why do people leave at Upload PAN?", corpus).slice(0, 4);
    expect(top.some((s) => s.stepName === "Upload PAN" || s.stepName === "Upload failed")).toBe(true);
    expect(top[0]!.kind).not.toBe("idea");
    expect(rankSources("zebra quantum", corpus)).toEqual([]);
    expect(rankSources("the and of", corpus)).toEqual([]);
  });

  it("answers with citations renumbered to the sources used, dropping made-up ones", async () => {
    let prompt = "";
    const fetchImpl = (async (_u: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      prompt = body.messages[1].content;
      const content = JSON.stringify({
        answer: "The upload error gives no reason, so people retry the same photo [3]. Self-employed people often don't have the card at hand [3][1]. Nobody has tested this [42].",
        followUps: ["What did the camera guide change?"],
      });
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
    }) as typeof fetch;
    const res = await askLoupe(db, ws.orgId, cfg, "  Why do people leave at   Upload PAN? ", { corpus, fetchImpl });
    expect(res.question).toBe("Why do people leave at Upload PAN?");
    expect(prompt).toMatch(/^Sources:\n\[1\] \(/);
    expect(prompt).toContain("Question: Why do people leave at Upload PAN?");
    expect(res.answer).toBe(
      "The upload error gives no reason, so people retry the same photo [1]. Self-employed people often don't have the card at hand [1][2]. Nobody has tested this.",
    );
    expect(res.sources).toHaveLength(2);
    expect(res.followUps).toEqual(["What did the camera guide change?"]);
  });

  it("still finds the sources without AI, and refuses empty questions", async () => {
    const res = await askLoupe(db, ws.orgId, { ...cfg, apiKey: undefined }, "GST number for small sellers", { corpus });
    expect(res).toMatchObject({ answer: null, ai: false });
    expect(res.sources[0]!.text).toContain("GST");
    await expect(askLoupe(db, ws.orgId, cfg, " ? ", { corpus })).rejects.toThrow("Ask a question");
    const none = await askLoupe(db, ws.orgId, cfg, "zebra quantum", { corpus, fetchImpl: (() => { throw new Error("should not call AI"); }) as unknown as typeof fetch });
    expect(none).toMatchObject({ answer: null, sources: [] });
  });

  it("answers small talk with an intro and starters instead of 'nothing found'", async () => {
    const noAi = (() => { throw new Error("should not call AI"); }) as unknown as typeof fetch;
    for (const q of ["hi how are you", "Hello!", "thanks", "what can you do?"]) {
      expect(isSmallTalk(q)).toBe(true);
      const res = await askLoupe(db, ws.orgId, cfg, q, { corpus, fetchImpl: noAi });
      expect(res.answer).toMatch(/^Hi! I answer questions about your product/);
      expect(res.sources).toEqual([]);
      expect(res.followUps.length).toBeGreaterThan(0);
    }
    expect(isSmallTalk("Why do people leave at Upload PAN?")).toBe(false);
  });

  it("suggests starter questions from the workspace", async () => {
    const s = await askStarters(db, ws.orgId);
    expect(s.length).toBeGreaterThanOrEqual(3);
    expect(s.join(" ")).toMatch(/Loan application|Repay EMI|Quick reorder|Checkout/);
  });
});
