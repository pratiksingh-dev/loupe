import { describe, expect, it } from "vitest";
import {
  buildFunnel,
  collectPoints,
  dailyTrend,
  dailyValues,
  guessMapping,
  markOutliers,
  matchLabels,
  nameKey,
  orderedLabels,
  parseCsv,
  parseDay,
  parseNum,
  suggestStep,
  totalsBetween,
  type MetricRow,
} from "./funnel-data.js";
import { findMentions } from "./collab.js";

describe("CSV and values", () => {
  it("parses quoted fields and detects tab / semicolon separators", () => {
    expect(parseCsv('Step,Users\n"Cart, main",1\r\n"say ""hi""",2\n')).toEqual([
      { Step: "Cart, main", Users: "1" },
      { Step: 'say "hi"', Users: "2" },
    ]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([{ a: "1", b: "2" }]);
    expect(parseCsv("﻿a;b\n1;2")).toEqual([{ a: "1", b: "2" }]);
    expect(parseCsv("")).toEqual([]);
  });

  it("reads dates in the common formats", () => {
    expect(parseDay("2026-12-01")).toBe("2026-12-01");
    expect(parseDay("13/12/2026")).toBe("2026-12-13"); // day first, unambiguous
    expect(parseDay("12/13/2026")).toBe("2026-12-13"); // month first, unambiguous
    expect(parseDay("01/02/2026", "dmy")).toBe("2026-02-01");
    expect(parseDay("1 December 2026")).toBe("2026-12-01");
    expect(parseDay("December 1, 2026")).toBe("2026-12-01");
    expect(parseDay("soon")).toBeNull();
    expect(parseNum("1,204")).toBe(1204);
    expect(parseNum("")).toBeNaN();
  });
});

describe("column mapping", () => {
  it("recognises Tableau's long Measure Names / Measure Values export", () => {
    const rows = parseCsv("Day,Platform,Measure Names,Measure Values\n2026-12-01,Android,Cart,100\n2026-12-01,Android,Address,60");
    expect(guessMapping(Object.keys(rows[0]!), rows)).toEqual({
      format: "long",
      step: "Measure Names",
      value: "Measure Values",
      date: "Day",
      platform: "Platform",
      segment: null,
      variant: null,
    });
  });

  it("recognises one column per step, with a segment column", () => {
    const rows = parseCsv("Date,Employment type,Cart,Address,Payment\n2026-12-01,Student,100,50,20");
    expect(guessMapping(Object.keys(rows[0]!), rows)).toEqual({
      format: "wide",
      steps: ["Cart", "Address", "Payment"],
      date: "Date",
      platform: null,
      segment: "Employment type",
      variant: null,
    });
  });

  it("collects points, preferring per-platform rows over totals", () => {
    const rows = parseCsv(
      "Day,Platform,Step,Users\n2026-12-01,Android,Cart,70\n2026-12-01,iOS,Cart,30\n2026-12-01,All,Cart,100\n2026-12-01,All,Address,55\nbad,All,Cart,1",
    );
    const m = guessMapping(Object.keys(rows[0]!), rows);
    const { points, badDates } = collectPoints(rows, m);
    expect(badDates).toEqual(["bad"]);
    expect(points.filter((p) => p.label === "Cart").map((p) => `${p.platform}:${p.users}`).sort()).toEqual(["android:70", "ios:30"]);
    expect(points.find((p) => p.label === "Address")).toMatchObject({ platform: "all", users: 55 });
    expect(orderedLabels(points, m)).toEqual(["Cart", "Address"]);
  });

  it("matches step labels to screens by loose name", () => {
    expect(nameKey("2. DeliverySlot")).toBe("delivery slot");
    expect(matchLabels(["delivery-slot", "Cart", "Nope"], [{ id: "a", name: "Delivery slot" }, { id: "b", name: "cart" }])).toEqual({
      "delivery-slot": "a",
      Cart: "b",
      Nope: null,
    });
  });
});

describe("funnels", () => {
  const row = (surfaceId: string, platform: string, day: string, users: number, segment = ""): MetricRow => ({ surfaceId, platform, day, users, segment });

  it("uses the everyone row when present, else sums segments; or one segment", () => {
    const rows = [row("s", "web", "d1", 10, "A"), row("s", "web", "d1", 5, "B"), row("t", "web", "d1", 99, ""), row("t", "web", "d1", 3, "A")];
    const everyone = dailyValues(rows, null);
    expect(everyone.find((r) => r.surfaceId === "s")!.users).toBe(15);
    expect(everyone.find((r) => r.surfaceId === "t")!.users).toBe(99);
    expect(dailyValues(rows, "A").map((r) => r.users).sort()).toEqual([10, 3].sort());
  });

  it("builds a funnel with drop-off, skipping steps without numbers", () => {
    const daily = [row("a", "android", "d1", 100), row("a", "ios", "d1", 100), row("b", "android", "d1", 80), row("b", "ios", "d1", 40), row("c", "android", "d1", 60), row("c", "ios", "d1", 30)];
    const totals = totalsBetween(daily, "d1", "d1");
    const steps = [
      { key: "1", surfaceId: "a" },
      { key: "x", surfaceId: null },
      { key: "2", surfaceId: "b" },
      { key: "3", surfaceId: "c" },
    ];
    const all = buildFunnel(steps, totals, "all");
    expect(all.steps.map((s) => s.users)).toEqual([200, null, 120, 90]);
    expect(all.steps.map((s) => s.dropFromPrev)).toEqual([null, null, 40, 25]);
    expect(all.steps.map((s) => s.leave)).toEqual([40, null, 25, null]);
    expect(all.conversion).toBe(45);
    const ios = buildFunnel(steps, totals, "ios");
    expect(markOutliers(all, [buildFunnel(steps, totals, "android"), ios])).toEqual([{ platform: "ios", key: "1", drop: 60, allDrop: 40 }]);
  });

  it("computes the daily trend between the first and last step", () => {
    const daily = [row("a", "web", "d1", 100), row("c", "web", "d1", 25), row("a", "web", "d2", 50), row("c", "web", "d2", 25)];
    expect(dailyTrend(daily, "a", "c", "all", "d1", "d2").map((t) => t.conversion)).toEqual([25, 50]);
  });
});

describe("matching words", () => {
  it("suggests the step a research note is about", () => {
    const steps = [
      { id: "otp", names: ["Verify OTP"] },
      { id: "slot", names: ["Delivery slot"] },
      { id: "pay", names: ["Payment"] },
    ];
    expect(suggestStep("Nobody could find a delivery slot that suited them", steps)).toMatchObject({ id: "slot" });
    expect(suggestStep("Paying with UPI failed twice", steps)).toMatchObject({ id: "pay", matched: ["paying"] });
    expect(suggestStep("Lovely colours", steps)).toBeNull();
  });

  it("finds @mentions by full name, first name or email, not inside emails", () => {
    const members = [
      { userId: "u1", name: "Ada Lovelace", email: "ada@x.dev" },
      { userId: "u2", name: "Grace Hopper", email: "gh@x.dev" },
      { userId: "u3", name: "Adam Smith", email: "adam@x.dev" },
    ];
    expect(findMentions("@Ada Lovelace and @gh, look", members).sort()).toEqual(["u1", "u2"]);
    expect(findMentions("@adam please", members)).toEqual(["u3"]);
    expect(findMentions("mail me at ada@x.dev", members)).toEqual([]);
  });
});
