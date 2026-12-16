import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { UserFacingError } from "./errors.js";

/** viewer: sees everything and comments · editor: also changes flows, numbers, research, ideas · admin: also people and integrations. */
export type Role = "owner" | "admin" | "editor" | "viewer";
const RANK: Record<Role, number> = { viewer: 0, editor: 1, admin: 2, owner: 3 };
export const ROLES: Role[] = ["viewer", "editor", "admin", "owner"];

/** Stored role → role ("member" is the old name for editor). */
export const toRole = (r: string): Role => (r === "member" ? "editor" : (r as Role));
export const can = (role: Role, needed: Role) => RANK[role] >= RANK[needed];

export interface Workspace {
  orgId: string;
  projectId: string;
  name: string;
  role: Role;
}

function firstName(name: string | null | undefined, email: string) {
  const n = (name ?? "").trim().split(/\s+/)[0];
  return n || email.split("@")[0] || "My";
}

/**
 * The user's workspace, creating a personal one on first use (idempotent).
 * Called right after sign-up and defensively on every authenticated request.
 */
export async function getOrCreateWorkspace(
  db: Db,
  user: { id: string; name?: string | null; email: string },
): Promise<Workspace> {
  const existing = await findWorkspace(db, user.id);
  if (existing) return existing;

  return db.transaction(async (tx) => {
    const [org] = await tx
      .insert(schema.orgs)
      .values({ name: `${firstName(user.name, user.email)}'s workspace` })
      .returning();
    const [project] = await tx.insert(schema.projects).values({ orgId: org!.id, name: "Default" }).returning();
    await tx.insert(schema.memberships).values({ userId: user.id, orgId: org!.id, role: "owner" });
    return { orgId: org!.id, projectId: project!.id, name: org!.name, role: "owner" as const };
  });
}

export async function findWorkspace(db: Db, userId: string): Promise<Workspace | undefined> {
  const [row] = await db
    .select({ orgId: schema.orgs.id, name: schema.orgs.name, role: schema.memberships.role })
    .from(schema.memberships)
    .innerJoin(schema.orgs, eq(schema.orgs.id, schema.memberships.orgId))
    .where(eq(schema.memberships.userId, userId))
    .orderBy(sql`${schema.memberships.lastUsedAt} desc nulls last`, asc(schema.memberships.createdAt))
    .limit(1);
  if (!row) return undefined;

  let [project] = await db
    .select()
    .from(schema.projects)
    .where(eq(schema.projects.orgId, row.orgId))
    .orderBy(asc(schema.projects.createdAt))
    .limit(1);
  project ??= (await db.insert(schema.projects).values({ orgId: row.orgId, name: "Default" }).returning())[0];
  return { orgId: row.orgId, projectId: project!.id, name: row.name, role: toRole(row.role) };
}

/* ---------------- Several workspaces ---------------- */

export async function listWorkspaces(db: Db, userId: string) {
  const rows = await db
    .select({ id: schema.orgs.id, name: schema.orgs.name, role: schema.memberships.role })
    .from(schema.memberships)
    .innerJoin(schema.orgs, eq(schema.orgs.id, schema.memberships.orgId))
    .where(eq(schema.memberships.userId, userId))
    .orderBy(asc(schema.orgs.name));
  return rows.map((r) => ({ ...r, role: toRole(r.role) }));
}

/** Make a workspace the current one (the one used last). */
export async function switchWorkspace(db: Db, userId: string, orgId: string) {
  const res = await db
    .update(schema.memberships)
    .set({ lastUsedAt: new Date() })
    .where(and(eq(schema.memberships.userId, userId), eq(schema.memberships.orgId, orgId)))
    .returning({ id: schema.memberships.id });
  return res.length > 0;
}

/* ---------------- Members ---------------- */

export async function listMembers(db: Db, orgId: string) {
  const rows = await db
    .select({
      userId: schema.users.id,
      name: schema.users.name,
      email: schema.users.email,
      image: schema.users.image,
      role: schema.memberships.role,
      joinedAt: schema.memberships.createdAt,
    })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(eq(schema.memberships.orgId, orgId))
    .orderBy(asc(schema.memberships.createdAt));
  return rows.map((r) => ({ ...r, role: toRole(r.role) }));
}

async function ownerCount(db: Db, orgId: string) {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.memberships)
    .where(and(eq(schema.memberships.orgId, orgId), eq(schema.memberships.role, "owner")));
  return Number(r?.n ?? 0);
}

/** Change someone's role. Only an owner can make or unmake owners; the last owner stays. */
export async function setMemberRole(db: Db, actor: Workspace, userId: string, role: Role) {
  const [m] = await db
    .select()
    .from(schema.memberships)
    .where(and(eq(schema.memberships.orgId, actor.orgId), eq(schema.memberships.userId, userId)));
  if (!m) throw new UserFacingError("That person isn't in this workspace.");
  const current = toRole(m.role);
  if ((role === "owner" || current === "owner") && actor.role !== "owner") throw new UserFacingError("Only an owner can change owners.");
  if (current === "owner" && role !== "owner" && (await ownerCount(db, actor.orgId)) <= 1) {
    throw new UserFacingError("A workspace needs at least one owner. Make someone else owner first.");
  }
  await db.update(schema.memberships).set({ role }).where(eq(schema.memberships.id, m.id));
}

export async function removeMember(db: Db, actor: Workspace, userId: string) {
  const [m] = await db
    .select()
    .from(schema.memberships)
    .where(and(eq(schema.memberships.orgId, actor.orgId), eq(schema.memberships.userId, userId)));
  if (!m) throw new UserFacingError("That person isn't in this workspace.");
  if (toRole(m.role) === "owner") {
    if (actor.role !== "owner") throw new UserFacingError("Only an owner can remove an owner.");
    if ((await ownerCount(db, actor.orgId)) <= 1) throw new UserFacingError("A workspace needs at least one owner.");
  }
  await db.delete(schema.memberships).where(eq(schema.memberships.id, m.id));
}

/* ---------------- Invites ---------------- */

const INVITE_DAYS = 14;

export async function createInvite(db: Db, actor: Workspace, userId: string, role: Role) {
  if (role === "owner") throw new UserFacingError("Invite as admin, then make them owner once they join.");
  const [row] = await db
    .insert(schema.invites)
    .values({
      orgId: actor.orgId,
      token: randomBytes(18).toString("base64url"),
      role,
      createdBy: userId,
      expiresAt: new Date(Date.now() + INVITE_DAYS * 864e5),
    })
    .returning();
  return row!;
}

export async function listInvites(db: Db, orgId: string) {
  return db
    .select({ id: schema.invites.id, token: schema.invites.token, role: schema.invites.role, expiresAt: schema.invites.expiresAt, createdAt: schema.invites.createdAt })
    .from(schema.invites)
    .where(and(eq(schema.invites.orgId, orgId), isNull(schema.invites.acceptedAt), gt(schema.invites.expiresAt, new Date())))
    .orderBy(desc(schema.invites.createdAt));
}

export async function revokeInvite(db: Db, orgId: string, inviteId: string) {
  const res = await db
    .delete(schema.invites)
    .where(and(eq(schema.invites.id, inviteId), eq(schema.invites.orgId, orgId)))
    .returning({ id: schema.invites.id });
  return res.length > 0;
}

async function openInvite(db: Db, token: string) {
  const [row] = await db
    .select({ invite: schema.invites, orgName: schema.orgs.name, inviter: schema.users.name })
    .from(schema.invites)
    .innerJoin(schema.orgs, eq(schema.orgs.id, schema.invites.orgId))
    .leftJoin(schema.users, eq(schema.users.id, schema.invites.createdBy))
    .where(eq(schema.invites.token, token));
  if (!row || row.invite.acceptedAt || row.invite.expiresAt < new Date()) return undefined;
  return row;
}

/** What an invite link shows before joining. */
export async function describeInvite(db: Db, token: string) {
  const row = await openInvite(db, token);
  return row ? { workspace: row.orgName, invitedBy: row.inviter, role: toRole(row.invite.role) } : undefined;
}

/** Join the invite's workspace (and switch to it). Idempotent for people already in it. */
export async function acceptInvite(db: Db, token: string, userId: string) {
  const row = await openInvite(db, token);
  if (!row) throw new UserFacingError("This invite link has expired or was already used. Ask for a new one.");
  const orgId = row.invite.orgId;
  await db.transaction(async (tx) => {
    await tx
      .insert(schema.memberships)
      .values({ userId, orgId, role: row.invite.role, lastUsedAt: new Date() })
      .onConflictDoUpdate({ target: [schema.memberships.userId, schema.memberships.orgId], set: { lastUsedAt: new Date() } });
    await tx.update(schema.invites).set({ acceptedAt: new Date(), acceptedBy: userId }).where(eq(schema.invites.id, row.invite.id));
  });
  return { orgId, name: row.orgName };
}

export async function renameWorkspace(db: Db, orgId: string, name: string) {
  await db.update(schema.orgs).set({ name }).where(eq(schema.orgs.id, orgId));
}

/** Delete a user plus every workspace they are the only member of (and all its data). */
export async function deleteUserAndData(db: Db, userId: string) {
  await db.transaction(async (tx) => {
    const mine = await tx
      .select({ orgId: schema.memberships.orgId })
      .from(schema.memberships)
      .where(eq(schema.memberships.userId, userId));
    const orgIds = mine.map((m) => m.orgId);
    const soleOwned = orgIds.length
      ? (
          await tx
            .select({ orgId: schema.memberships.orgId, n: sql<number>`count(*)::int` })
            .from(schema.memberships)
            .where(inArray(schema.memberships.orgId, orgIds))
            .groupBy(schema.memberships.orgId)
        )
          .filter((r) => Number(r.n) === 1)
          .map((r) => r.orgId)
      : [];
    await tx.delete(schema.users).where(eq(schema.users.id, userId)); // cascades sessions, accounts, memberships
    if (soleOwned.length) await tx.delete(schema.orgs).where(inArray(schema.orgs.id, soleOwned)); // cascades data
  });
}

/** Counts for the onboarding checklist. */
export async function workspaceOverview(db: Db, orgId: string) {
  const count = async (table: typeof schema.integrations | typeof schema.designSources | typeof schema.flows) =>
    Number((await db.select({ n: sql<number>`count(*)::int` }).from(table).where(eq(table.orgId, orgId)))[0]?.n ?? 0);
  const [figma] = await db
    .select({ id: schema.integrations.id })
    .from(schema.integrations)
    .where(and(eq(schema.integrations.orgId, orgId), eq(schema.integrations.adapterId, "figma"), eq(schema.integrations.active, true)))
    .limit(1);
  return {
    figmaConnected: !!figma,
    integrations: await count(schema.integrations),
    files: await count(schema.designSources),
    flows: Number(
      (await db.select({ n: sql<number>`count(*)::int` }).from(schema.flows).where(and(eq(schema.flows.orgId, orgId), isNull(schema.flows.deletedAt), isNull(schema.flows.archivedAt))))[0]?.n ?? 0,
    ),
  };
}
