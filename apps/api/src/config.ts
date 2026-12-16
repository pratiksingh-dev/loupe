import type { OAuthAppConfig } from "@loupe/connectors";
import { createEmailSender, type EmailSender } from "@loupe/services";

export interface ApiConfig {
  /** Secret for encrypting stored integration credentials and signing OAuth state. */
  encryptionKey?: string;
  /** Secret for signing sessions (Better Auth). */
  authSecret?: string;
  publicApiUrl: string;
  /** Public web origin. Auth runs at `${webUrl}/api/auth/*` (proxied to this API) so cookies are first-party. */
  webUrl: string;
  corsOrigins: string[];
  /** Integration OAuth apps (e.g. connecting Figma to import files). */
  oauthApps: Partial<Record<string, OAuthAppConfig>>;
  google?: { clientId: string; clientSecret: string };
  /** Figma "Sign in with Figma" (same Figma app, different redirect URL). */
  figmaLogin?: { clientId: string; clientSecret: string; scopes?: string[] };
  signupAllowlist?: string[];
  /** Verification / reset codes. "console" (no provider configured) only verifies when devEmail is on. */
  email: EmailSender;
  /** Local dev: require verification even with the console sender (codes print to the logs). */
  devEmail?: boolean;
}

const list = (v?: string) => v?.split(",").map((s) => s.trim()).filter(Boolean);

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const publicApiUrl = (env.PUBLIC_API_URL ?? env.RENDER_EXTERNAL_URL ?? "http://localhost:4000").replace(/\/$/, "");
  const corsOrigins = list(env.CORS_ORIGINS) ?? ["http://localhost:3000"];
  const figmaScopes = list(env.FIGMA_SCOPES);
  const oauthApps: ApiConfig["oauthApps"] = {};
  let figmaLogin: ApiConfig["figmaLogin"];
  if (env.FIGMA_CLIENT_ID && env.FIGMA_CLIENT_SECRET) {
    oauthApps.figma = {
      clientId: env.FIGMA_CLIENT_ID,
      clientSecret: env.FIGMA_CLIENT_SECRET,
      redirectUri: `${publicApiUrl}/v1/oauth/figma/callback`,
      scopes: figmaScopes,
    };
    // FIGMA_SIGNIN=false hides "Continue with Figma" (e.g. while the Figma app is still in Draft).
    if (env.FIGMA_SIGNIN !== "false") {
      figmaLogin = { clientId: env.FIGMA_CLIENT_ID, clientSecret: env.FIGMA_CLIENT_SECRET, scopes: figmaScopes };
    }
  }
  // Google Sheets for private sheets: its own OAuth client, or the sign-in one when
  // GOOGLE_SHEETS_OAUTH=true (add the redirect URL below to that client first).
  const sheetsId = env.GOOGLE_SHEETS_CLIENT_ID || (env.GOOGLE_SHEETS_OAUTH === "true" ? env.GOOGLE_CLIENT_ID : undefined);
  const sheetsSecret = env.GOOGLE_SHEETS_CLIENT_SECRET || (env.GOOGLE_SHEETS_OAUTH === "true" ? env.GOOGLE_CLIENT_SECRET : undefined);
  if (sheetsId && sheetsSecret) {
    oauthApps["google-sheets"] = { clientId: sheetsId, clientSecret: sheetsSecret, redirectUri: `${publicApiUrl}/v1/oauth/google-sheets/callback` };
  }
  return {
    encryptionKey: env.ENCRYPTION_KEY || undefined,
    authSecret: env.BETTER_AUTH_SECRET || undefined,
    publicApiUrl,
    webUrl: (env.WEB_URL ?? corsOrigins[0] ?? "http://localhost:3000").replace(/\/$/, ""),
    corsOrigins,
    oauthApps,
    google:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
        : undefined,
    figmaLogin,
    signupAllowlist: list(env.SIGNUP_ALLOWLIST),
    email: createEmailSender(env),
    devEmail: env.LOUPE_DEV_EMAIL === "true",
  };
}
