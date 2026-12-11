import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { UserFacingError } from "./errors.js";
import { computeMainPath } from "./flows.js";
import { ensureSurface } from "./analytics.js";
import { parseCsv, suggestStep } from "./funnel-data.js";
import type { Workspace } from "./workspace.js";

interface Graph {
  nodeIds: string[];
  edges: { from: string; to: string }[];
}

export interface StepChoice {
  nodeId: string;
  name: string;
  flowId: string;
  flowName: string;
  surfaceId: string | null;
}

/** Every screen of every flow, for "which step is this about?" pickers and suggestions. */
export async function stepChoices(db: Db, orgId: string): Promise<StepChoice[]> {
  const flows = await db
    .select({ id: schema.flows.id, name: schema.flows.name, startNodeId: schema.flows.startNodeId, graph: schema.flows.graph })
    .from(schema.flows)
    .where(eq(schema.flows.orgId, orgId))
    .orderBy(asc(schema.flows.name));
  const nodes = await db
    .select({ id: schema.designNodes.id, name: schema.designNodes.name })
    .from(schema.designNodes)
    .where(eq(schema.designNodes.orgId, orgId));
  const nameOf = new Map(nodes.map((n) => [n.id, n.name]));
  const maps = await db
    .select({ nodeId: schema.mappings.designNodeId, surfaceId: schema.mappings.surfaceId })
    .from(schema.mappings)
    .where(and(eq(schema.mappings.orgId, orgId), isNull(schema.mappings.label)));
  const surfaceOf = new Map(maps.map((m) => [m.nodeId, m.surfaceId]));
  const out: StepChoice[] = [];
  for (const f of flows) {
    const g = f.graph as Graph;
    const main = computeMainPath(f.startNodeId, g.edges);
    const order = [...main, ...g.nodeIds.filter((id) => !main.includes(id))];
    for (const id of order) {
      const name = nameOf.get(id);
      if (name) out.push({ nodeId: id, name, flowId: f.id, flowName: f.name, surfaceId: surfaceOf.get(id) ?? null });
    }
  }
  return out;
}

/** surfaceId → where to open it (the first flow step that shows it). */
export function stepLinks(choices: StepChoice[]) {
  const out = new Map<string, StepChoice>();
  for (const c of choices) if (c.surfaceId && !out.has(c.surfaceId)) out.set(c.surfaceId, c);
  return out;
}

async function suggestFor(db: Db, ws: Workspace, text: string, choices: StepChoice[]) {
  const byNode = new Map<string, StepChoice>();
  for (const c of choices) if (!byNode.has(c.nodeId)) byNode.set(c.nodeId, c);
  const hit = suggestStep(text, [...byNode.values()].map((c) => ({ id: c.nodeId, names: [c.name] })));
  if (!hit) return { surfaceId: null, status: "unlinked" as const, matched: null };
  return { surfaceId: await ensureSurface(db, ws, hit.id), status: "suggested" as const, matched: hit.matched };
}

export async function addNote(db: Db, ws: Workspace, userId: string, input: { text: string; sourceLabel?: string | null; nodeId?: string | null }) {
  const text = input.text.trim();
  if (!text) throw new UserFacingError("Write the note first.");
  const link = input.nodeId
    ? { surfaceId: await ensureSurface(db, ws, input.nodeId, userId), status: "confirmed" as const, matched: null }
    : await suggestFor(db, ws, text, await stepChoices(db, ws.orgId));
  const [row] = await db
    .insert(schema.researchNotes)
    .values({ orgId: ws.orgId, text: text.slice(0, 5000), sourceLabel: input.sourceLabel?.trim() || null, createdBy: userId, ...link })
    .returning();
  return row!;
}

/** Notes from a CSV with a `text` (or note / quote / feedback) column and an optional `source` column. */
export async function importNotes(db: Db, ws: Workspace, userId: string, csv: string, defaultSource?: string | null) {
  const rows = parseCsv(csv);
  if (!rows.length) throw new UserFacingError("The file has no rows under its header line.");
  const headers = Object.keys(rows[0]!);
  const col = (re: RegExp) => headers.find((h) => re.test(h.toLowerCase()));
  const textCol = col(/^(text|note|notes|quote|feedback|comment|insight)s?$/) ?? col(/text|note|quote|feedback|comment/);
  if (!textCol) throw new UserFacingError("Add a column named “text” with one note per row.");
  const sourceCol = col(/^(source|from|channel|study)$/);
  if (rows.length > 2000) throw new UserFacingError("That's over 2,000 notes. Split the file.");
  const choices = await stepChoices(db, ws.orgId);
  let added = 0;
  let suggested = 0;
  for (const r of rows) {
    const text = (r[textCol] ?? "").trim();
    if (!text) continue;
    const link = await suggestFor(db, ws, text, choices);
    await db.insert(schema.researchNotes).values({
      orgId: ws.orgId,
      text: text.slice(0, 5000),
      sourceLabel: (sourceCol ? r[sourceCol] : null)?.trim() || defaultSource?.trim() || null,
      createdBy: userId,
      ...link,
    });
    added++;
    if (link.status === "suggested") suggested++;
  }
  return { added, suggested };
}

/** Confirm the suggested step, or link the note to another step (nodeId) or to none (null). */
export async function linkNote(db: Db, ws: Workspace, userId: string, noteId: string, nodeId: string | null | "keep") {
  const [note] = await db
    .select()
    .from(schema.researchNotes)
    .where(and(eq(schema.researchNotes.id, noteId), eq(schema.researchNotes.orgId, ws.orgId)));
  if (!note) throw new UserFacingError("Note not found");
  const set =
    nodeId === "keep"
      ? note.surfaceId
        ? { status: "confirmed" as const }
        : null
      : nodeId
        ? { surfaceId: await ensureSurface(db, ws, nodeId, userId), status: "confirmed" as const, matched: null }
        : { surfaceId: null, status: "unlinked" as const, matched: null };
  if (!set) throw new UserFacingError("Pick the step this note is about.");
  await db.update(schema.researchNotes).set(set).where(eq(schema.researchNotes.id, noteId));
}

export async function deleteNote(db: Db, orgId: string, noteId: string) {
  const res = await db
    .delete(schema.researchNotes)
    .where(and(eq(schema.researchNotes.id, noteId), eq(schema.researchNotes.orgId, orgId)))
    .returning({ id: schema.researchNotes.id });
  return res.length > 0;
}

export interface NoteView {
  id: string;
  text: string;
  sourceLabel: string | null;
  status: "unlinked" | "suggested" | "confirmed";
  matched: string[] | null;
  surfaceId: string | null;
  step: { nodeId: string; name: string; flowId: string; flowName: string } | null;
  by: string | null;
  createdAt: Date;
}

export async function listNotes(
  db: Db,
  orgId: string,
  filter: { status?: "unlinked" | "suggested" | "confirmed"; surfaceIds?: string[] } = {},
): Promise<NoteView[]> {
  if (filter.surfaceIds && !filter.surfaceIds.length) return [];
  const rows = await db
    .select({ note: schema.researchNotes, by: schema.users.name })
    .from(schema.researchNotes)
    .leftJoin(schema.users, eq(schema.users.id, schema.researchNotes.createdBy))
    .where(
      and(
        eq(schema.researchNotes.orgId, orgId),
        filter.status ? eq(schema.researchNotes.status, filter.status) : undefined,
        filter.surfaceIds ? inArray(schema.researchNotes.surfaceId, filter.surfaceIds) : undefined,
      ),
    )
    .orderBy(desc(schema.researchNotes.createdAt))
    .limit(500);
  const links = stepLinks(await stepChoices(db, orgId));
  return rows.map(({ note, by }) => {
    const s = note.surfaceId ? links.get(note.surfaceId) : undefined;
    return {
      id: note.id,
      text: note.text,
      sourceLabel: note.sourceLabel,
      status: note.status,
      matched: note.matched ?? null,
      surfaceId: note.surfaceId,
      step: s ? { nodeId: s.nodeId, name: s.name, flowId: s.flowId, flowName: s.flowName } : null,
      by,
      createdAt: note.createdAt,
    };
  });
}
