"use client";

import { createAuthClient } from "better-auth/react";
import { emailOTPClient } from "better-auth/client/plugins";

/** Browser auth client. Talks to /api/auth on this same origin (proxied to the API), so cookies are first-party. */
export const authClient = createAuthClient({
  baseURL: typeof window === "undefined" ? undefined : window.location.origin,
  plugins: [emailOTPClient()],
});
