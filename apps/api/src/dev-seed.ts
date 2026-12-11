import { eq } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { createAuth, createDemoData, createVault, getOrCreateWorkspace, saveOAuthIntegration } from "@loupe/services";

/** Local-only sample account. Sign in at http://localhost:3100/login with these. */
export const DEV_USER = { email: "dev@loupe.local", password: "loupe-dev-password", name: "Dev Designer" };

/** Sample data for local UI work: a dev account with a "connected" Figma and one imported file. Idempotent. */
export async function seedDevData(db: Db) {
  const vault = createVault(process.env.ENCRYPTION_KEY!);
  let [user] = await db.select().from(schema.users).where(eq(schema.users.email, DEV_USER.email));
  if (!user) {
    const auth = createAuth({ db, vault, baseURL: process.env.WEB_URL!, secret: process.env.BETTER_AUTH_SECRET! });
    await auth.api.signUpEmail({ body: DEV_USER });
    await db.update(schema.users).set({ emailVerified: true }).where(eq(schema.users.email, DEV_USER.email));
    [user] = await db.select().from(schema.users).where(eq(schema.users.email, DEV_USER.email));
  }
  const ws = await getOrCreateWorkspace(db, user!);
  const integ = await saveOAuthIntegration(
    { db, vault },
    { orgId: ws.orgId, adapterId: "figma", tokens: { accessToken: "dev-fake", accountId: "dev", accountName: "Dev Designer" } },
  );

  // The sample lending app: two flows with 60 days of numbers, paths, ideas, research and a comment.
  await createDemoData(db, ws, user!);

  const existing = await db.select().from(schema.designSources).where(eq(schema.designSources.externalKey, "DevSampleFile01"));
  if (existing.length) return;

  const [source] = await db
    .insert(schema.designSources)
    .values({
      orgId: ws.orgId,
      projectId: ws.projectId,
      integrationId: integ.id,
      externalKey: "DevSampleFile01",
      name: "Checkout redesign (sample)",
      version: "1",
      syncStatus: "ok",
      lastSyncedAt: new Date(),
    })
    .returning();

  const names = ["Cart", "Address", "Delivery slot", "Payment", "Order placed", "Coupon sheet"];
  const nodes = await db
    .insert(schema.designNodes)
    .values(names.map((name, i) => ({ orgId: ws.orgId, sourceId: source!.id, externalId: `1:${i + 1}`, name, pageName: "Flows", version: "1" })))
    .returning();
  const id = (name: string) => nodes.find((n) => n.name === name)!.id;

  await db.insert(schema.flows).values([
    {
      orgId: ws.orgId,
      sourceId: source!.id,
      name: "Checkout",
      startNodeId: id("Cart"),
      graph: {
        nodeIds: names.map(id),
        edges: [
          { from: id("Cart"), to: id("Address") },
          { from: id("Address"), to: id("Delivery slot") },
          { from: id("Delivery slot"), to: id("Payment") },
          { from: id("Payment"), to: id("Order placed") },
          { from: id("Cart"), to: id("Coupon sheet") },
          { from: id("Coupon sheet"), to: id("Cart") },
        ],
      },
    },
    {
      orgId: ws.orgId,
      sourceId: source!.id,
      name: "Quick reorder",
      startNodeId: id("Order placed"),
      graph: { nodeIds: [id("Order placed"), id("Payment")], edges: [{ from: id("Order placed"), to: id("Payment") }] },
    },
  ]);
  console.log(`dev seed: sign in as ${DEV_USER.email} / ${DEV_USER.password}`);
}
