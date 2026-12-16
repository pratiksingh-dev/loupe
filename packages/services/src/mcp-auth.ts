/**
 * Loupe as an OAuth 2.1 authorization server for MCP clients (Claude and others):
 * dynamic client registration, one-time codes with PKCE (S256 only), and access/refresh
 * tokens stored only as hashes. Refresh tokens rotate on every use.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, lt } from "drizzle-orm";
import { schema, type Db } from "@loupe/db";
import { UserFacingError } from "./errors.js";

export const ACCESS_TTL_S = 60 * 60; // 1 hour
const REFRESH_TTL_MS = 30 * 864e5; // 30 days
const CODE_TTL_MS = 10 * 60_000; // 10 minutes

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const token = (prefix: string) => `${prefix}${randomBytes(32).toString("base64url")}`;

/** Errors the token and registration endpoints report as OAuth `error` codes. */
export class OAuthError extends Error {
  constructor(
    public code: "invalid_request" | "invalid_client" | "invalid_grant" | "unsupported_grant_type" | "invalid_redirect_uri" | "invalid_client_metadata",
    message: string,
  ) {
    super(message);
  }
}

/** https anywhere, or http only on this machine (desktop apps and CLIs listen on localhost). */
export function validRedirectUri(raw: string): boolean {
  if (raw.length > 2000) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.hash) return false;
  if (u.protocol === "https:") return true;
  return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
}

export async function registerClient(db: Db, input: { name?: string | null; redirectUris: unknown }) {
  const uris = Array.isArray(input.redirectUris) ? input.redirectUris : [];
  if (!uris.length || uris.length > 10 || !uris.every((u): u is string => typeof u === "string" && validRedirectUri(u))) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must be 1–10 https URLs (or http on localhost), without a #fragment.");
  }
  const name = (input.name ?? "").toString().trim().slice(0, 80) || "An app";
  const id = `loupe_${randomBytes(16).toString("base64url")}`;
  await db.insert(schema.oauthClients).values({ id, name, redirectUris: uris });
  return { id, name, redirectUris: uris as string[] };
}

export async function getClient(db: Db, id: string) {
  if (!id || id.length > 100) return undefined;
  const [c] = await db.select().from(schema.oauthClients).where(eq(schema.oauthClients.id, id));
  return c ? { id: c.id, name: c.name, redirectUris: c.redirectUris as string[] } : undefined;
}

export interface AuthorizeParams {
  client_id?: string;
  redirect_uri?: string;
  response_type?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  state?: string;
  scope?: string;
  resource?: string;
}

/**
 * Check an authorization request before showing the consent page.
 * Throws UserFacingError when the client or redirect URI can't be trusted (never redirect then);
 * returns `error` for problems that are reported back to the app via its redirect URI.
 */
export async function checkAuthorizeRequest(db: Db, p: AuthorizeParams) {
  const client = p.client_id ? await getClient(db, p.client_id) : undefined;
  if (!client) throw new UserFacingError("This app isn't registered with Loupe. Try adding the connector again.");
  const redirectUri = p.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
    throw new UserFacingError("This app asked to return to an address it didn't register. Try adding the connector again.");
  }
  let error: string | null = null;
  if (p.response_type !== "code") error = "unsupported_response_type";
  else if (!p.code_challenge || !/^[A-Za-z0-9_-]{43,128}$/.test(p.code_challenge) || p.code_challenge_method !== "S256") error = "invalid_request";
  return { client, redirectUri, error, redirectHost: new URL(redirectUri).host };
}

/** After the person approves: a one-time code for the app to exchange. */
export async function issueCode(
  db: Db,
  input: { clientId: string; userId: string; orgId: string; redirectUri: string; codeChallenge: string; resource?: string | null },
) {
  const [member] = await db
    .select({ role: schema.memberships.role })
    .from(schema.memberships)
    .where(and(eq(schema.memberships.userId, input.userId), eq(schema.memberships.orgId, input.orgId)));
  if (!member) throw new UserFacingError("You're not a member of that workspace.");
  const code = token("lpc_");
  await db.delete(schema.oauthCodes).where(lt(schema.oauthCodes.expiresAt, new Date()));
  await db.insert(schema.oauthCodes).values({
    codeHash: sha256(code),
    clientId: input.clientId,
    userId: input.userId,
    orgId: input.orgId,
    redirectUri: input.redirectUri,
    codeChallenge: input.codeChallenge,
    resource: input.resource ?? null,
    expiresAt: new Date(Date.now() + CODE_TTL_MS),
  });
  return code;
}

function tokenResponse(access: string, refresh: string) {
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL_S, refresh_token: refresh, scope: "loupe:read" };
}

export async function exchangeCode(db: Db, input: { code?: string; clientId?: string; redirectUri?: string; codeVerifier?: string }) {
  if (!input.code || !input.codeVerifier || !input.clientId) throw new OAuthError("invalid_request", "code, client_id and code_verifier are required.");
  // Single use: the row is deleted whether or not the rest checks out.
  const [row] = await db.delete(schema.oauthCodes).where(eq(schema.oauthCodes.codeHash, sha256(input.code))).returning();
  if (!row || row.expiresAt < new Date()) throw new OAuthError("invalid_grant", "The code is invalid or has expired.");
  if (row.clientId !== input.clientId) throw new OAuthError("invalid_grant", "The code was issued to another client.");
  if (input.redirectUri && input.redirectUri !== row.redirectUri) throw new OAuthError("invalid_grant", "redirect_uri doesn't match.");
  const challenge = createHash("sha256").update(input.codeVerifier).digest("base64url");
  if (challenge !== row.codeChallenge) throw new OAuthError("invalid_grant", "PKCE verification failed.");

  return issueTokens(db, { clientId: row.clientId, userId: row.userId, orgId: row.orgId });
}

/** A new connection: an access token and a refresh token, stored only as hashes. */
export async function issueTokens(db: Db, input: { clientId: string; userId: string; orgId: string }) {
  const access = token("lpa_");
  const refresh = token("lpr_");
  await db.insert(schema.oauthTokens).values({
    ...input,
    accessHash: sha256(access),
    accessExpiresAt: new Date(Date.now() + ACCESS_TTL_S * 1000),
    refreshHash: sha256(refresh),
    refreshExpiresAt: new Date(Date.now() + REFRESH_TTL_MS),
  });
  return tokenResponse(access, refresh);
}

/** A client Loupe itself ships (e.g. the Figma plugin), registered once. */
export async function ensureClient(db: Db, id: string, name: string) {
  await db.insert(schema.oauthClients).values({ id, name, redirectUris: [] }).onConflictDoNothing();
}

export async function refreshAccess(db: Db, input: { refreshToken?: string; clientId?: string }) {
  if (!input.refreshToken) throw new OAuthError("invalid_request", "refresh_token is required.");
  const [row] = await db.select().from(schema.oauthTokens).where(eq(schema.oauthTokens.refreshHash, sha256(input.refreshToken)));
  if (!row || row.refreshExpiresAt < new Date()) throw new OAuthError("invalid_grant", "The refresh token is invalid or has expired.");
  if (input.clientId && input.clientId !== row.clientId) throw new OAuthError("invalid_grant", "The token was issued to another client.");
  const access = token("lpa_");
  const refresh = token("lpr_");
  await db
    .update(schema.oauthTokens)
    .set({
      accessHash: sha256(access),
      accessExpiresAt: new Date(Date.now() + ACCESS_TTL_S * 1000),
      refreshHash: sha256(refresh),
      refreshExpiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    })
    .where(eq(schema.oauthTokens.id, row.id));
  return tokenResponse(access, refresh);
}

export interface McpPrincipal {
  tokenId: string;
  userId: string;
  orgId: string;
  role: string;
}

/** Who a bearer token belongs to, if it's valid and the person is still in the workspace. */
export async function verifyAccessToken(db: Db, bearer: string): Promise<McpPrincipal | undefined> {
  if (!bearer.startsWith("lpa_") || bearer.length > 200) return undefined;
  const [row] = await db
    .select({ t: schema.oauthTokens, role: schema.memberships.role })
    .from(schema.oauthTokens)
    .innerJoin(schema.memberships, and(eq(schema.memberships.userId, schema.oauthTokens.userId), eq(schema.memberships.orgId, schema.oauthTokens.orgId)))
    .where(eq(schema.oauthTokens.accessHash, sha256(bearer)));
  if (!row || row.t.accessExpiresAt < new Date()) return undefined;
  if (!row.t.lastUsedAt || Date.now() - row.t.lastUsedAt.getTime() > 5 * 60_000) {
    await db.update(schema.oauthTokens).set({ lastUsedAt: new Date() }).where(eq(schema.oauthTokens.id, row.t.id));
  }
  return { tokenId: row.t.id, userId: row.t.userId, orgId: row.t.orgId, role: row.role };
}

/** The person's connected apps, for Integrations. */
export async function listConnections(db: Db, userId: string) {
  return db
    .select({
      id: schema.oauthTokens.id,
      app: schema.oauthClients.name,
      workspace: schema.orgs.name,
      orgId: schema.oauthTokens.orgId,
      createdAt: schema.oauthTokens.createdAt,
      lastUsedAt: schema.oauthTokens.lastUsedAt,
    })
    .from(schema.oauthTokens)
    .innerJoin(schema.oauthClients, eq(schema.oauthClients.id, schema.oauthTokens.clientId))
    .innerJoin(schema.orgs, eq(schema.orgs.id, schema.oauthTokens.orgId))
    .where(eq(schema.oauthTokens.userId, userId))
    .orderBy(desc(schema.oauthTokens.createdAt));
}

export async function revokeConnection(db: Db, userId: string, id: string) {
  const res = await db
    .delete(schema.oauthTokens)
    .where(and(eq(schema.oauthTokens.id, id), eq(schema.oauthTokens.userId, userId)))
    .returning({ id: schema.oauthTokens.id });
  return res.length > 0;
}
