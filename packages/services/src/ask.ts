/**
 * Ask Loupe: answer a question from everything the workspace knows — studies (findings, quotes,
 * suggestions, numbers), quick notes, ideas, A/B tests and each flow's funnel — with every claim
 * cited. Retrieval is plain keyword ranking (no paid embeddings); the answer comes from the free
 * OpenAI-compatible model in ai.ts and may only use the numbered sources it is given.
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, type Db } from "@loupe/db";
import { aiEnabled, chatJson, type AiConfig } from "./ai.js";
import { assistantGetFunnel, assistantListExperiments, type AssistantCtx } from "./assistant.js";
import { listFlows } from "./flows.js";
import { flowSummaries } from "./analytics.js";
import { listIdeas } from "./ideas.js";
import { listNotes, stepChoices } from "./research.js";
import { STUDY_TYPE_LABEL, type StudyType } from "./studies.js";
import { UserFacingError } from "./errors.js";

export type AskSourceKind = "finding" | "study" | "suggestion" | "note" | "idea" | "test" | "funnel";

export interface AskSource {
  kind: AskSourceKind;
  /** Short label for the source card, e.g. the study title or "Loan application funnel". */
  title: string;
  /** What the model reads. */
  text: string;
  /** What the source card shows: the gist in plain words. */
  excerpt: string;
  /** In-app link, e.g. /research/studies/…#finding-2 */
  href: string;
  /** Where it is about, if anywhere. */
  flowId: string | null;
  flowName: string | null;
  stepName: string | null;
  date: string | null;
}

export interface AskAnswer {
  question: string;
  /** Null when AI is off: the sources are still returned. */
  answer: string | null;
  /** The sources, numbered as cited in the answer ([1] = sources[0]). Only cited ones when there is an answer. */
  sources: AskSource[];
  followUps: string[];
  ai: boolean;
}

/* ---------------- corpus ---------------- */

const day = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);

/** Everything Ask Loupe can cite, as small self-contained text snippets. */
export async function askCorpus(db: Db, orgId: string, opts: { maxFlows?: number } = {}): Promise<AskSource[]> {
  const ctx: AssistantCtx = { db, orgId, webUrl: "" };
  const [studies, notes, ideas, steps, flows] = await Promise.all([
    db.select().from(schema.studies).where(eq(schema.studies.orgId, orgId)),
    listNotes(db, orgId),
    listIdeas(db, orgId),
    stepChoices(db, orgId),
    listFlows(db, orgId, 0),
  ]);
  const step = new Map(steps.map((s) => [s.nodeId, s]));
  const flowName = new Map(flows.map((f) => [f.id, f.name]));
  const out: AskSource[] = [];

  for (const s of studies) {
    const kind = STUDY_TYPE_LABEL[s.type as StudyType] ?? "Study";
    const href = `/research/studies/${s.id}`;
    const date = s.endDate ?? s.startDate ?? day(s.updatedAt);
    const firstFlow = s.links[0]?.flowId ?? null;
    const sourceTitle = new Map(s.sources.map((x) => [x.id, x.title]));
    const status = s.status === "published" ? "" : ` (${s.status === "planned" ? "planned, not done yet" : "still in progress"})`;
    out.push({
      kind: "study",
      title: s.title,
      text: [
        `${kind}${status}: ${s.title}.`,
        s.objective && `Objective: ${s.objective}`,
        s.process && `Process: ${s.process}`,
        s.featureName && `About the new feature: ${s.featureName}.`,
        s.metrics.length ? `Numbers: ${s.metrics.map((m) => `${m.label} ${m.value}${m.note ? ` (${m.note})` : ""}`).join("; ")}.` : null,
      ]
        .filter(Boolean)
        .join(" "),
      excerpt: s.objective ?? s.process ?? s.title,
      href,
      flowId: firstFlow,
      flowName: firstFlow ? (flowName.get(firstFlow) ?? null) : null,
      stepName: null,
      date,
    });
    s.findings.forEach((f, i) => {
      const st = f.nodeId ? step.get(f.nodeId) : undefined;
      const quotes = f.evidence
        .filter((e) => e.quote)
        .map((e) => `"${e.quote}"${[e.label, e.at && `at ${e.at}`, e.sourceId && sourceTitle.get(e.sourceId)].filter(Boolean).length ? ` (${[e.label, e.at && `at ${e.at}`, e.sourceId && sourceTitle.get(e.sourceId)].filter(Boolean).join(", ")})` : ""}`);
      out.push({
        kind: "finding",
        title: `${s.title} — finding ${i + 1}`,
        text: [
          `Finding from the ${kind.toLowerCase()} "${s.title}"${status}${st ? `, about ${st.flowName} → ${st.name}` : ""}: ${f.statement}`,
          f.detail,
          quotes.length ? `Quotes: ${quotes.join(" ")}` : null,
        ]
          .filter(Boolean)
          .join(" "),
        excerpt: (() => {
          const q = f.evidence.find((e) => e.quote);
          return q ? `${f.statement} — “${q.quote}”${q.label ? ` (${q.label})` : ""}` : f.statement;
        })(),
        href: `${href}#finding-${i + 1}`,
        flowId: st?.flowId ?? firstFlow,
        flowName: st?.flowName ?? (firstFlow ? (flowName.get(firstFlow) ?? null) : null),
        stepName: st?.name ?? null,
        date,
      });
    });
    for (const g of s.suggestions) {
      const fi = g.findingId ? s.findings.findIndex((f) => f.id === g.findingId) : -1;
      const label = { new: "not started", in_design: "in design", shipped: "shipped", dropped: "dropped" }[g.status];
      out.push({
        kind: "suggestion",
        title: `${s.title} — suggestion`,
        text: `Suggestion from "${s.title}" (status: ${label})${fi >= 0 ? `, following finding "${s.findings[fi]!.statement}"` : ""}: ${g.text}`,
        excerpt: `${g.text} (${label})`,
        href,
        flowId: firstFlow,
        flowName: firstFlow ? (flowName.get(firstFlow) ?? null) : null,
        stepName: null,
        date,
      });
    }
  }

  for (const n of notes) {
    out.push({
      kind: "note",
      title: n.sourceLabel ? `Note · ${n.sourceLabel}` : "Quick note",
      text: `Research note${n.sourceLabel ? ` from ${n.sourceLabel}` : ""}${n.step ? ` about ${n.step.flowName} → ${n.step.name}` : ""}: ${n.text}`,
      excerpt: n.text,
      href: n.step ? `/flows/${n.step.flowId}/steps/${n.step.nodeId}` : "/research/notes",
      flowId: n.step?.flowId ?? null,
      flowName: n.step?.flowName ?? null,
      stepName: n.step?.name ?? null,
      date: day(n.createdAt),
    });
  }

  for (const i of ideas) {
    const r = i.result;
    const result =
      r?.before && r.after && r.change != null
        ? ` Result: reaching ${r.nextName ?? "the next step"} went from ${pct(r.before.rate)} to ${pct(r.after.rate)} (${r.change > 0 ? "+" : ""}${Math.round(r.change * 1000) / 10} pts).`
        : "";
    const f = i.flowId ? flowName.get(i.flowId) : undefined;
    out.push({
      kind: "idea",
      title: `Idea${f ? ` · ${f}` : ""}`,
      text: `Design idea${f ? ` for ${f}` : ""} (status: ${i.status}${i.shippedAt ? `, shipped ${i.shippedAt}` : ""}): ${i.statement}${i.expected ? ` Expected: ${i.expected}` : ""}${result}`,
      excerpt: `${i.statement}${result}`,
      href: i.flowId ? `/flows/${i.flowId}` : "/flows",
      flowId: i.flowId,
      flowName: f ?? null,
      stepName: null,
      date: i.shippedAt ?? day(i.createdAt),
    });
  }

  const active = flows.filter((f) => !f.archivedAt).slice(0, opts.maxFlows ?? 20);
  for (const f of active) {
    try {
      const a = await assistantGetFunnel(ctx, { flowId: f.id, days: 30 });
      if (!a.hasNumbers || !("funnel" in a) || !a.funnel) continue;
      const steps = a.funnel.steps.map((s) => `${s.name} ${s.users ?? "?"} people${s.leaveHerePct != null ? ` (${s.leaveHerePct}% of them don't reach the next step)` : ""}`).join("; ");
      const platforms = a.byPlatform.map((p) => `${p.platform} ${p.conversionPct}%`).join(", ");
      out.push({
        kind: "funnel",
        title: `${f.name} funnel`,
        text: [
          `Numbers for the ${f.name} flow, ${a.period.from} to ${a.period.to}: ${a.funnel.conversionPct}% of people who start the flow finish it`,
          a.changePts != null ? ` (${a.changePts > 0 ? "+" : ""}${a.changePts} pts vs the period before)` : "",
          `. Steps: ${steps}.`,
          a.biggestDrop ? ` Biggest drop: ${a.biggestDrop.drop}% of people who reach ${a.biggestDrop.name} don't reach the next step.` : "",
          platforms ? ` By platform: ${platforms}.` : "",
          a.shippedChanges.length ? ` Shipped changes: ${a.shippedChanges.map((c) => `${c.date} ${c.change}${c.step ? ` (${c.step})` : ""}`).join("; ")}.` : "",
        ].join(""),
        excerpt: `${a.funnel.conversionPct}% finish${a.changePts != null ? ` (${a.changePts > 0 ? "+" : ""}${a.changePts} pts)` : ""}${a.biggestDrop ? ` · biggest drop at ${a.biggestDrop.name}: ${a.biggestDrop.drop}% leave` : ""} · last 30 days`,
        href: `/flows/${f.id}`,
        flowId: f.id,
        flowName: f.name,
        stepName: null,
        date: a.period.to,
      });
    } catch {
      /* a flow whose numbers can't be read is skipped, not fatal */
    }
  }

  try {
    for (const t of await assistantListExperiments(ctx, {})) {
      const variants = t.variants
        .map((v) => `${v.name}: ${v.users ?? 0} people, ${v.toNextPct ?? "?"}% reach ${t.measuredTo ?? "the next step"}${v.liftPts != null ? ` (${v.liftPts > 0 ? "+" : ""}${v.liftPts} pts)` : ""}`)
        .join("; ");
      out.push({
        kind: "test",
        title: `A/B test · ${t.name}`,
        text: `A/B test "${t.name}" on ${t.flow} → ${t.step} (${t.status}, ${t.period.from} to ${t.period.to ?? "now"}).${t.hypothesis ? ` Hypothesis: ${t.hypothesis}` : ""}${variants ? ` ${variants}.` : ""}${t.leader ? ` Clear winner: ${t.leader}.` : t.hasNumbers ? " No clear winner yet." : " No numbers yet."}`,
        excerpt: `${t.hypothesis ?? t.name}${t.leader ? ` — winner: ${t.leader}` : t.hasNumbers ? " — no clear winner yet" : ""}`,
        href: t.url,
        flowId: null,
        flowName: t.flow,
        stepName: t.step,
        date: t.period.to ?? t.period.from,
      });
    }
  } catch {
    /* tests are optional context */
  }
  return out;
}

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;

/* ---------------- ranking ---------------- */

const STOP = new Set(
  "a an and are as at be by can do does did for from has have how i in is it its of on or our people that the their there they this to was we were what when where which who why will with you your about after before into more most than then them these those not no yes any all also just only some much many very user users".split(
    " ",
  ),
);

/** Lowercase words with a light stem, so "uploads", "uploading" and "uploaded" meet "upload". */
export function terms(text: string): string[] {
  return (text.toLowerCase().normalize("NFKD").match(/[a-z0-9]+/g) ?? [])
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, "") : w));
}

/**
 * BM25 over the snippets, plus a boost for snippets about a flow or step the question names,
 * and for findings and numbers (the things people usually ask about).
 */
export function rankSources(question: string, corpus: AskSource[], limit = 14): AskSource[] {
  const q = [...new Set(terms(question))];
  if (!q.length || !corpus.length) return [];
  const docs = corpus.map((s) => terms(`${s.title} ${s.text} ${s.flowName ?? ""} ${s.stepName ?? ""}`));
  const avg = docs.reduce((n, d) => n + d.length, 0) / docs.length;
  const df = new Map(q.map((t) => [t, docs.filter((d) => d.includes(t)).length]));
  const lower = question.toLowerCase();
  const named = (name: string | null) => !!name && name.length > 2 && lower.includes(name.toLowerCase());
  const kindBoost: Record<AskSourceKind, number> = { finding: 1.3, funnel: 1.2, test: 1.1, note: 1, suggestion: 0.9, study: 0.9, idea: 0.9 };

  const scored = corpus.map((s, i) => {
    const d = docs[i]!;
    let score = 0;
    for (const t of q) {
      const tf = d.filter((w) => w === t).length;
      if (!tf) continue;
      const idf = Math.log(1 + (corpus.length - df.get(t)! + 0.5) / (df.get(t)! + 0.5));
      score += (idf * tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (d.length / avg)));
    }
    if (named(s.stepName)) score += 3;
    if (named(s.flowName)) score += 1.5;
    return { s, score: score * kindBoost[s.kind] };
  });
  return scored
    .filter((x) => x.score > 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.s);
}

/* ---------------- answering ---------------- */

const SYSTEM = `You are Loupe, a product research assistant for product managers and designers. Answer the question using ONLY the numbered sources: research findings and quotes, study suggestions, research notes, design ideas, A/B tests and funnel numbers from this team's own app.

Rules:
- Every sentence with a fact, number or quote ends with its citation(s), like [2] or [1][4]. Only cite source numbers you were given.
- Never invent numbers, quotes, studies or causes. If the sources don't answer the question, say so plainly and say what research or data would answer it.
- Lead with the direct answer in one or two sentences, then the supporting points. Combine evidence: numbers show what happens, research shows why.
- Point out when sources disagree, when a study is still in progress, or when numbers are from a short period.
- Plain language, no jargon. At most about 180 words. Use "- " bullets for lists. Copy quotes word for word.
- Suggest up to 3 short follow-up questions the sources could help answer.

Reply with JSON only: {"answer": "...", "followUps": ["..."]}`;

const Reply = z.object({
  answer: z.string().min(1).max(4000),
  followUps: z.array(z.string().min(3).max(200)).max(5).default([]),
});

export const MAX_QUESTION = 500;

export async function askLoupe(
  db: Db,
  orgId: string,
  cfg: AiConfig,
  question: string,
  opts: { corpus?: AskSource[]; fetchImpl?: typeof fetch } = {},
): Promise<AskAnswer> {
  const q = question.trim().replace(/\s+/g, " ");
  if (q.length < 3) throw new UserFacingError("Ask a question, e.g. “Why do people leave at Upload PAN?”");
  if (q.length > MAX_QUESTION) throw new UserFacingError(`Keep the question under ${MAX_QUESTION} characters.`);
  const corpus = opts.corpus ?? (await askCorpus(db, orgId));
  const found = rankSources(q, corpus);
  const ai = aiEnabled(cfg);
  if (!found.length && isSmallTalk(q)) {
    return { question: q, answer: INTRO, sources: [], followUps: await askStarters(db, orgId), ai };
  }
  if (!ai || !found.length) return { question: q, answer: null, sources: found, followUps: [], ai };

  // Keep the prompt inside free-tier limits (~4k tokens of sources).
  const picked: AskSource[] = [];
  let size = 0;
  for (const s of found) {
    const text = s.text.length > 1200 ? `${s.text.slice(0, 1200)}…` : s.text;
    if (size + text.length > 14_000) break;
    picked.push({ ...s, text });
    size += text.length;
  }
  const user = `Sources:\n${picked.map((s, i) => `[${i + 1}] (${s.kind}${s.date ? `, ${s.date}` : ""}) ${s.text}`).join("\n\n")}\n\nQuestion: ${q}`;
  const parsed = Reply.safeParse(await chatJson(cfg, SYSTEM, user, opts.fetchImpl, { maxTokens: 1200 }));
  if (!parsed.success) throw new UserFacingError("The AI answered in an unexpected way. Try again.");

  // Renumber to the sources actually cited, in order of first citation; drop made-up numbers.
  const order: number[] = [];
  const answer = parsed.data.answer
    .replace(/\[(\d{1,2})\]/g, (m, n: string) => {
      const i = Number(n) - 1;
      if (!picked[i]) return "";
      if (!order.includes(i)) order.push(i);
      return `[${order.indexOf(i) + 1}]`;
    })
    .replace(/[ \t]+([.,;:])/g, "$1")
    .trim();
  return {
    question: q,
    answer,
    sources: order.length ? order.map((i) => picked[i]!) : picked,
    followUps: parsed.data.followUps.slice(0, 3),
    ai,
  };
}

const INTRO =
  "Hi! I answer questions about your product using your team's own research, quick notes, A/B tests and funnel numbers — and link every point to where it came from. Ask about a flow or a step, like why people leave somewhere or what we've learned about a kind of user. Some questions to start with:";

/** Greetings, thanks and "what can you do" — no point searching for those. */
export function isSmallTalk(q: string) {
  const t = q.toLowerCase().replace(/[^a-z' ]/g, " ").replace(/\s+/g, " ").trim();
  return (
    !terms(q).length ||
    /^(hi|hii+|hello|hey|yo|hola|namaste|good (morning|afternoon|evening)|thanks?( you)?|thank u|ok(ay)?|cool|nice|great|bye)\b/.test(t) ||
    /\b(how are you|who are you|what are you|what can you do|how do(es)? (this|it|you) work|help me|what do you do)\b/.test(t)
  );
}

/** Questions to start from, based on what this workspace actually has. */
export async function askStarters(db: Db, orgId: string): Promise<string[]> {
  const [flows, studies, steps] = await Promise.all([
    listFlows(db, orgId, 0),
    db.select({ title: schema.studies.title, findings: schema.studies.findings }).from(schema.studies).where(and(eq(schema.studies.orgId, orgId), eq(schema.studies.status, "published"))),
    stepChoices(db, orgId),
  ]);
  const out: string[] = [];
  const stepWithFindings = new Map<string, number>();
  for (const s of studies) for (const f of s.findings) if (f.nodeId) stepWithFindings.set(f.nodeId, (stepWithFindings.get(f.nodeId) ?? 0) + 1);
  const top = [...stepWithFindings.entries()].sort((a, b) => b[1] - a[1])[0];
  const topStep = top ? steps.find((s) => s.nodeId === top[0]) : undefined;
  if (topStep) out.push(`Why do people struggle at ${topStep.name}?`);
  const sums = await flowSummaries(db, orgId).catch(() => ({}) as Awaited<ReturnType<typeof flowSummaries>>);
  const flow = flows.find((f) => !f.archivedAt && sums[f.id]?.anchor) ?? flows.find((f) => !f.archivedAt);
  if (flow) out.push(`Where do people drop off in ${flow.name}, and why?`);
  if (studies.length) out.push("What have we learned about self-employed users?");
  out.push("Which suggestions from research have shipped, and what changed?");
  return out.slice(0, 4);
}
