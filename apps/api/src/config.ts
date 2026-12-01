import type { OAuthAppConfig } from "@loupe/connectors";

export interface ApiConfig {
  /** Shared secret the web app sends as a Bearer token. Unset = refuse protected routes (unless devOpen). */
  accessPassword?: string;
  /** Local development only: allow protected routes without a password. */
  devOpen: boolean;
  /** Secret for encrypting credentials and signing OAuth state. */
  encryptionKey?: string;
  publicApiUrl: string;
  webUrl: string;
  corsOrigins: string[];
  oauthApps: Partial<Record<string, OAuthAppConfig>>;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const publicApiUrl = (env.PUBLIC_API_URL ?? env.RENDER_EXTERNAL_URL ?? "http://localhost:4000").replace(/\/$/, "");
  const corsOrigins = (env.CORS_ORIGINS ?? "http://localhost:3000").split(",").map((s) => s.trim()).filter(Boolean);
  const oauthApps: ApiConfig["oauthApps"] = {};
  if (env.FIGMA_CLIENT_ID && env.FIGMA_CLIENT_SECRET) {
    oauthApps.figma = {
      clientId: env.FIGMA_CLIENT_ID,
      clientSecret: env.FIGMA_CLIENT_SECRET,
      redirectUri: `${publicApiUrl}/v1/oauth/figma/callback`,
      scopes: env.FIGMA_SCOPES?.split(",").map((s) => s.trim()).filter(Boolean),
    };
  }
  return {
    accessPassword: env.LOUPE_ACCESS_PASSWORD || undefined,
    devOpen: env.LOUPE_DEV_OPEN === "true",
    encryptionKey: env.ENCRYPTION_KEY || undefined,
    publicApiUrl,
    webUrl: (env.WEB_URL ?? corsOrigins[0] ?? "http://localhost:3000").replace(/\/$/, ""),
    corsOrigins,
    oauthApps,
  };
}
