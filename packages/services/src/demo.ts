import { and, eq } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { DEMO_FILE_PREFIX } from "./design-sources.js";
import { ensureSurface } from "./analytics.js";
import { addNote } from "./research.js";
import { logActivity } from "./collab.js";
import { addDays } from "./funnel-data.js";
import type { Workspace } from "./workspace.js";

export const DEMO_FILE_KEY = `${DEMO_FILE_PREFIX}-lending`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A simple phone-screen placeholder, so sample flows have something to look at. */
export function placeholderScreen(title: string, hue: number, kind: "form" | "list" | "done" | "error" = "form") {
  const body =
    kind === "done"
      ? `<circle cx="120" cy="200" r="44" fill="hsl(${hue} 70% 92%)"/><path d="M100 200l14 14 28-30" stroke="hsl(${hue} 60% 45%)" stroke-width="8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
      : kind === "error"
        ? `<rect x="24" y="110" width="192" height="64" rx="12" fill="#fde8e8"/><rect x="40" y="128" width="120" height="10" rx="5" fill="#e05252"/><rect x="40" y="148" width="90" height="8" rx="4" fill="#f0a0a0"/>`
        : kind === "list"
          ? [0, 1, 2, 3].map((i) => `<rect x="24" y="${100 + i * 62}" width="192" height="50" rx="10" fill="#f1f2f6"/><rect x="38" y="${116 + i * 62}" width="${90 + (i % 2) * 40}" height="9" rx="4" fill="#c9ccd8"/>`).join("")
          : [0, 1, 2].map((i) => `<rect x="24" y="${104 + i * 70}" width="80" height="8" rx="4" fill="#c9ccd8"/><rect x="24" y="${120 + i * 70}" width="192" height="36" rx="9" fill="#fff" stroke="#d9dbe4"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="480" viewBox="0 0 240 480"><rect width="240" height="480" rx="26" fill="#fafafc"/><rect width="240" height="72" rx="26" fill="hsl(${hue} 65% 55%)"/><rect y="40" width="240" height="32" fill="hsl(${hue} 65% 55%)"/><text x="24" y="54" font-family="system-ui,sans-serif" font-size="17" font-weight="600" fill="#fff">${esc(title)}</text>${body}<rect x="24" y="404" width="192" height="44" rx="12" fill="hsl(${hue} 65% 55%)"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/** Deterministic noise so the sample looks the same every time. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

interface DemoFlow {
  name: string;
  main: { name: string; kind?: "form" | "list" | "done" }[];
  side: { name: string; from: string; kind?: "error" | "list" | "form" }[];
  /** Users per day reaching the first step, per platform. */
  volume: Record<string, number>;
  /** Share continuing from the previous step (index 0 unused), per segment. */
  rates: Record<string, number[]>;
}

const SEGMENTS = { Salaried: 0.58, "Self-employed": 0.3, Student: 0.12 } as const;

const FLOWS: DemoFlow[] = [
  {
    name: "Loan application",
    main: [
      { name: "Welcome", kind: "list" },
      { name: "Phone number" },
      { name: "Verify OTP" },
      { name: "Personal details" },
      { name: "Employment" },
      { name: "Upload PAN" },
      { name: "Loan offer", kind: "list" },
      { name: "Loan approved", kind: "done" },
    ],
    side: [
      { name: "OTP error", from: "Verify OTP", kind: "error" },
      { name: "Upload failed", from: "Upload PAN", kind: "error" },
      { name: "Help sheet", from: "Employment", kind: "list" },
    ],
    volume: { android: 1400, ios: 620, web: 380 },
    // Index i = share of people on step i-1 who reach step i.
    rates: {
      Salaried: [1, 0.86, 0.9, 0.86, 0.92, 0.86, 0.66, 0.84],
      "Self-employed": [1, 0.84, 0.88, 0.84, 0.88, 0.74, 0.6, 0.78],
      Student: [1, 0.8, 0.86, 0.8, 0.84, 0.5, 0.58, 0.64],
    },
  },
  {
    name: "Repay EMI",
    main: [{ name: "My loans", kind: "list" }, { name: "EMI details" }, { name: "Choose payment" }, { name: "EMI paid", kind: "done" }],
    side: [{ name: "Payment failed", from: "Choose payment", kind: "error" }],
    volume: { android: 520, ios: 260, web: 90 },
    rates: { Salaried: [1, 0.82, 0.76, 0.9], "Self-employed": [1, 0.8, 0.72, 0.86], Student: [1, 0.74, 0.7, 0.84] },
  },
];

/** Days the PAN upload fix has been live, and how much it helped. */
const SHIPPED_DAYS_AGO = 18;
const IOS_OTP_PENALTY = 0.14;

/**
 * A sample "lending app" with two flows, 60 days of numbers by platform and employment type,
 * a persona path, research notes, a shipped idea and a comment. Idempotent per workspace.
 */
export async function createDemoData(db: Db, ws: Workspace, user: { id: string; name: string }, today = new Date().toISOString().slice(0, 10)) {
  const [existing] = await db
    .select({ id: schema.designSources.id })
    .from(schema.designSources)
    .where(and(eq(schema.designSources.projectId, ws.projectId), eq(schema.designSources.externalKey, DEMO_FILE_KEY)));
  if (existing) return { sourceId: existing.id, created: false };

  const [integration] = await db
    .insert(schema.integrations)
    .values({ orgId: ws.orgId, adapterId: "figma", externalAccountId: "loupe-demo", displayName: "Sample data", credentialsEnc: "", active: false })
    .onConflictDoUpdate({
      target: [schema.integrations.orgId, schema.integrations.adapterId, schema.integrations.externalAccountId],
      set: { displayName: "Sample data" },
    })
    .returning();
  const [source] = await db
    .insert(schema.designSources)
    .values({
      orgId: ws.orgId,
      projectId: ws.projectId,
      integrationId: integration!.id,
      externalKey: DEMO_FILE_KEY,
      name: "Lending app (sample)",
      version: "1",
      syncStatus: "ok",
      lastSyncedAt: new Date(),
    })
    .returning();

  const anchor = addDays(today, -1);
  const shippedAt = addDays(anchor, -SHIPPED_DAYS_AGO);
  const rand = rng(42);
  const metricValues: (typeof schema.surfaceMetrics.$inferInsert)[] = [];
  const nodeIdByName = new Map<string, string>();
  const flowIds: string[] = [];

  for (const [fi, f] of FLOWS.entries()) {
    const hue = fi === 0 ? 248 : 168;
    const frames = [...f.main.map((s) => ({ name: s.name, kind: s.kind ?? "form" })), ...f.side.map((s) => ({ name: s.name, kind: s.kind ?? "error" }))];
    const nodes = await db
      .insert(schema.designNodes)
      .values(
        frames.map((s, i) => ({
          orgId: ws.orgId,
          sourceId: source!.id,
          externalId: `${fi + 1}:${i + 1}`,
          name: s.name,
          pageName: "Flows",
          version: "1",
          position: fi * 100 + i,
          thumbnailUrl: placeholderScreen(s.name, s.kind === "error" ? 0 : hue, s.kind as "form"),
        })),
      )
      .returning();
    const id = (name: string) => nodes.find((n) => n.name === name)!.id;
    for (const n of nodes) nodeIdByName.set(n.name, n.id);
    const edges = [
      ...f.main.slice(1).map((s, i) => ({ from: id(f.main[i]!.name), to: id(s.name), trigger: "ON_CLICK" })),
      ...f.side.flatMap((s) => [
        { from: id(s.from), to: id(s.name), trigger: "ON_CLICK" },
        { from: id(s.name), to: id(s.from), trigger: "ON_CLICK" },
      ]),
    ];
    const [flow] = await db
      .insert(schema.flows)
      .values({ orgId: ws.orgId, sourceId: source!.id, name: f.name, startNodeId: id(f.main[0]!.name), graph: { nodeIds: nodes.map((n) => n.id), edges } })
      .returning();
    flowIds.push(flow!.id);

    const surfaces: string[] = [];
    for (const s of f.main) surfaces.push(await ensureSurface(db, ws, id(s.name)));
    for (let d = 59; d >= 0; d--) {
      const day = addDays(anchor, -d);
      const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
      const weekly = weekday === 0 || weekday === 6 ? 0.8 : 1;
      for (const [platform, base] of Object.entries(f.volume)) {
        for (const [segment, share] of Object.entries(SEGMENTS)) {
          let users = Math.round(base * share * weekly * (0.9 + rand() * 0.2));
          f.main.forEach((step, i) => {
            if (i > 0) {
              let rate = f.rates[segment]![i]! * (0.97 + rand() * 0.06);
              if (step.name === "Personal details" && platform === "ios") rate -= IOS_OTP_PENALTY; // stuck at OTP
              if (step.name === "Loan offer" && day >= shippedAt) rate = Math.min(0.95, rate + 0.1); // PAN upload fix
              users = Math.round(users * rate);
            }
            metricValues.push({ orgId: ws.orgId, surfaceId: surfaces[i]!, platform, segment, day, users });
          });
        }
      }
    }
  }
  for (let i = 0; i < metricValues.length; i += 1000) {
    await db.insert(schema.surfaceMetrics).values(metricValues.slice(i, i + 1000)).onConflictDoNothing();
  }

  const loanFlow = flowIds[0]!;
  const n = (name: string) => nodeIdByName.get(name)!;
  await db.insert(schema.metricImports).values({
    orgId: ws.orgId,
    flowId: loanFlow,
    source: "csv",
    sourceName: "Sample numbers",
    status: "done",
    summary: { rows: metricValues.length, saved: metricValues.length, days: 60, from: addDays(anchor, -59), to: anchor, platforms: ["android", "ios", "web"], segments: Object.keys(SEGMENTS), unmatched: [], skippedDates: 0 },
    createdBy: user.id,
    appliedAt: new Date(),
  });
  await db.insert(schema.flowPaths).values([
    {
      orgId: ws.orgId,
      flowId: loanFlow,
      name: "Students",
      description: "Students skip salary slips but get a smaller offer.",
      segment: "Student",
      nodeIds: ["Welcome", "Phone number", "Verify OTP", "Personal details", "Employment", "Upload PAN", "Loan offer", "Loan approved"].map(n),
      position: 0,
    },
    {
      orgId: ws.orgId,
      flowId: loanFlow,
      name: "Self-employed",
      segment: "Self-employed",
      nodeIds: ["Welcome", "Phone number", "Verify OTP", "Personal details", "Employment", "Upload PAN", "Loan offer", "Loan approved"].map(n),
      position: 1,
    },
  ]);

  const uploadPan = await ensureSurface(db, ws, n("Upload PAN"));
  await db.insert(schema.mappings).values([
    { orgId: ws.orgId, designNodeId: n("Upload failed"), surfaceId: uploadPan, confidence: 1, source: "human", platform: "all", label: "Upload failed" },
    { orgId: ws.orgId, designNodeId: n("OTP error"), surfaceId: await ensureSurface(db, ws, n("Verify OTP")), confidence: 1, source: "human", platform: "all", label: "Wrong code" },
  ]);
  await db.insert(schema.ideas).values([
    {
      orgId: ws.orgId,
      surfaceId: uploadPan,
      flowId: loanFlow,
      statement: "Let people type their PAN instead of uploading a photo, and check it instantly.",
      expected: "+8 points from Upload PAN to Loan offer",
      status: "shipped",
      shippedAt,
      createdBy: user.id,
    },
    {
      orgId: ws.orgId,
      surfaceId: await ensureSurface(db, ws, n("Verify OTP")),
      flowId: loanFlow,
      statement: "Read the OTP automatically on iOS (one-time-code autofill).",
      expected: "iOS drop at OTP closer to Android",
      status: "designing",
      createdBy: user.id,
    },
    {
      orgId: ws.orgId,
      surfaceId: await ensureSurface(db, ws, n("Employment")),
      flowId: loanFlow,
      statement: "Add “Student” as an employment option with its own short form.",
      status: "idea",
      createdBy: user.id,
    },
  ]);
  for (const note of [
    { text: "Three of five students stopped at the employment question: none of the options fit them.", sourceLabel: "Usability test, Nov" },
    { text: "“The OTP never fills in on my iPhone, I have to switch apps to copy it.”", sourceLabel: "App Store review" },
    { text: "Photo of the PAN card gets rejected when there is glare; people retry 3-4 times.", sourceLabel: "Support tickets" },
    { text: "People want to see the interest rate before giving their phone number.", sourceLabel: "Survey" },
  ]) {
    await addNote(db, ws, user.id, note);
  }
  await db.insert(schema.comments).values({
    orgId: ws.orgId,
    targetType: "flow",
    targetId: loanFlow,
    body: "iOS loses far more people at OTP than Android. Is autofill broken there?",
    authorId: user.id,
  });
  await logActivity(db, ws.orgId, user.id, "added the sample lending app", `/flows/${loanFlow}`);
  return { sourceId: source!.id, created: true, flowId: loanFlow };
}
