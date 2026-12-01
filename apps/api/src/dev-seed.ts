import { eq } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { createVault, ensureDefaultWorkspace, saveOAuthIntegration } from "@loupe/services";

/** Sample data for local UI work: a "connected" Figma account and one imported file. Idempotent. */
export async function seedDevData(db: Db, encryptionKey: string) {
  const ws = await ensureDefaultWorkspace(db);
  const integ = await saveOAuthIntegration(
    { db, vault: createVault(encryptionKey) },
    { orgId: ws.orgId, adapterId: "figma", tokens: { accessToken: "dev-fake", accountId: "dev", accountName: "Dev Designer" } },
  );

  const existing = await db.select().from(schema.designSources).where(eq(schema.designSources.externalKey, "DevSampleFile01"));
  if (existing.length) return;

  const [source] = await db
    .insert(schema.designSources)
    .values({
      ...ws,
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
        nodeIds: ["Cart", "Address", "Delivery slot", "Payment", "Order placed", "Coupon sheet"].map(id),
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
  console.log("dev seed: sample Figma file inserted");
}
