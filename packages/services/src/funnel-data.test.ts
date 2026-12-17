import { describe, expect, it } from "vitest";
import {
  buildFunnel,
  expandRateColumns,
  metricValue,
  monthAnchor,
  sheetMetrics,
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

describe("rate sheets", () => {
  // A starting count and step-to-step rates, one row per month (a real export, rounded).
  const CSV = `Month of signup_at,version_flag,Signup ,PC,PCA,RC,OC,Reg Done / Signups,Unlocks / Reg Done,Applied / Unlocks,Bank Acc / Applied,Selfie / Bank,KYC Upload/Selfie,PR1/KYC Upload,PR2/PR1,KYC Complete/PR2,Risk Approved / KYC Complete,Approved / Risk Approved,Emandate Req / Approved,Emandate Done / Emandate Req,KFS / Approved,Agreement Signed/KFS,Disbursed /Agreement Signed,Unlock ATS,Disbursed ATS,PF %,Experian / Reg Done,Redirected To App,Redirected Unlock ATS,Redirected Disbursed ATS
January 2026,OTHER,162080,0.3456,0.1243,0.1303,0.0162,0.6788,0.1527,0.3595,0.8972,0.9367,0.9511,0.9638,0.9714,0.9281,0.8942,0.9568,0.8362,0.7574,0.8392,0.9934,0.8712,24557.4507,17856.5714,0.0678,0.8099,8457,16577.8409,16003.4965
February 2026,OTHER,208811,0.26,0.0925,0.1643,0.0152,0.5751,0.1871,0.3557,0.8611,0.926,0.9406,0.9597,0.9693,0.9045,0.9082,0.9707,0.8749,0.7439,0.8144,0.9956,0.8738,27766.6934,20344.1047,0.0538,0.841,12032,14052.381,13588.9571`;

  it("turns step-to-step rates into counts per step", () => {
    const rows = expandRateColumns(parseCsv(CSV));
    const headers = Object.keys(rows[0]!);
    expect(headers).toEqual([
      "Month of signup_at",
      "version_flag",
      "Signup",
      "Reg Done",
      "Unlocks",
      "Applied",
      "Bank Acc",
      "Selfie",
      "KYC Upload",
      "PR1",
      "PR2",
      "KYC Complete",
      "Risk Approved",
      "Approved",
      "Emandate Req",
      "Emandate Done",
      "KFS",
      "Agreement Signed",
      "Disbursed",
      "Experian",
      "Redirected To App",
    ]);
    const jan = rows[0]!;
    expect(jan["Signup"]).toBe("162080");
    expect(jan["Reg Done"]).toBe(String(Math.round(162080 * 0.6788)));
    expect(jan["Unlocks"]).toBe(String(Math.round(162080 * 0.6788 * 0.1527)));
    // "Selfie / Bank" divides by "Bank Acc"; "KFS / Approved" branches off "Approved".
    expect(+jan["Selfie"]!).toBeCloseTo(162080 * 0.6788 * 0.1527 * 0.3595 * 0.8972 * 0.9367, -1);
    expect(+jan["KFS"]!).toBeCloseTo(+jan["Approved"]! * 0.8392, -1);
    expect(+jan["Experian"]!).toBeCloseTo(+jan["Reg Done"]! * 0.8099, -1);
    // Shares, averages and percentages that aren't steps are left out.
    for (const h of ["PC", "PCA", "Unlock ATS", "PF %", "Reg Done / Signups"]) expect(headers).not.toContain(h);
  });

  it("keeps ticket sizes, fees and side ratios as the flow's other numbers", () => {
    const raw = parseCsv(CSV);
    const rows = expandRateColumns(raw);
    const labels = Object.keys(rows[0]!).filter((h) => !["Month of signup_at", "version_flag"].includes(h));
    const defs = sheetMetrics(raw, labels, ["Month of signup_at", "version_flag"]);
    const by = Object.fromEntries(defs.map((d) => [d.name, d]));
    expect(by["Unlock ATS"]).toMatchObject({ unit: "money", attach: "Unlocks" });
    expect(by["Disbursed ATS"]).toMatchObject({ unit: "money", attach: "Disbursed" });
    expect(by["PF %"]).toMatchObject({ unit: "percent", attach: null });
    expect(by["Experian / Reg Done"]).toMatchObject({ unit: "percent", attach: "Reg Done" });
    expect(by["Redirected To App"]).toMatchObject({ unit: "number", attach: null });
    expect(by["Redirected Unlock ATS"]).toMatchObject({ unit: "money", attach: null });
    // Steps of the funnel are not metrics.
    for (const h of ["Signup", "Reg Done / Signups", "Unlocks / Reg Done", "Disbursed /Agreement Signed"]) expect(by[h]).toBeUndefined();
    expect(metricValue(raw[0]!["PF %"], "percent", "PF %", raw)).toBeCloseTo(0.0678);
    expect(metricValue("5.9", "percent", "Fee", [{ Fee: "5.9" }])).toBeCloseTo(0.059);
  });

  it("guesses a monthly, one-column-per-step mapping", () => {
    const rows = expandRateColumns(parseCsv(CSV));
    const m = guessMapping(Object.keys(rows[0]!), rows);
    expect(m).toMatchObject({ format: "wide", date: "Month of signup_at", segment: null });
    expect(m.format === "wide" && m.steps.slice(0, 3)).toEqual(["Signup", "Reg Done", "Unlocks"]);
    const { points } = collectPoints(rows, m);
    expect(points.find((p) => p.label === "Signup" && p.day === "2026-02-01")?.users).toBe(208811);
  });

  it("splits by a flag column when it has several values", () => {
    const rows = expandRateColumns(parseCsv(CSV.replace("February 2026,OTHER", "January 2026,NEW")));
    expect(guessMapping(Object.keys(rows[0]!), rows)).toMatchObject({ format: "wide", segment: "version_flag" });
  });

  it("leaves sheets of counts alone", () => {
    const rows = parseCsv("Date,Apply,OTP\n2026-01-01,100,80\n");
    expect(expandRateColumns(rows)).toBe(rows);
  });

  it("matches short forms of step names", () => {
    const screens = ["Signups", "Registration done", "Bank account", "Selfie", "PR 1"].map((name, i) => ({ id: `s${i}`, name }));
    expect(matchLabels(["Signup", "Reg Done", "Bank Acc", "Selfie", "Disbursed"], screens)).toEqual({
      Signup: "s0",
      "Reg Done": "s1",
      "Bank Acc": "s2",
      Selfie: "s3",
      Disbursed: null,
    });
  });

  it("reads percentages written with %", () => {
    const rows = expandRateColumns(parseCsv("Month,Visits,Signup / Visits,Paid / Signup\nJan 2026,1000,40%,25%\n"));
    expect(rows[0]).toEqual({ Month: "Jan 2026", Visits: "1000", Signup: "400", Paid: "100" });
  });

  it("leaves the month still filling up out of the default period", () => {
    const months = ["2026-10-01", "2026-11-01", "2026-12-01"];
    expect(monthAnchor(months, "2026-12-17")).toEqual({ anchor: "2026-11-01", partial: "2026-12-01", picked: false });
    expect(monthAnchor(months, "2027-01-02")).toEqual({ anchor: "2026-12-01", partial: null, picked: false });
    expect(monthAnchor(months, "2026-12-17", "2026-12")).toEqual({ anchor: "2026-12-01", partial: "2026-12-01", picked: true });
    expect(monthAnchor(["2026-12-01"], "2026-12-17").anchor).toBe("2026-12-01");
  });
});
