import { describe, expect, it, vi } from "vitest";
import { IntegrationError } from "../types.js";
import { FigmaApiError, figmaAdapter, figmaOAuth, parseFigmaFileKey, parseFlows, parseFrames, readingOrder, type FigmaFile, type FigmaNode } from "./figma.js";

const file: FigmaFile = {
  name: "Checkout",
  document: {
    id: "0:0",
    name: "Document",
    type: "DOCUMENT",
    children: [
      {
        id: "0:1",
        name: "Flows",
        type: "CANVAS",
        flowStartingPoints: [{ nodeId: "1:1", name: "Checkout flow" }],
        children: [
          {
            id: "1:1",
            name: "Cart",
            type: "FRAME",
            children: [
              {
                id: "1:10",
                name: "CTA",
                type: "INSTANCE",
                interactions: [
                  { trigger: { type: "ON_CLICK" }, actions: [{ type: "NODE", destinationId: "1:2" }] },
                ],
              },
            ],
          },
          { id: "1:2", name: "Address", type: "FRAME", transitionNodeID: "1:3" },
          {
            id: "1:3",
            name: "Payment",
            type: "FRAME",
            interactions: [{ actions: [{ type: "NODE", destinationId: "1:2" }, null] }],
          },
          { id: "1:9", name: "Unlinked", type: "FRAME" },
        ],
      },
    ],
  },
};

describe("figma parser", () => {
  it("extracts frames placed on the canvas", () => {
    expect(parseFrames(file).map((f) => f.name)).toEqual(["Cart", "Address", "Payment", "Unlinked"]);
  });

  it("finds screens inside sections and groups, not parts of screens", () => {
    const nested: FigmaFile = {
      name: "KYC",
      document: {
        id: "0:0",
        name: "Document",
        type: "DOCUMENT",
        children: [
          {
            id: "0:1",
            name: "Screens",
            type: "CANVAS",
            flowStartingPoints: [{ nodeId: "2:1", name: "KYC" }],
            children: [
              {
                id: "5:0",
                name: "Onboarding",
                type: "SECTION",
                children: [
                  { id: "2:1", name: "PAN", type: "FRAME", transitionNodeID: "2:2", children: [{ id: "2:9", name: "Card", type: "FRAME" }] },
                  { id: "6:0", name: "Errors", type: "SECTION", children: [{ id: "2:3", name: "PAN invalid", type: "FRAME" }] },
                ],
              },
              { id: "7:0", name: "Group 1", type: "GROUP", children: [{ id: "2:2", name: "Selfie", type: "COMPONENT" }] },
              { id: "8:0", name: "Arrow", type: "VECTOR" },
            ],
          },
        ],
      },
    };
    expect(parseFrames(nested)).toEqual([
      { externalId: "2:1", name: "PAN", pageName: "Screens / Onboarding" },
      { externalId: "2:3", name: "PAN invalid", pageName: "Screens / Onboarding / Errors" },
      { externalId: "2:2", name: "Selfie", pageName: "Screens" },
    ]);
    expect(parseFlows(nested)[0]?.frameExternalIds).toEqual(["2:1", "2:2"]);
  });

  it("orders screens like the canvas: rows top to bottom, left to right", () => {
    const at = (id: string, x: number, y: number, height = 800): FigmaNode => ({ id, name: id, type: "FRAME", absoluteBoundingBox: { x, y, width: 360, height } });
    const page: FigmaFile = {
      name: "Loan",
      document: {
        id: "0:0",
        name: "Document",
        type: "DOCUMENT",
        children: [
          {
            id: "0:1",
            name: "Android",
            type: "CANVAS",
            children: [
              {
                id: "9:0",
                name: "Signup to Disbursal",
                type: "SECTION",
                absoluteBoundingBox: { x: 0, y: 0, width: 5000, height: 3000 },
                // Layer order is not canvas order; a tall screen and one a few px lower share the row.
                children: [at("C", 900, 0, 1600), at("A", 100, 4), at("next-row", 50, 2000), at("B", 500, 0, 1400)],
              },
            ],
          },
        ],
      },
    };
    expect(parseFrames(page).map((f) => f.externalId)).toEqual(["A", "B", "C", "next-row"]);
  });

  it("keeps a row together when screens are centred or bottom-aligned", () => {
    const at = (id: string, x: number, y: number, height: number): FigmaNode => ({ id, name: id, type: "FRAME", absoluteBoundingBox: { x, y, width: 360, height } });
    const centred = [at("1", 0, 600, 800), at("2", 400, 0, 2000), at("3", 800, 600, 800), at("4", 1200, 300, 1400), at("5", 1600, 600, 800)];
    const bottom = [at("1", 0, 1200, 800), at("2", 400, 0, 2000), at("3", 800, 1200, 800)];
    expect(readingOrder(centred.reverse()).map((n) => n.id)).toEqual(["1", "2", "3", "4", "5"]);
    expect(readingOrder(bottom).map((n) => n.id)).toEqual(["1", "2", "3"]);
  });

  it("builds a flow graph from starting points", () => {
    const [flow] = parseFlows(file);
    expect(flow?.name).toBe("Checkout flow");
    expect(flow?.frameExternalIds).toEqual(["1:1", "1:2", "1:3"]);
    expect(flow?.edges).toEqual([
      { from: "1:1", to: "1:2", trigger: "ON_CLICK" },
      { from: "1:2", to: "1:3", trigger: undefined },
      { from: "1:3", to: "1:2", trigger: undefined },
    ]);
  });
});

describe("parseFigmaFileKey", () => {
  it.each([
    ["https://www.figma.com/design/AbC123xyz456/Checkout?node-id=1-2", "AbC123xyz456"],
    ["https://www.figma.com/file/AbC123xyz456/Checkout", "AbC123xyz456"],
    ["https://figma.com/proto/AbC123xyz456/Checkout?starting-point=1", "AbC123xyz456"],
    ["https://www.figma.com/design/AbC123xyz456/branch/BrAnCh987654/Checkout", "BrAnCh987654"],
    ["  AbC123xyz456  ", "AbC123xyz456"],
  ])("parses %s", (input, key) => {
    expect(parseFigmaFileKey(input)).toBe(key);
  });

  it.each([
    "https://www.figma.com/board/AbC123xyz456/Jam",
    "https://evil.com/design/AbC123xyz456/x",
    "https://notfigma.com/design/AbC123xyz456/x",
    "not a url",
    "",
  ])("rejects %s", (input) => {
    expect(parseFigmaFileKey(input)).toBeNull();
  });
});

describe("figmaOAuth.authorizeUrl", () => {
  it("builds the consent URL", () => {
    const url = new URL(
      figmaOAuth.authorizeUrl({ clientId: "cid", clientSecret: "x", redirectUri: "https://api/cb" }, "st"),
    );
    expect(url.origin + url.pathname).toBe("https://www.figma.com/oauth");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "cid",
      redirect_uri: "https://api/cb",
      state: "st",
      response_type: "code",
      scope: "current_user:read,file_content:read",
    });
  });

  it("uses configured scopes when given", () => {
    const url = new URL(
      figmaOAuth.authorizeUrl({ clientId: "c", clientSecret: "s", redirectUri: "https://cb", scopes: ["file_content:read"] }, "st"),
    );
    expect(url.searchParams.get("scope")).toBe("file_content:read");
  });
});

describe("FigmaApiError", () => {
  it.each([
    [401, "", "auth"],
    [403, '{"status":403,"err":"Invalid token"}', "auth"],
    [403, '{"status":403,"err":"Forbidden"}', "access"],
    [404, "Not found", "access"],
    [429, "", "rate_limit"],
    [500, "", "unavailable"],
  ])("classifies %i %s as %s", (status, body, kind) => {
    const e = new FigmaApiError(status, body);
    expect(e).toBeInstanceOf(IntegrationError);
    expect(e.kind).toBe(kind);
    expect(e.userMessage).not.toContain("HTTP");
  });

  it("says how long Figma asked to wait", () => {
    expect(new FigmaApiError(429, "", 30).userMessage).toContain("in a minute");
    expect(new FigmaApiError(429, "", 2 * 3600).userMessage).toContain("about 2 hours");
    expect(new FigmaApiError(429, "", 4 * 86400).userMessage).toContain("about 4 days");
  });
});

describe("figma requests under a rate limit", () => {
  const creds = { accessToken: "tok" };
  const respond = (status: number, headers: Record<string, string> = {}, body = "{}") => new Response(body, { status, headers });

  it("doesn't retry when Figma asks for a long wait, and reports it", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => (calls++, respond(429, { "retry-after": "3600" })));
    const err = await figmaAdapter.getSnapshot(creds, "KEY").catch((e) => e);
    vi.unstubAllGlobals();
    expect(calls).toBe(1);
    expect(err.kind).toBe("rate_limit");
    expect(err.userMessage).toContain("about 60 minutes");
  });

  it("stops asking for pictures once rate-limited, keeping the ones it got", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (u: string) => {
      urls.push(u);
      return urls.length === 1 ? respond(200, {}, JSON.stringify({ images: { "1:1": "https://img/1" } })) : respond(429, { "retry-after": "600" });
    });
    const ids = Array.from({ length: 120 }, (_, i) => `1:${i + 1}`);
    const thumbs = await figmaAdapter.getThumbnails(creds, "KEY", ids);
    vi.unstubAllGlobals();
    expect(thumbs).toEqual({ "1:1": "https://img/1" });
    expect(urls).toHaveLength(2);
  });
});
