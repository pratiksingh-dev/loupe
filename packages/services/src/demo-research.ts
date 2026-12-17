/**
 * Sample research for the sample lending app: eight studies of different kinds and a few
 * requests, so the Research section can be explored before real studies are added.
 */
import { and, eq } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { createDemoData, DEMO_FILE_KEY } from "./demo.js";
import { createStudy, type StudyInput } from "./studies.js";
import type { Workspace } from "./workspace.js";

type Ev = { s: number; label?: string; at?: string; quote?: string };
interface SampleFinding {
  statement: string;
  detail?: string;
  step?: string;
  ev: Ev[];
}
interface SampleStudy {
  title: string;
  type: StudyInput["type"];
  status: StudyInput["status"];
  flow?: string;
  steps?: string[];
  featureName?: string;
  start?: number;
  end?: number;
  objective: string;
  process: string;
  sources: { kind: NonNullable<StudyInput["sources"]>[number]["kind"]; title: string; note: string }[];
  findings: SampleFinding[];
  suggestions: { text: string; finding: number | null; status: "new" | "in_design" | "shipped" | "dropped" }[];
  metrics: { label: string; value: string; note: string }[];
}

const LOAN = "Loan application";
const EMI = "Repay EMI";

const STUDIES: SampleStudy[] = [
  {
    title: "KYC flow usability, round 2",
    type: "usability",
    status: "published",
    flow: LOAN,
    steps: ["Upload PAN", "Upload failed"],
    start: 44,
    end: 30,
    objective: "Understand why so many people leave at PAN upload, and what makes them retry or give up.",
    process:
      "Moderated usability test on the live Android and iOS apps. 8 participants (5 salaried, 3 self-employed; 6 Android, 2 iOS), think-aloud, one task: get from the loan offer through KYC. 45-minute remote sessions.",
    sources: [
      { kind: "video", title: "Session recordings P1–P8", note: "8 videos · 5h 40m" },
      { kind: "figjam", title: "KYC synthesis board", note: "142 stickies, 9 clusters" },
      { kind: "sheet", title: "Task success and time on task", note: "8 rows" },
    ],
    findings: [
      {
        statement: "“Upload failed” gives no reason, so 6 of 8 retried the same photo before giving up or asking for help",
        detail: "Nobody connected the error with glare or a cropped edge. Three assumed the app was broken.",
        step: "Upload failed",
        ev: [
          { s: 0, label: "P4", at: "14:32", quote: "It just said upload failed. I tried three times with the same photo. I thought the app was broken." },
          { s: 0, label: "P7", at: "08:15", quote: "What's wrong with it? It's my PAN card, it's right there." },
          { s: 1, label: "Cluster: Errors" },
        ],
      },
      {
        statement: "Self-employed participants didn't have their PAN photo ready and left the app to find it",
        step: "Upload PAN",
        ev: [
          { s: 0, label: "P2", at: "03:10", quote: "Hold on, the card is in the shop drawer — can I come back to this?" },
          { s: 0, label: "P6", at: "05:48" },
        ],
      },
      {
        statement: "The camera frame guide helped: everyone who used it uploaded on the first try",
        step: "Upload PAN",
        ev: [{ s: 2, label: "3 of 3 first-try successes" }],
      },
    ],
    suggestions: [
      { text: "Say exactly why the upload failed (blurry, cropped, glare) and show a good example photo", finding: 0, status: "in_design" },
      { text: "Tell people what documents they'll need before KYC starts, and let them save and come back", finding: 1, status: "new" },
      { text: "Open the camera with the frame guide by default instead of the gallery", finding: 2, status: "new" },
    ],
    metrics: [
      { label: "Drop-off at Upload PAN", value: "38%", note: "Funnel sheet, last month" },
      { label: "Rage clicks on upload", value: "4.1%", note: "Clarity, last 30 days" },
      { label: "Task success", value: "3 of 8", note: "This study" },
    ],
  },
  {
    title: "Why self-employed users stall at Employment",
    type: "interviews",
    status: "published",
    flow: LOAN,
    steps: ["Employment", "Help sheet"],
    start: 70,
    end: 58,
    objective: "Learn what self-employed applicants find hard about the employment and income questions, and what they expect to be asked.",
    process: "10 remote interviews with self-employed people who started an application in the last 30 days and didn't finish (shop owners, freelancers, drivers). 30 minutes each, semi-structured.",
    sources: [
      { kind: "audio", title: "Interview recordings", note: "10 calls · 4h 55m" },
      { kind: "doc", title: "Interview guide and notes", note: "Google Doc" },
      { kind: "figjam", title: "Affinity map — self-employed", note: "96 stickies" },
    ],
    findings: [
      {
        statement: "“Monthly income” makes no sense to people whose income changes every month; most guessed or left",
        step: "Employment",
        ev: [
          { s: 0, label: "P3", at: "11:04", quote: "Some months I make forty thousand, some months ten. Which one do I write?" },
          { s: 2, label: "Cluster: Irregular income" },
        ],
      },
      {
        statement: "The help sheet answers questions nobody asked; people wanted to know which documents prove income",
        step: "Help sheet",
        ev: [{ s: 0, label: "P8", at: "06:40", quote: "I don't have a salary slip. Will my bank statement work? It doesn't say." }],
      },
      {
        statement: "Being asked for a GST number felt like the app wasn't meant for small sellers",
        step: "Employment",
        ev: [{ s: 0, label: "P5", at: "09:12", quote: "I don't have GST. So I thought, this loan is not for people like me." }],
      },
    ],
    suggestions: [
      { text: "Ask for average income over the last 6 months, with a range picker", finding: 0, status: "in_design" },
      { text: "Rewrite the help sheet around 'what proves my income' with accepted documents", finding: 1, status: "new" },
      { text: "Make GST optional and say clearly that it isn't required", finding: 2, status: "shipped" },
    ],
    metrics: [
      { label: "Self-employed drop at Employment", value: "41%", note: "vs 19% for salaried, funnel sheet" },
      { label: "Help sheet opens", value: "23%", note: "of people at Employment" },
    ],
  },
  {
    title: "Loan offer screen — benchmark of 6 lending apps",
    type: "benchmarking",
    status: "published",
    flow: LOAN,
    steps: ["Loan offer"],
    start: 90,
    end: 82,
    objective: "See how leading lending apps present the loan offer (amount, EMI, fees, tenure) and what builds trust before people accept.",
    process: "Walked through the offer step of 6 apps on Android with a test profile; captured screens, noted how amount, EMI, total cost and fees are shown and what can be adjusted.",
    sources: [
      { kind: "figjam", title: "Competitor offer screens", note: "6 apps, 38 screenshots" },
      { kind: "sheet", title: "Feature comparison matrix", note: "14 criteria × 6 apps" },
      { kind: "slides", title: "Benchmark readout", note: "12 slides" },
    ],
    findings: [
      {
        statement: "5 of 6 apps show the total amount to repay next to the EMI; ours shows only the EMI",
        step: "Loan offer",
        ev: [{ s: 1, label: "Row: total cost shown" }, { s: 0, label: "Board: offer cards" }],
      },
      {
        statement: "The apps with a tenure slider let people see the EMI change instantly; ours needs a separate screen",
        step: "Loan offer",
        ev: [{ s: 0, label: "Board: tenure controls" }],
      },
      {
        statement: "Processing fees are shown upfront by 4 of 6; hiding them until the last step was called out in app reviews",
        ev: [{ s: 2, label: "Slide 7" }],
      },
    ],
    suggestions: [
      { text: "Show the total repayable and fees on the offer card", finding: 0, status: "shipped" },
      { text: "Add an inline tenure slider that updates the EMI", finding: 1, status: "in_design" },
    ],
    metrics: [{ label: "Offer accepted", value: "71%", note: "of people who see the offer, funnel sheet" }],
  },
  {
    title: "OTP drop-off on iOS — data deep-dive",
    type: "analytics",
    status: "published",
    flow: LOAN,
    steps: ["Verify OTP", "OTP error"],
    start: 40,
    end: 36,
    objective: "Find out why more iOS users than Android users leave at Verify OTP.",
    process: "Compared the funnel sheet by platform over 60 days, watched 40 Clarity recordings of iOS sessions at the OTP step, and checked SMS delivery logs with the platform team.",
    sources: [
      { kind: "sheet", title: "Funnel by platform, 60 days", note: "Weekly Tableau export" },
      { kind: "link", title: "Clarity recordings — OTP step, iOS", note: "40 sessions watched" },
      { kind: "doc", title: "SMS delivery log analysis", note: "Platform team" },
    ],
    findings: [
      {
        statement: "iOS doesn't autofill our OTP because the SMS format misses the one-time-code pattern, so people switch apps to copy it",
        step: "Verify OTP",
        ev: [{ s: 1, label: "27 of 40 recordings", at: "—" }, { s: 2, label: "SMS template check" }],
      },
      {
        statement: "Every switch to Messages risked the 30-second timeout, which sends people to the OTP error screen",
        step: "OTP error",
        ev: [{ s: 1, label: "Recording #14", at: "00:41" }],
      },
    ],
    suggestions: [
      { text: "Change the SMS template so iOS offers the code above the keyboard", finding: 0, status: "shipped" },
      { text: "Extend the OTP timeout to 60 seconds and keep the typed digits on resend", finding: 1, status: "new" },
    ],
    metrics: [
      { label: "Leave at Verify OTP — iOS", value: "22%", note: "Android: 9%" },
      { label: "Quick-backs on OTP", value: "18%", note: "Clarity, iOS" },
    ],
  },
  {
    title: "Post-disbursal NPS — last quarter",
    type: "survey",
    status: "published",
    flow: EMI,
    start: 25,
    end: 5,
    objective: "Understand how borrowers feel after getting their loan and while repaying, and what drives detractors.",
    process: "In-app NPS survey 7 days after disbursal and after the first EMI. 1,240 responses; open comments coded into themes.",
    sources: [
      { kind: "sheet", title: "NPS responses with comments", note: "1,240 rows" },
      { kind: "doc", title: "Theme coding and summary", note: "Google Doc" },
    ],
    findings: [
      {
        statement: "Fast disbursal is the top reason for promoters — “money in 10 minutes” comes up again and again",
        ev: [{ s: 0, label: "312 comments", quote: "Got the money in my account in 10 minutes, unbelievable." }],
      },
      {
        statement: "Detractors mostly complain about failed EMI payments being retried and charged twice",
        step: "Payment failed",
        ev: [{ s: 0, label: "186 comments", quote: "Payment failed but money was cut, then they charged again!" }],
      },
    ],
    suggestions: [
      { text: "When a payment fails, show whether money was debited and when it'll come back", finding: 1, status: "in_design" },
    ],
    metrics: [
      { label: "NPS", value: "+34", note: "1,240 responses" },
      { label: "Detractors mentioning payments", value: "46%", note: "Coded comments" },
    ],
  },
  {
    title: "EMI repayment — field visits in tier-2 cities",
    type: "field_visit",
    status: "published",
    flow: EMI,
    steps: ["Choose payment", "Payment failed"],
    start: 120,
    end: 112,
    objective: "See how borrowers in tier-2 cities pay their EMIs in real life and where it breaks.",
    process: "Visited 12 borrowers at home and at work in Indore and Nagpur; observed them paying an EMI on their own phone; short interviews after.",
    sources: [
      { kind: "video", title: "Field videos (consented)", note: "12 clips · 2h 10m" },
      { kind: "figjam", title: "Journey map — paying an EMI", note: "1 board" },
      { kind: "doc", title: "Field notes", note: "Day-wise" },
    ],
    findings: [
      {
        statement: "Most people pay through UPI apps they already trust, but our payment screen shows cards first",
        step: "Choose payment",
        ev: [{ s: 0, label: "B3", at: "02:20", quote: "I always pay with PhonePe. Where is it? I have to scroll." }],
      },
      {
        statement: "Weak network at work causes payment timeouts; people retry without knowing if the first payment went through",
        step: "Payment failed",
        ev: [{ s: 0, label: "B9", at: "05:05" }, { s: 2, label: "Day 2 notes" }],
      },
    ],
    suggestions: [
      { text: "Show UPI apps first, with the last-used one on top", finding: 0, status: "shipped" },
      { text: "On a timeout, check the payment status before letting people pay again", finding: 1, status: "in_design" },
    ],
    metrics: [{ label: "Pay with UPI", value: "78%", note: "of EMI payments" }],
  },
  {
    title: "Co-applicant loans — concept interviews",
    type: "interviews",
    status: "in_progress",
    featureName: "Co-applicant loans",
    start: 6,
    objective: "Find out whether borrowers would add a family member as co-applicant to get a bigger loan, and what worries them about it.",
    process: "8 interviews planned with salaried borrowers who were offered less than they asked for. Concept shown as a clickable prototype. 4 done so far.",
    sources: [
      { kind: "link", title: "Concept prototype", note: "Figma prototype" },
      { kind: "audio", title: "Interview recordings so far", note: "4 calls" },
    ],
    findings: [],
    suggestions: [],
    metrics: [{ label: "Offered less than asked", value: "34%", note: "of applicants, last quarter" }],
  },
  {
    title: "Welcome screen first-impression test",
    type: "usability",
    status: "planned",
    flow: LOAN,
    steps: ["Welcome"],
    start: -7,
    objective: "Check whether new visitors understand what the app offers and trust it within 5 seconds.",
    process: "Planned: unmoderated 5-second test with 30 people, then two follow-up questions.",
    sources: [],
    findings: [],
    suggestions: [],
    metrics: [],
  },
];

const day = (today: string, daysAgo: number) => new Date(Date.parse(`${today}T00:00:00Z`) - daysAgo * 864e5).toISOString().slice(0, 10);

/** Add the sample lending app (if missing) and its sample studies and requests. Safe to call twice. */
export async function createSampleResearch(db: Db, ws: Workspace, user: { id: string; name: string }, today = new Date().toISOString().slice(0, 10)) {
  const [already] = await db
    .select({ id: schema.studies.id })
    .from(schema.studies)
    .where(and(eq(schema.studies.orgId, ws.orgId), eq(schema.studies.isSample, true)))
    .limit(1);
  if (already) return { created: 0 };

  await createDemoData(db, ws, user, today);
  const [source] = await db
    .select({ id: schema.designSources.id })
    .from(schema.designSources)
    .where(and(eq(schema.designSources.projectId, ws.projectId), eq(schema.designSources.externalKey, DEMO_FILE_KEY)));
  const flows = source
    ? await db.select({ id: schema.flows.id, name: schema.flows.name }).from(schema.flows).where(eq(schema.flows.sourceId, source.id))
    : [];
  const nodes = source
    ? await db.select({ id: schema.designNodes.id, name: schema.designNodes.name }).from(schema.designNodes).where(eq(schema.designNodes.sourceId, source.id))
    : [];
  const flowId = (name?: string) => (name ? flows.find((f) => f.name === name)?.id ?? null : null);
  const nodeId = (name?: string) => (name ? nodes.find((n) => n.name === name)?.id ?? null : null);

  let created = 0;
  const ids: Record<string, string> = {};
  for (const s of [...STUDIES].reverse()) {
    const fId = flowId(s.flow);
    const sourceIds = s.sources.map(() => crypto.randomUUID());
    const findingIds = s.findings.map(() => crypto.randomUUID());
    const input: StudyInput = {
      title: s.title,
      type: s.type,
      status: s.status,
      objective: s.objective,
      process: s.process,
      researcherId: user.id,
      startDate: s.start != null ? day(today, s.start) : null,
      endDate: s.end != null ? day(today, s.end) : null,
      featureName: s.featureName ?? null,
      links: fId ? (s.steps?.length ? s.steps.map((n) => ({ flowId: fId, nodeId: nodeId(n) })) : [{ flowId: fId, nodeId: null }]) : [],
      sources: s.sources.map((src, i) => ({ id: sourceIds[i], kind: src.kind, title: src.title, url: null, note: `${src.note} · sample` })),
      findings: s.findings.map((f, i) => {
        const n = nodeId(f.step);
        return {
          id: findingIds[i],
          statement: f.statement,
          detail: f.detail ?? null,
          flowId: n ? flowId(EMI_STEPS.has(f.step!) ? EMI : LOAN) : null,
          nodeId: n,
          evidence: f.ev.map((e) => ({ sourceId: sourceIds[e.s] ?? null, label: e.label ?? null, at: e.at ?? null, quote: e.quote ?? null })),
        };
      }),
      suggestions: s.suggestions.map((g) => ({ text: g.text, findingId: g.finding != null ? findingIds[g.finding]! : null, status: g.status })),
      metrics: s.metrics.map((m) => ({ label: m.label, value: m.value, note: m.note })),
    };
    const row = await createStudy(db, ws, user.id, input, { isSample: true });
    ids[s.title] = row.id;
    created++;
  }

  const loan = flowId(LOAN);
  await db.insert(schema.researchRequests).values([
    {
      orgId: ws.orgId,
      type: "usability",
      question: "Will people understand the new income-range question at Employment?",
      decision: "Whether to ship the range picker to everyone or only to self-employed users",
      flowId: loan,
      nodeIds: [nodeId("Employment")].filter((x): x is string => !!x),
      neededBy: day(today, -14),
      priority: "high",
      status: "planned",
      requestedBy: user.id,
    },
    {
      orgId: ws.orgId,
      type: "benchmarking",
      question: "How do other apps handle co-applicants and joint loans?",
      decision: "Scope of the co-applicant MVP",
      featureName: "Co-applicant loans",
      neededBy: day(today, -21),
      status: "new",
      requestedBy: user.id,
    },
    {
      orgId: ws.orgId,
      type: "not_sure",
      question: "Why do people who reach the loan offer not accept it?",
      decision: "What to change on the offer screen next quarter",
      flowId: loan,
      nodeIds: [nodeId("Loan offer")].filter((x): x is string => !!x),
      status: "done",
      requestedBy: user.id,
      studyId: ids["Loan offer screen — benchmark of 6 lending apps"] ?? null,
    },
  ]);
  return { created };
}

const EMI_STEPS = new Set(["My loans", "EMI details", "Choose payment", "EMI paid", "Payment failed"]);
