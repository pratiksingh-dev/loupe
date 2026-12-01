import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";

export interface Workspace {
  orgId: string;
  projectId: string;
  name: string;
  role: "owner" | "member";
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
    .orderBy(asc(schema.memberships.createdAt))
    .limit(1);
  if (!row) return undefined;

  let [project] = await db
    .select()
    .from(schema.projects)
    .where(eq(schema.projects.orgId, row.orgId))
    .orderBy(asc(schema.projects.createdAt))
    .limit(1);
  project ??= (await db.insert(schema.projects).values({ orgId: row.orgId, name: "Default" }).returning())[0];
  return { orgId: row.orgId, projectId: project!.id, name: row.name, role: row.role };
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
    flows: await count(schema.flows),
  };
}
