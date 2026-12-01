import { asc, eq } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";

export interface Workspace {
  orgId: string;
  projectId: string;
}

/**
 * Single-workspace mode until user accounts land: returns the first org/project,
 * creating them on first use. Every service still takes orgId explicitly, so
 * multi-tenant auth later only changes where the ids come from.
 */
export async function ensureDefaultWorkspace(db: Db): Promise<Workspace> {
  let [org] = await db.select().from(schema.orgs).orderBy(asc(schema.orgs.createdAt)).limit(1);
  if (!org) [org] = await db.insert(schema.orgs).values({ name: "My workspace" }).returning();
  if (!org) throw new Error("Could not create org");

  let [project] = await db
    .select()
    .from(schema.projects)
    .where(eq(schema.projects.orgId, org.id))
    .orderBy(asc(schema.projects.createdAt))
    .limit(1);
  if (!project) [project] = await db.insert(schema.projects).values({ orgId: org.id, name: "Default" }).returning();
  if (!project) throw new Error("Could not create project");

  return { orgId: org.id, projectId: project.id };
}
