import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { UserFacingError } from "./errors.js";
import { can, listMembers, type Workspace } from "./workspace.js";

/* ---------------- Activity ---------------- */

export async function logActivity(db: Db, orgId: string, actorId: string | null, summary: string, link?: string | null) {
  await db.insert(schema.activity).values({ orgId, actorId, summary: summary.slice(0, 500), link: link ?? null });
}

export async function listActivity(db: Db, orgId: string, limit = 100) {
  return db
    .select({
      id: schema.activity.id,
      summary: schema.activity.summary,
      link: schema.activity.link,
      createdAt: schema.activity.createdAt,
      actor: { id: schema.users.id, name: schema.users.name, image: schema.users.image },
    })
    .from(schema.activity)
    .leftJoin(schema.users, eq(schema.users.id, schema.activity.actorId))
    .where(eq(schema.activity.orgId, orgId))
    .orderBy(desc(schema.activity.createdAt))
    .limit(limit);
}

/* ---------------- Notifications ---------------- */

export async function notify(db: Db, orgId: string, userIds: string[], text: string, link?: string | null) {
  const unique = [...new Set(userIds)];
  if (!unique.length) return;
  await db.insert(schema.notifications).values(unique.map((userId) => ({ orgId, userId, text: text.slice(0, 500), link: link ?? null })));
}

export async function listNotifications(db: Db, orgId: string, userId: string, limit = 50) {
  return db
    .select({ id: schema.notifications.id, text: schema.notifications.text, link: schema.notifications.link, readAt: schema.notifications.readAt, createdAt: schema.notifications.createdAt })
    .from(schema.notifications)
    .where(and(eq(schema.notifications.orgId, orgId), eq(schema.notifications.userId, userId)))
    .orderBy(desc(schema.notifications.createdAt))
    .limit(limit);
}

export async function unreadCount(db: Db, orgId: string, userId: string) {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.notifications)
    .where(and(eq(schema.notifications.orgId, orgId), eq(schema.notifications.userId, userId), isNull(schema.notifications.readAt)));
  return Number(r?.n ?? 0);
}

export async function markNotificationsRead(db: Db, orgId: string, userId: string) {
  await db
    .update(schema.notifications)
    .set({ readAt: new Date() })
    .where(and(eq(schema.notifications.orgId, orgId), eq(schema.notifications.userId, userId), isNull(schema.notifications.readAt)));
}

/* ---------------- Comments ---------------- */

export type CommentTarget = "flow" | "surface";

/**
 * People @mentioned in a comment. A mention is @ followed by someone's full name, first name
 * or the part of their email before the @ (case-insensitive). Longest names win.
 */
export function findMentions(body: string, members: { userId: string; name: string; email: string }[]) {
  const text = body.toLowerCase();
  const keys = members
    .flatMap((m) => {
      const first = m.name.trim().split(/\s+/)[0] ?? "";
      return [m.name.trim(), first, m.email.split("@")[0] ?? ""].filter((k) => k.length >= 2).map((k) => ({ key: k.toLowerCase(), userId: m.userId }));
    })
    .sort((a, b) => b.key.length - a.key.length);
  const found = new Set<string>();
  for (let i = text.indexOf("@"); i !== -1; i = text.indexOf("@", i + 1)) {
    if (i > 0 && /[\p{L}\p{N}._-]/u.test(text[i - 1]!)) continue; // an email address, not a mention
    const rest = text.slice(i + 1);
    const hit = keys.find((k) => rest.startsWith(k.key) && !/[\p{L}\p{N}]/u.test(rest[k.key.length] ?? ""));
    if (hit) found.add(hit.userId);
  }
  return [...found];
}

async function assertTarget(db: Db, orgId: string, targetType: CommentTarget, targetId: string) {
  const table = targetType === "flow" ? schema.flows : schema.productSurfaces;
  const [row] = await db
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.id, targetId), eq(table.orgId, orgId)));
  if (!row) throw new UserFacingError("That flow or step isn't in this workspace.");
}

export interface CommentView {
  id: string;
  parentId: string | null;
  body: string;
  author: { id: string | null; name: string | null; image: string | null };
  resolvedAt: Date | null;
  createdAt: Date;
  replies: CommentView[];
}

/** Threads on a flow or a step, oldest first, with their replies. */
export async function listComments(db: Db, orgId: string, targetType: CommentTarget, targetId: string): Promise<CommentView[]> {
  const rows = await db
    .select({ c: schema.comments, name: schema.users.name, image: schema.users.image })
    .from(schema.comments)
    .leftJoin(schema.users, eq(schema.users.id, schema.comments.authorId))
    .where(and(eq(schema.comments.orgId, orgId), eq(schema.comments.targetType, targetType), eq(schema.comments.targetId, targetId)))
    .orderBy(asc(schema.comments.createdAt));
  const views = rows.map(({ c, name, image }) => ({
    id: c.id,
    parentId: c.parentId,
    body: c.body,
    author: { id: c.authorId, name, image },
    resolvedAt: c.resolvedAt,
    createdAt: c.createdAt,
    replies: [] as CommentView[],
  }));
  const byId = new Map(views.map((v) => [v.id, v]));
  const roots: CommentView[] = [];
  for (const v of views) {
    const parent = v.parentId ? byId.get(v.parentId) : undefined;
    if (parent) parent.replies.push(v);
    else roots.push(v);
  }
  return roots;
}

export async function addComment(
  db: Db,
  ws: Workspace,
  user: { id: string; name: string },
  input: { targetType: CommentTarget; targetId: string; parentId?: string | null; body: string; link: string; where: string },
) {
  const body = input.body.trim();
  if (!body) throw new UserFacingError("Write something first.");
  await assertTarget(db, ws.orgId, input.targetType, input.targetId);
  let threadPeople: string[] = [];
  if (input.parentId) {
    const thread = await db
      .select({ id: schema.comments.id, parentId: schema.comments.parentId, authorId: schema.comments.authorId, targetId: schema.comments.targetId })
      .from(schema.comments)
      .where(
        and(
          eq(schema.comments.orgId, ws.orgId),
          sql`(${schema.comments.id} = ${input.parentId} or ${schema.comments.parentId} = ${input.parentId})`,
        ),
      );
    const root = thread.find((c) => c.id === input.parentId);
    if (!root || root.parentId || root.targetId !== input.targetId) throw new UserFacingError("That thread is gone.");
    threadPeople = thread.map((c) => c.authorId).filter((x): x is string => !!x);
  }
  const [row] = await db
    .insert(schema.comments)
    .values({
      orgId: ws.orgId,
      targetType: input.targetType,
      targetId: input.targetId,
      parentId: input.parentId ?? null,
      body: body.slice(0, 4000),
      authorId: user.id,
    })
    .returning();
  const members = await listMembers(db, ws.orgId);
  const mentioned = findMentions(body, members).filter((id) => id !== user.id);
  const preview = body.length > 80 ? `${body.slice(0, 77)}…` : body;
  await notify(db, ws.orgId, mentioned, `${user.name} mentioned you on ${input.where}: “${preview}”`, input.link);
  const repliedTo = threadPeople.filter((id) => id !== user.id && !mentioned.includes(id));
  await notify(db, ws.orgId, repliedTo, `${user.name} replied on ${input.where}: “${preview}”`, input.link);
  await logActivity(db, ws.orgId, user.id, `${input.parentId ? "replied" : "commented"} on ${input.where}`, input.link);
  return row!;
}

/** Resolve or reopen a thread. */
export async function setCommentResolved(db: Db, orgId: string, commentId: string, resolved: boolean) {
  const res = await db
    .update(schema.comments)
    .set({ resolvedAt: resolved ? new Date() : null })
    .where(and(eq(schema.comments.id, commentId), eq(schema.comments.orgId, orgId), isNull(schema.comments.parentId)))
    .returning({ id: schema.comments.id });
  return res.length > 0;
}

/** Authors delete their own comments; admins any. A thread's replies go with it. */
export async function deleteComment(db: Db, ws: Workspace, userId: string, commentId: string) {
  const [c] = await db
    .select()
    .from(schema.comments)
    .where(and(eq(schema.comments.id, commentId), eq(schema.comments.orgId, ws.orgId)));
  if (!c) return false;
  if (c.authorId !== userId && !can(ws.role, "admin")) throw new UserFacingError("You can only delete your own comments.");
  await db.delete(schema.comments).where(and(eq(schema.comments.orgId, ws.orgId), sql`(${schema.comments.id} = ${commentId} or ${schema.comments.parentId} = ${commentId})`));
  return true;
}

/** Open (unresolved) thread counts per target, for badges. */
export async function openThreadCounts(db: Db, orgId: string, targetIds: string[]) {
  if (!targetIds.length) return new Map<string, number>();
  const rows = await db
    .select({ id: schema.comments.targetId, n: sql<number>`count(*)::int` })
    .from(schema.comments)
    .where(
      and(
        eq(schema.comments.orgId, orgId),
        inArray(schema.comments.targetId, targetIds),
        isNull(schema.comments.parentId),
        isNull(schema.comments.resolvedAt),
      ),
    )
    .groupBy(schema.comments.targetId);
  return new Map(rows.map((r) => [r.id, Number(r.n)]));
}
