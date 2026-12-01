import {
  IntegrationError,
  type Credentials,
  type DesignAdapter,
  type DesignFlowDTO,
  type DesignFrameDTO,
  type OAuthAppConfig,
  type OAuthProvider,
} from "../types.js";

/* Minimal shape of the Figma REST file document we rely on. */
export interface FigmaNode {
  id: string;
  name: string;
  type: string;
  children?: FigmaNode[];
  transitionNodeID?: string | null;
  interactions?: {
    trigger?: { type?: string };
    actions?: ({ type?: string; destinationId?: string | null } | null)[];
  }[];
  flowStartingPoints?: { nodeId: string; name: string }[];
}
export interface FigmaFile {
  version?: string;
  lastModified?: string;
  name: string;
  document: FigmaNode;
}

/** Collect every prototype link (trigger -> destination frame) inside a node subtree. */
function collectLinks(node: FigmaNode, out: { to: string; trigger?: string }[] = []) {
  if (node.transitionNodeID) out.push({ to: node.transitionNodeID });
  for (const ia of node.interactions ?? []) {
    for (const action of ia.actions ?? []) {
      if (action?.destinationId) out.push({ to: action.destinationId, trigger: ia.trigger?.type });
    }
  }
  for (const c of node.children ?? []) collectLinks(c, out);
  return out;
}

const FRAME_TYPES = new Set(["FRAME", "COMPONENT", "INSTANCE", "SECTION"]);

/** Pure: extract top-level frames from a Figma file. */
export function parseFrames(file: FigmaFile): DesignFrameDTO[] {
  const frames: DesignFrameDTO[] = [];
  for (const page of file.document.children ?? []) {
    for (const node of page.children ?? []) {
      if (FRAME_TYPES.has(node.type)) {
        frames.push({ externalId: node.id, name: node.name, pageName: page.name });
      }
    }
  }
  return frames;
}

/** Pure: build flows from the file's prototype flow starting points + links (BFS). */
export function parseFlows(file: FigmaFile): DesignFlowDTO[] {
  const flows: DesignFlowDTO[] = [];
  for (const page of file.document.children ?? []) {
    const topFrames = new Map(
      (page.children ?? []).filter((n) => FRAME_TYPES.has(n.type)).map((n) => [n.id, n] as const),
    );
    for (const start of page.flowStartingPoints ?? []) {
      if (!topFrames.has(start.nodeId)) continue;
      const visited = new Set<string>([start.nodeId]);
      const queue = [start.nodeId];
      const edges: DesignFlowDTO["edges"] = [];
      const seenEdges = new Set<string>();
      while (queue.length) {
        const id = queue.shift()!;
        const frame = topFrames.get(id);
        if (!frame) continue;
        for (const link of collectLinks(frame)) {
          if (!topFrames.has(link.to) || link.to === id) continue;
          const key = `${id}->${link.to}`;
          if (!seenEdges.has(key)) {
            seenEdges.add(key);
            edges.push({ from: id, to: link.to, trigger: link.trigger });
          }
          if (!visited.has(link.to)) {
            visited.add(link.to);
            queue.push(link.to);
          }
        }
      }
      flows.push({
        name: start.name,
        startExternalId: start.nodeId,
        frameExternalIds: [...visited],
        edges,
      });
    }
  }
  return flows;
}

/* ---------------- file keys ---------------- */

/**
 * Accepts any Figma design/prototype URL (incl. branches) or a raw file key.
 * FigJam boards and non-Figma URLs return null.
 */
export function parseFigmaFileKey(input: string): string | null {
  const s = input.trim();
  if (/^[A-Za-z0-9]{10,64}$/.test(s)) return s;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (!/(^|\.)figma\.com$/.test(url.hostname)) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const kind = parts[0];
  if (!kind || !["file", "design", "proto"].includes(kind)) return null;
  const branchAt = parts.indexOf("branch");
  const key = branchAt > 0 ? parts[branchAt + 1] : parts[1];
  return key && /^[A-Za-z0-9]+$/.test(key) ? key : null;
}

/* ---------------- HTTP ---------------- */

const FIGMA_API = "https://api.figma.com/v1";

async function figmaFetch(creds: Credentials, path: string): Promise<Response> {
  const token = creds.accessToken;
  if (!token) throw new Error("Figma accessToken missing");
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${FIGMA_API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    // Figma rate limits with 429 + Retry-After; retry once, briefly.
    if (res.status === 429 && attempt === 0) {
      const wait = Math.min(Number(res.headers.get("retry-after") ?? 2), 10);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    if (!res.ok) throw new FigmaApiError(res.status, await res.text());
    return res;
  }
}

export class FigmaApiError extends IntegrationError {
  constructor(public status: number, body: string) {
    const invalidToken = status === 401 || (status === 403 && /invalid token|expired/i.test(body));
    const kind = invalidToken ? "auth" : status === 403 || status === 404 ? "access" : status === 429 ? "rate_limit" : "unavailable";
    const userMessage = {
      auth: "Your Figma connection has expired. Reconnect Figma and try again.",
      access: "Figma says the connected account can't open this file. Check the link, and that this account has access to it.",
      rate_limit: "Figma is rate-limiting requests right now. Try again in a minute.",
      unavailable: "Figma didn't respond properly. Try again in a minute.",
    }[kind];
    super("figma", kind, userMessage, `HTTP ${status}: ${body.slice(0, 300)}`);
  }
}

/* ---------------- OAuth ---------------- */

/** Minimum Loupe needs: who connected (/me) and file contents + images (/files, /images). */
export const FIGMA_DEFAULT_SCOPES = ["current_user:read", "file_content:read"];

function basicAuth(app: OAuthAppConfig) {
  return `Basic ${Buffer.from(`${app.clientId}:${app.clientSecret}`).toString("base64")}`;
}

function expiresAt(expiresIn?: number) {
  return expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : undefined;
}

export const figmaOAuth: OAuthProvider = {
  authorizeUrl(app, state) {
    const q = new URLSearchParams({
      client_id: app.clientId,
      redirect_uri: app.redirectUri,
      scope: (app.scopes?.length ? app.scopes : FIGMA_DEFAULT_SCOPES).join(","),
      state,
      response_type: "code",
    });
    return `https://www.figma.com/oauth?${q}`;
  },
  async exchangeCode(app, code) {
    const res = await fetch(`${FIGMA_API}/oauth/token`, {
      method: "POST",
      headers: { Authorization: basicAuth(app), "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ redirect_uri: app.redirectUri, code, grant_type: "authorization_code" }),
    });
    if (!res.ok) throw new FigmaApiError(res.status, await res.text());
    const t = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
    const me = await figmaFetch({ accessToken: t.access_token }, "/me")
      .then((r) => r.json() as Promise<{ id: string; handle?: string; email?: string }>)
      .catch(() => undefined);
    return {
      accessToken: t.access_token,
      refreshToken: t.refresh_token,
      expiresAt: expiresAt(t.expires_in),
      accountId: me?.id,
      accountName: me?.handle ?? me?.email,
    };
  },
  async refresh(app, refreshToken) {
    const res = await fetch(`${FIGMA_API}/oauth/refresh`, {
      method: "POST",
      headers: { Authorization: basicAuth(app), "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ refresh_token: refreshToken }),
    });
    if (!res.ok) throw new FigmaApiError(res.status, await res.text());
    const t = (await res.json()) as { access_token: string; expires_in?: number };
    return { accessToken: t.access_token, refreshToken, expiresAt: expiresAt(t.expires_in) };
  },
};

/* ---------------- adapter ---------------- */

export const figmaAdapter: DesignAdapter = {
  meta: {
    id: "figma",
    name: "Figma",
    kind: "design",
    capabilities: ["design"],
    auth: "oauth",
  },
  oauth: figmaOAuth,
  parseFileKey: parseFigmaFileKey,

  async testConnection(creds) {
    try {
      await figmaFetch(creds, "/me");
      return { ok: true };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  },

  async getSnapshot(creds, fileKey) {
    const file = (await (await figmaFetch(creds, `/files/${encodeURIComponent(fileKey)}`)).json()) as FigmaFile;
    return {
      name: file.name,
      version: file.version ?? "unknown",
      lastModified: file.lastModified,
      frames: parseFrames(file),
      flows: parseFlows(file),
    };
  },

  async getThumbnails(creds, fileKey, externalIds) {
    const out: Record<string, string> = {};
    for (let i = 0; i < externalIds.length; i += 50) {
      const ids = externalIds.slice(i, i + 50).join(",");
      const res = await figmaFetch(
        creds,
        `/images/${encodeURIComponent(fileKey)}?ids=${encodeURIComponent(ids)}&format=png&scale=0.5`,
      );
      const body = (await res.json()) as { images?: Record<string, string | null> };
      for (const [id, url] of Object.entries(body.images ?? {})) if (url) out[id] = url;
    }
    return out;
  },
};
