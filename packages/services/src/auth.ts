/**
 * Authentication (Better Auth): email + password, Google, and Figma sign-in.
 * Users live in our own Postgres. Every new user gets a personal workspace, and
 * signing in with Figma also connects Figma as an integration (one step fewer).
 */
import { eq } from "drizzle-orm";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { genericOAuth } from "better-auth/plugins/generic-oauth";
import { schema, type Db } from "@loupe/db";
import { FIGMA_DEFAULT_SCOPES } from "@loupe/connectors";
import type { Vault } from "./crypto.js";
import { saveOAuthIntegration } from "./integrations.js";
import { getOrCreateWorkspace } from "./workspace.js";

export interface AuthConfig {
  db: Db;
  vault: Vault;
  /** Public origin users see (the web app). Auth routes are served at `${baseURL}/api/auth/*`. */
  baseURL: string;
  secret: string;
  trustedOrigins?: string[];
  google?: { clientId: string; clientSecret: string };
  figma?: { clientId: string; clientSecret: string; scopes?: string[] };
  /** If set, only these emails / "@domain.com" entries may sign up. */
  signupAllowlist?: string[];
}

export function isAllowedEmail(email: string, allowlist?: string[]) {
  if (!allowlist?.length) return true;
  const e = email.toLowerCase();
  return allowlist.some((rule) => {
    const r = rule.trim().toLowerCase();
    return r.startsWith("@") ? e.endsWith(r) : e === r;
  });
}

export function createAuth(cfg: AuthConfig) {
  const { db } = cfg;

  return betterAuth({
    baseURL: cfg.baseURL,
    basePath: "/api/auth",
    secret: cfg.secret,
    trustedOrigins: cfg.trustedOrigins,
    database: drizzleAdapter(db as never, {
      provider: "pg",
      schema: {
        user: schema.users,
        session: schema.sessions,
        account: schema.accounts,
        verification: schema.verifications,
      },
    }),
    emailAndPassword: { enabled: true, minPasswordLength: 8, autoSignIn: true },
    socialProviders: cfg.google
      ? { google: { clientId: cfg.google.clientId, clientSecret: cfg.google.clientSecret, prompt: "select_account" } }
      : {},
    account: {
      // Same email via Google/Figma joins the existing account instead of failing.
      accountLinking: { enabled: true, trustedProviders: ["google", "figma"] },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30 days
      updateAge: 60 * 60 * 24, // refresh daily while active
      // No cookie cache: sign-out and profile edits take effect immediately.
    },
    advanced: {
      database: { generateId: () => crypto.randomUUID() },
    },
    plugins: cfg.figma
      ? [
          genericOAuth({
            config: [
              {
                providerId: "figma",
                clientId: cfg.figma.clientId,
                clientSecret: cfg.figma.clientSecret,
                authorizationUrl: "https://www.figma.com/oauth",
                tokenUrl: "https://api.figma.com/v1/oauth/token",
                authentication: "basic",
                scopes: cfg.figma.scopes?.length ? cfg.figma.scopes : FIGMA_DEFAULT_SCOPES,
                async getUserInfo(tokens) {
                  const res = await fetch("https://api.figma.com/v1/me", {
                    headers: { Authorization: `Bearer ${tokens.accessToken}` },
                  });
                  if (!res.ok) return null;
                  const me = (await res.json()) as { id: string; email: string; handle?: string; img_url?: string };
                  return {
                    id: me.id,
                    email: me.email,
                    name: me.handle ?? me.email.split("@")[0] ?? "Figma user",
                    image: me.img_url,
                    emailVerified: true,
                  };
                },
              },
            ],
          }),
        ]
      : [],
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            if (!isAllowedEmail(user.email, cfg.signupAllowlist)) {
              throw new APIError("FORBIDDEN", { message: "Loupe is invite-only right now. Ask for access to sign up." });
            }
            return { data: user };
          },
          after: async (user) => {
            await getOrCreateWorkspace(db, user);
          },
        },
      },
      account: {
        // Signing in with Figma also connects Figma for importing files.
        create: { after: async (account) => linkFigmaIntegration(cfg, account) },
        update: { after: async (account) => linkFigmaIntegration(cfg, account) },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

async function linkFigmaIntegration(
  cfg: AuthConfig,
  account: { providerId: string; userId: string; accountId: string; accessToken?: string | null; refreshToken?: string | null; accessTokenExpiresAt?: Date | null },
) {
  if (account.providerId !== "figma" || !account.accessToken) return;
  const [user] = await cfg.db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, account.userId))
    .limit(1);
  if (!user) return;
  const ws = await getOrCreateWorkspace(cfg.db, user);
  await saveOAuthIntegration(
    { db: cfg.db, vault: cfg.vault },
    {
      orgId: ws.orgId,
      adapterId: "figma",
      tokens: {
        accessToken: account.accessToken,
        refreshToken: account.refreshToken ?? undefined,
        expiresAt: account.accessTokenExpiresAt?.toISOString(),
        accountId: account.accountId,
        accountName: user.name,
      },
    },
  );
}
