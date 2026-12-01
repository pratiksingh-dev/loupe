import type { Credentials, DesignAdapter, DesignFlowDTO, DesignFrameDTO } from "../types.js";

const FIGMA_API = "https://api.figma.com/v1";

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

async function fetchFile(creds: Credentials, fileKey: string): Promise<FigmaFile> {
  const token = creds.accessToken;
  if (!token) throw new Error("Figma accessToken missing");
  const res = await fetch(`${FIGMA_API}/files/${encodeURIComponent(fileKey)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Figma API ${res.status}: ${await res.text()}`);
  return (await res.json()) as FigmaFile;
}

export const figmaAdapter: DesignAdapter = {
  meta: {
    id: "figma",
    name: "Figma",
    kind: "design",
    capabilities: ["design"],
    auth: "oauth",
  },
  async testConnection(creds) {
    const res = await fetch(`${FIGMA_API}/me`, {
      headers: { Authorization: `Bearer ${creds.accessToken ?? ""}` },
    });
    return { ok: res.ok, message: res.ok ? undefined : `Figma responded ${res.status}` };
  },
  async getFrames(creds, fileKey) {
    return parseFrames(await fetchFile(creds, fileKey));
  },
  async getFlows(creds, fileKey) {
    return parseFlows(await fetchFile(creds, fileKey));
  },
};
