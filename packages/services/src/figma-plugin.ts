/**
 * The Loupe plugin for Figma: designers send a section's screens to Loupe from inside Figma,
 * without Loupe reading the file through Figma's REST API (which is rate-limited per account).
 *
 * Connecting works like a TV sign-in: the plugin asks for a pairing, opens Loupe in the browser
 * where the person approves it for a workspace, and then collects its tokens by polling.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull, lt } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { UserFacingError } from "./errors.js";
import { ensureClient, issueTokens } from "./mcp-auth.js";
import { createFlow } from "./builder.js";
import { BOARD_KEY, getFlow } from "./flows.js";
import { matchLabels } from "./funnel-data.js";
import type { Workspace } from "./workspace.js";

export const PLUGIN_CLIENT_ID = "loupe-figma-plugin";
const PLUGIN_ADAPTER = "figma-plugin";
const PAIRING_TTL_MS = 10 * 60_000;
const MAX_IMAGE_CHARS = 400_000; // base64 of a ~300 KB picture

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
// No 0/O or 1/I/L: people may read the code aloud.
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const userCode = () => Array.from(randomBytes(8), (b) => CODE_CHARS[b % CODE_CHARS.length]).join("");

/** Step 1 (plugin): a secret to poll with, and the code for the approval link. */
export async function startPairing(db: Db) {
  await db.delete(schema.pluginPairings).where(lt(schema.pluginPairings.expiresAt, new Date()));
  const device = `lpd_${randomBytes(32).toString("base64url")}`;
  const code = userCode();
  await db.insert(schema.pluginPairings).values({ deviceHash: sha256(device), userCode: code, expiresAt: new Date(Date.now() + PAIRING_TTL_MS) });
  return { device, code, expiresIn: PAIRING_TTL_MS / 1000 };
}

async function openPairing(db: Db, code: string) {
  const [row] = await db
    .select()
    .from(schema.pluginPairings)
    .where(eq(schema.pluginPairings.userCode, code.trim().toUpperCase()));
  if (!row || row.expiresAt < new Date()) throw new UserFacingError("This link has expired. In Figma, click Connect to Loupe again.");
  return row;
}

/** Step 2 (browser, signed in): is the code still waiting? */
export async function describePairing(db: Db, code: string) {
  const row = await openPairing(db, code);
  return { approved: !!row.approvedAt };
}

/** Step 2 (browser, signed in): connect the plugin to this person and workspace. */
export async function approvePairing(db: Db, code: string, userId: string, orgId: string) {
  const row = await openPairing(db, code);
  if (row.approvedAt) throw new UserFacingError("This plugin is already connected. Go back to Figma.");
  const [member] = await db
    .select({ role: schema.memberships.role })
    .from(schema.memberships)
    .where(and(eq(schema.memberships.userId, userId), eq(schema.memberships.orgId, orgId)));
  if (!member) throw new UserFacingError("You're not a member of that workspace.");
  await db
    .update(schema.pluginPairings)
    .set({ userId, orgId, approvedAt: new Date() })
    .where(and(eq(schema.pluginPairings.deviceHash, row.deviceHash), isNull(schema.pluginPairings.approvedAt)));
}

/** Step 3 (plugin): tokens once approved (one time), else still waiting. */
export async function pollPairing(db: Db, device: string) {
  const [row] = await db.select().from(schema.pluginPairings).where(eq(schema.pluginPairings.deviceHash, sha256(device)));
  if (!row || row.expiresAt < new Date()) return { status: "expired" as const };
  if (!row.approvedAt || !row.userId || !row.orgId) return { status: "waiting" as const };
  const taken = await db.delete(schema.pluginPairings).where(eq(schema.pluginPairings.deviceHash, row.deviceHash)).returning();
  if (!taken.length) return { status: "expired" as const };
  await ensureClient(db, PLUGIN_CLIENT_ID, "Loupe plugin for Figma");
  return { status: "approved" as const, ...(await issueTokens(db, { clientId: PLUGIN_CLIENT_ID, userId: row.userId, orgId: row.orgId })) };
}

/* ---------------- Sending screens ---------------- */

export interface PluginScreen {
  /** Figma node id ("12:345"): the same id Figma's API uses, so a later API sync merges. */
  id: string;
  name: string;
  /** Small JPEG or PNG, base64. */
  image?: string | null;
  imageType?: "jpeg" | "png";
}

export interface PluginImport {
  /** Figma's file key when the plugin can read it; otherwise the file is keyed by its name. */
  fileKey?: string | null;
  fileName: string;
  pageName: string;
  sectionName?: string | null;
  /** In reading order. */
  screens: PluginScreen[];
  target: { kind: "new"; name: string; area?: string | null } | { kind: "existing"; flowId: string };
}

/** The design source for a file sent from the plugin (shared with an API-synced import of it). */
async function pluginSource(db: Db, ws: Workspace, input: PluginImport) {
  const externalKey = input.fileKey?.trim() || `plugin:${sha256(input.fileName).slice(0, 24)}`;
  if (externalKey === BOARD_KEY) throw new UserFacingError("Invalid file.");
  const [existing] = await db
    .select({ id: schema.designSources.id })
    .from(schema.designSources)
    .where(and(eq(schema.designSources.projectId, ws.projectId), eq(schema.designSources.externalKey, externalKey)));
  if (existing) {
    await db.update(schema.designSources).set({ name: input.fileName }).where(eq(schema.designSources.id, existing.id));
    return existing.id;
  }
  const [integration] = await db
    .insert(schema.integrations)
    .values({ orgId: ws.orgId, adapterId: PLUGIN_ADAPTER, externalAccountId: PLUGIN_ADAPTER, displayName: "Loupe plugin for Figma", credentialsEnc: "", active: false })
    .onConflictDoUpdate({
      target: [schema.integrations.orgId, schema.integrations.adapterId, schema.integrations.externalAccountId],
      set: { displayName: "Loupe plugin for Figma" },
    })
    .returning({ id: schema.integrations.id });
  const [source] = await db
    .insert(schema.designSources)
    .values({
      orgId: ws.orgId,
      projectId: ws.projectId,
      integrationId: integration!.id,
      externalKey,
      name: input.fileName,
      version: "plugin",
      syncStatus: "ok",
      lastSyncedAt: new Date(),
    })
    .returning({ id: schema.designSources.id });
  return source!.id;
}

/** Plugin-sent files can't be re-read by Loupe; the error says how to update them. */
export const isPluginAdapter = (adapterId: string) => adapterId === PLUGIN_ADAPTER;

export async function importFromPlugin(db: Db, ws: Workspace, userId: string, input: PluginImport) {
  const screens = input.screens.filter((s) => s.id && s.name).slice(0, 80);
  if (!screens.length) throw new UserFacingError("Select a section or some frames in Figma first.");
  const sourceId = await pluginSource(db, ws, input);
  const pageName = [input.pageName, input.sectionName].filter(Boolean).join(" / ") || null;

  const nodeIdByExt = new Map<string, string>();
  for (const [i, s] of screens.entries()) {
    const image = s.image && s.image.length <= MAX_IMAGE_CHARS && /^[A-Za-z0-9+/=]+$/.test(s.image) ? `data:image/${s.imageType ?? "jpeg"};base64,${s.image}` : null;
    const [row] = await db
      .insert(schema.designNodes)
      .values({ orgId: ws.orgId, sourceId, externalId: s.id.slice(0, 100), name: s.name.slice(0, 200), pageName, version: "plugin", position: i, thumbnailUrl: image })
      .onConflictDoUpdate({
        target: [schema.designNodes.sourceId, schema.designNodes.externalId],
        set: { name: s.name.slice(0, 200), pageName, position: i, ...(image ? { thumbnailUrl: image } : {}) },
      })
      .returning({ id: schema.designNodes.id });
    nodeIdByExt.set(s.id, row!.id);
  }
  await db.update(schema.designSources).set({ syncStatus: "ok", syncError: null, lastSyncedAt: new Date() }).where(eq(schema.designSources.id, sourceId));

  if (input.target.kind === "new") {
    const flow = await createFlow(db, ws, userId, {
      name: input.target.name || input.sectionName || input.pageName,
      area: input.target.area ?? null,
      steps: screens.map((s) => ({ name: s.name, figmaNodeId: nodeIdByExt.get(s.id)! })),
    });
    return { flowId: flow.id, screens: screens.length, linked: screens.length, path: `/flows/${flow.id}` };
  }

  // An existing flow (e.g. typed from the numbers sheet): show a screen on each step whose name
  // matches and that has no screen yet; the rest are ready to pick on the flow's edit page.
  const flow = await getFlow(db, ws.orgId, input.target.flowId);
  if (!flow || flow.archivedAt) throw new UserFacingError("That flow wasn't found. Pick another one.");
  if (!flow.built) throw new UserFacingError("Screens can only be added to flows built in Loupe. Pick another flow, or send as a new flow.");
  const open = flow.steps.filter((s) => !s.linkedNodeId);
  const byStep = matchLabels(
    open.map((s) => s.name),
    screens.map((s) => ({ id: s.id, name: s.name })),
  );
  let linked = 0;
  for (const step of open) {
    const ext = byStep[step.name];
    if (!ext) continue;
    await db.update(schema.designNodes).set({ linkedNodeId: nodeIdByExt.get(ext)! }).where(eq(schema.designNodes.id, step.id));
    linked++;
  }
  return { flowId: flow.id, screens: screens.length, linked, path: `/flows/${flow.id}/edit` };
}

/** What the plugin shows once connected: who, where, and the flows screens can go to. */
export async function pluginHome(db: Db, orgId: string, userId: string) {
  const [org] = await db.select({ name: schema.orgs.name }).from(schema.orgs).where(eq(schema.orgs.id, orgId));
  const [user] = await db.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, userId));
  const board = await db
    .select({ id: schema.flows.id, name: schema.flows.name, area: schema.flows.area })
    .from(schema.flows)
    .innerJoin(schema.designSources, eq(schema.designSources.id, schema.flows.sourceId))
    .where(
      and(eq(schema.flows.orgId, orgId), eq(schema.designSources.externalKey, BOARD_KEY), isNull(schema.flows.archivedAt), isNull(schema.flows.deletedAt)),
    );
  return { workspace: org?.name ?? "Workspace", user: user?.name ?? null, flows: board.sort((a, b) => a.name.localeCompare(b.name)) };
}
