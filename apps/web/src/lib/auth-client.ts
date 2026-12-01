"use client";

import { createAuthClient } from "better-auth/react";

/** Browser auth client. Talks to /api/auth on this same origin (proxied to the API), so cookies are first-party. */
export const authClient = createAuthClient({
  baseURL: typeof window === "undefined" ? undefined : window.location.origin,
});
