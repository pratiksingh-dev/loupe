import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";

describe("api", () => {
  it("reports health without a database", async () => {
    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "ok", db: "not_configured" });
  });

  it("lists registered adapters", async () => {
    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/v1/adapters" });
    const ids = res.json().adapters.map((a: { id: string }) => a.id);
    expect(ids).toEqual(["figma", "amplitude"]);
  });
});
