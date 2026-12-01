import { and, desc, eq } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import type { AdapterRegistry, AnyAdapter, Credentials, OAuthAppConfig, OAuthTokens } from "@loupe/connectors";
import type { Vault } from "./crypto.js";

export interface ServiceDeps {
  db: Db;
  vault: Vault;
  registry: AdapterRegistry;
  /** OAuth app config per adapter id (only for adapters that are configured). */
  oauthApps: Partial<Record<string, OAuthAppConfig>>;
}

export interface IntegrationSummary {
  id: string;
  adapterId: string;
  displayName: string | null;
  active: boolean;
  createdAt: Date;
}

/** Store (or refresh) an OAuth connection. One row per org + adapter + vendor account. */
export async function saveOAuthIntegration(
  deps: Pick<ServiceDeps, "db" | "vault">,
  input: { orgId: string; adapterId: string; tokens: OAuthTokens },
): Promise<IntegrationSummary> {
  const { tokens } = input;
  const values = {
    orgId: input.orgId,
    adapterId: input.adapterId,
    externalAccountId: tokens.accountId ?? "default",
    displayName: tokens.accountName ?? null,
    credentialsEnc: deps.vault.encrypt(tokens),
    active: true,
  };
  const [row] = await deps.db
    .insert(schema.integrations)
    .values(values)
    .onConflictDoUpdate({
      target: [schema.integrations.orgId, schema.integrations.adapterId, schema.integrations.externalAccountId],
      set: { credentialsEnc: values.credentialsEnc, displayName: values.displayName, active: true },
    })
    .returning();
  if (!row) throw new Error("Failed to save integration");
  return toSummary(row);
}

export async function listIntegrations(db: Db, orgId: string): Promise<IntegrationSummary[]> {
  const rows = await db
    .select()
    .from(schema.integrations)
    .where(eq(schema.integrations.orgId, orgId))
    .orderBy(desc(schema.integrations.createdAt));
  return rows.map(toSummary);
}

export async function findActiveIntegration(db: Db, orgId: string, adapterId: string) {
  const [row] = await db
    .select()
    .from(schema.integrations)
    .where(
      and(
        eq(schema.integrations.orgId, orgId),
        eq(schema.integrations.adapterId, adapterId),
        eq(schema.integrations.active, true),
      ),
    )
    .orderBy(desc(schema.integrations.updatedAt))
    .limit(1);
  return row ? toSummary(row) : undefined;
}

const REFRESH_MARGIN_MS = 5 * 60_000;

/**
 * Decrypted credentials for an integration, refreshing OAuth tokens that are
 * about to expire (and persisting the new ones).
 */
export async function getCredentials(deps: ServiceDeps, integrationId: string, orgId: string): Promise<Credentials> {
  const [row] = await deps.db
    .select()
    .from(schema.integrations)
    .where(and(eq(schema.integrations.id, integrationId), eq(schema.integrations.orgId, orgId)));
  if (!row) throw new Error("Integration not found");

  let tokens = deps.vault.decrypt<OAuthTokens & Credentials>(row.credentialsEnc);
  const adapter = deps.registry.get<AnyAdapter>(row.adapterId);
  const oauth = "oauth" in adapter ? adapter.oauth : undefined;
  const app = deps.oauthApps[row.adapterId];
  const expiring = tokens.expiresAt && new Date(tokens.expiresAt).getTime() - Date.now() < REFRESH_MARGIN_MS;

  if (expiring && oauth && app && tokens.refreshToken) {
    tokens = { ...tokens, ...(await oauth.refresh(app, tokens.refreshToken)) };
    await deps.db
      .update(schema.integrations)
      .set({ credentialsEnc: deps.vault.encrypt(tokens) })
      .where(eq(schema.integrations.id, row.id));
  }

  const { accessToken, refreshToken: _r, expiresAt: _e, accountId: _a, accountName: _n, ...rest } = tokens;
  return { ...rest, accessToken };
}

function toSummary(row: typeof schema.integrations.$inferSelect): IntegrationSummary {
  return {
    id: row.id,
    adapterId: row.adapterId,
    displayName: row.displayName,
    active: row.active,
    createdAt: row.createdAt,
  };
}
