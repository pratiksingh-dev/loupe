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
  absoluteBoundingBox?: { x: number; y: number; width: number; height: number } | null;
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

const SCREEN_TYPES = new Set(["FRAME", "COMPONENT", "COMPONENT_SET", "INSTANCE"]);
/** Containers designers group screens in; their own children can be screens. */
const CONTAINER_TYPES = new Set(["SECTION", "GROUP"]);

/**
 * Reading order on the canvas: rows top to bottom, left to right within a row. A frame is in
 * the current row when it starts above the bottom of every frame already in it, so screens of
 * different heights share a row whether they're aligned at the top, middle or bottom.
 * Frames without a position keep their layer order at the end.
 */
export function readingOrder(nodes: FigmaNode[]): FigmaNode[] {
  const placed = nodes.filter((n) => n.absoluteBoundingBox);
  const rest = nodes.filter((n) => !n.absoluteBoundingBox);
  const box = (n: FigmaNode) => n.absoluteBoundingBox!;
  const byTop = [...placed].sort((a, b) => box(a).y - box(b).y || box(a).x - box(b).x);
  const rows: FigmaNode[][] = [];
  let rowBottom = -Infinity;
  for (const n of byTop) {
    const b = box(n);
    const row = rows[rows.length - 1];
    if (row && b.y < rowBottom) {
      row.push(n);
      rowBottom = Math.min(rowBottom, b.y + Math.max(b.height, 1));
    } else {
      rows.push([n]);
      rowBottom = b.y + Math.max(b.height, 1);
    }
  }
  return [...rows.flatMap((r) => r.sort((a, b) => box(a).x - box(b).x)), ...rest];
}

/**
 * Every screen on a page: frames placed on the canvas, plus frames inside sections and groups
 * (at any depth). Screens nested in other frames are parts of a screen, not screens.
 */
function pageScreens(page: FigmaNode): { node: FigmaNode; pageName: string }[] {
  const out: { node: FigmaNode; pageName: string }[] = [];
  const walk = (nodes: FigmaNode[] | undefined, trail: string[]) => {
    for (const n of readingOrder(nodes ?? [])) {
      if (SCREEN_TYPES.has(n.type)) out.push({ node: n, pageName: trail.join(" / ") });
      else if (CONTAINER_TYPES.has(n.type)) walk(n.children, n.type === "SECTION" ? [...trail, n.name] : trail);
    }
  };
  walk(page.children, [page.name]);
  return out;
}

/** Pure: extract every screen of a Figma file in reading order (page / section path as pageName). */
export function parseFrames(file: FigmaFile): DesignFrameDTO[] {
  return (file.document.children ?? []).flatMap((page) =>
    pageScreens(page).map(({ node, pageName }) => ({ externalId: node.id, name: node.name, pageName })),
  );
}

/** Pure: build flows from the file's prototype flow starting points + links (BFS). */
export function parseFlows(file: FigmaFile): DesignFlowDTO[] {
  const flows: DesignFlowDTO[] = [];
  for (const page of file.document.children ?? []) {
    const topFrames = new Map(pageScreens(page).map(({ node }) => [node.id, node] as const));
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
    // Figma rate limits with 429 + Retry-After (seconds). Wait and retry once only when the wait
    // is short; a longer wait is reported, since retrying sooner just uses up more of the limit.
    const retryAfter = Number(res.headers.get("retry-after"));
    if (res.status === 429 && attempt === 0 && (!Number.isFinite(retryAfter) || retryAfter <= 10)) {
      await new Promise((r) => setTimeout(r, (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 2) * 1000));
      continue;
    }
    if (!res.ok) throw new FigmaApiError(res.status, await res.text(), Number.isFinite(retryAfter) ? retryAfter : null);
    return res;
  }
}

/** "about 3 minutes", "about 2 hours", "about 4 days". */
export function waitText(seconds: number) {
  const m = Math.ceil(seconds / 60);
  if (m < 2) return "a minute";
  if (m < 90) return `about ${m} minutes`;
  const h = Math.round(m / 60);
  if (h < 36) return `about ${h} hours`;
  return `about ${Math.round(h / 24)} days`;
}

export class FigmaApiError extends IntegrationError {
  constructor(public status: number, body: string, public retryAfter: number | null = null) {
    const invalidToken = status === 401 || (status === 403 && /invalid token|expired/i.test(body));
    const kind = invalidToken ? "auth" : status === 403 || status === 404 ? "access" : status === 429 ? "rate_limit" : "unavailable";
    const userMessage = {
      auth: "Your Figma connection has expired. Reconnect Figma and try again.",
      access: "Figma says the connected account can't open this file. Check the link, and that this account has access to it.",
      rate_limit:
        retryAfter && retryAfter > 90
          ? `Figma has paused requests from this Figma account for ${waitText(retryAfter)}. Its API allows only so many file reads per period, depending on the Figma plan and seat. Try again after that.`
          : "Figma is rate-limiting requests right now. Try again in a minute.",
      unavailable: "Figma didn't respond properly. Try again in a minute.",
    }[kind];
    super("figma", kind, userMessage, `HTTP ${status}${retryAfter !== null ? ` retry-after ${retryAfter}s` : ""}: ${body.slice(0, 300)}`);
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
      let res: Response;
      try {
        res = await figmaFetch(creds, `/images/${encodeURIComponent(fileKey)}?ids=${encodeURIComponent(ids)}&format=png&scale=0.5`);
      } catch (e) {
        // Pictures are extra: keep what we have rather than spend more of the rate limit.
        if (Object.keys(out).length) return out;
        throw e;
      }
      const body = (await res.json()) as { images?: Record<string, string | null> };
      for (const [id, url] of Object.entries(body.images ?? {})) if (url) out[id] = url;
    }
    return out;
  },
};
