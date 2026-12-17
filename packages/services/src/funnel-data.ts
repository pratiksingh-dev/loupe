/**
 * Pure functions for funnel numbers: reading CSV exports (Tableau or anything else),
 * guessing which columns hold what, and turning daily numbers into funnels and trends.
 * No database access, so they're easy to test.
 */

/* ---------------- CSV ---------------- */

/**
 * RFC 4180-ish CSV parser: quoted fields, escaped quotes, CRLF. The separator (comma, tab or
 * semicolon, as in Tableau and Excel exports) is read from the first line. Header names are trimmed.
 */
export function parseCsv(input: string): Record<string, string>[] {
  input = input.replace(/^﻿/, "");
  const firstEnd = input.search(/\r|\n/);
  const first = firstEnd === -1 ? input : input.slice(0, firstEnd);
  const count = (ch: string) => first.split(ch).length - 1;
  const sep = [",", "\t", ";"].sort((a, b) => count(b) - count(a))[0]!;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQ = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i]!;
    if (inQ) {
      if (c === '"' && input[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') inQ = false;
      else field += c;
    } else if (c === '"') inQ = true;
    else if (c === sep) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && input[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  const [head, ...body] = rows;
  if (!head) return [];
  const keys = head.map((h, i) => h.trim() || `Column ${i + 1}`);
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? "").trim()])));
}

/** Rows → CSV text (the inverse of parseCsv), with the given column order. */
export function toCsv(headers: string[], rows: Record<string, string>[]): string {
  const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [headers.map(cell).join(","), ...rows.map((r) => headers.map((h) => cell(r[h] ?? "")).join(","))].join("\n");
}

/* ---------------- Values ---------------- */

export type DateFormat = "auto" | "dmy" | "mdy";

/** Platform names as people write them → android | ios | web | all | (as written). */
export function normPlatform(v: string | undefined | null): string {
  const s = (v ?? "").trim().toLowerCase();
  if (!s || s === "all" || s === "total" || s === "(all)") return "all";
  if (/android/.test(s)) return "android";
  if (/ios|iphone|ipad|apple/.test(s)) return "ios";
  if (/web|desktop|mweb|browser/.test(s)) return "web";
  return s;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function iso(y: number, mo: number, d: number) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** A date as YYYY-MM-DD, from 2026-12-01, 01/12/2026, 12/1/26, "1 December 2026" or "December 1, 2026". */
export function parseDay(v: string, fmt: DateFormat = "auto"): string | null {
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return iso(+m[1]!, +m[2]!, +m[3]!);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    const a = +m[1]!;
    const b = +m[2]!;
    const y = m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!;
    const dmy = fmt === "dmy" || (fmt === "auto" && a > 12);
    if (!dmy && fmt === "auto" && b > 12) return iso(y, a, b);
    return dmy ? iso(y, b, a) : iso(y, a, b);
  }
  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*,?\s+(\d{4})/);
  if (m && MONTHS.includes(m[2]!.toLowerCase())) return iso(+m[3]!, MONTHS.indexOf(m[2]!.toLowerCase()) + 1, +m[1]!);
  m = s.match(/^([A-Za-z]{3})[a-z]*\s+(\d{1,2}),?\s+(\d{4})/);
  if (m && MONTHS.includes(m[1]!.toLowerCase())) return iso(+m[3]!, MONTHS.indexOf(m[1]!.toLowerCase()) + 1, +m[2]!);
  return parseMonth(s);
}

/**
 * A month on its own ("Jan 2026", "January-26", "Jan'26", "2026-01", "01/2026", "Nov 2026 data")
 * → its first day. Monthly sheets name their tabs like this.
 */
export function parseMonth(v: string): string | null {
  const s = v.trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})$/);
  if (m) return iso(+m[1]!, +m[2]!, 1);
  m = s.match(/^(\d{1,2})[-/.](\d{4})$/);
  if (m) return iso(+m[2]!, +m[1]!, 1);
  // Two-digit years only after ' or - ("Jan'26", "Jan-26"): "Jan 26" could be a day.
  m = s.match(/\b([A-Za-z]{3,9})\.?(?:[\s,_-]*(\d{4})|\s*['’-](\d{2}))\b/);
  if (m) {
    const mo = MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase());
    const full = m[1]!.toLowerCase();
    // "Sept" and full names are fine; reject words that only start like a month ("Market 2026").
    const ok = mo >= 0 && (full.length === 3 || MONTH_NAMES[mo]!.startsWith(full) || full === "sept");
    if (ok) return iso(m[2] ? +m[2] : 2000 + +m[3]!, mo + 1, 1);
  }
  return null;
}

const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** "1,204" → 1204; blanks and text → NaN. */
export function parseNum(v: string | undefined): number {
  const raw = String(v ?? "").replace(/[,\s%]/g, "");
  if (!raw) return NaN;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.round(n) : NaN;
}

export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export const round1 = (n: number) => Math.round(n * 10) / 10;

/* ---------------- Column mapping ---------------- */

/**
 * long: one row per step (a step column and a users column), e.g. Tableau's "Measure Names / Measure Values".
 * wide: one column per step.
 */
export type ColumnMapping =
  | {
      format: "long";
      step: string;
      value: string;
      /** "Step | Android | iOS | Web": one users column per platform (value is then unused). */
      platformColumns?: string[] | null;
      date?: string | null;
      platform?: string | null;
      segment?: string | null;
      variant?: string | null;
    }
  | { format: "wide"; steps: string[]; date?: string | null; platform?: string | null; segment?: string | null; variant?: string | null };

/** Segment value used for A/B test rows: kept apart from personas and never added into totals. */
export const VARIANT_PREFIX = "ab:";
export const isVariantSegment = (s: string) => s.startsWith(VARIANT_PREFIX);

/** A header that names a platform ("Android", "iOS users", "Web"). */
export const platformHeader = (h: string) => {
  const p = normPlatform(h);
  return p === "android" || p === "ios" || p === "web" ? p : null;
};

const SEGMENT = /persona|segment|employment|cohort|user type|customer type/i;

/** Guess which columns hold what, from header names and values. */
export function guessMapping(headers: string[], rows: Record<string, string>[]): ColumnMapping {
  const find = (re: RegExp) => headers.find((h) => re.test(h)) ?? null;
  const sample = rows.slice(0, 20);
  // A sheet tab named like a month ("Jan 2026") dates its rows when there is no date column.
  const tabIsMonth = headers.includes(TAB_COLUMN) && sample.length > 0 && sample.every((r) => parseMonth(r[TAB_COLUMN] ?? ""));
  const date = headers.find((h) => h !== TAB_COLUMN && /date|day|week|month/i.test(h)) ?? (tabIsMonth ? TAB_COLUMN : null);
  const platform = find(/platform|device|\bos\b|source/i);
  const variant = find(/variant|experiment|a\/b|\bab\b|test group|bucket/i);
  const used = new Set([date, platform, variant, TAB_COLUMN].filter(Boolean));
  const numeric = headers.filter(
    (h) => !used.has(h) && sample.some((r) => r[h]) && sample.every((r) => !r[h] || !Number.isNaN(parseNum(r[h]))),
  );
  // A text column with one value throughout (e.g. a flag that is always "OTHER") says nothing.
  const text = headers.filter(
    (h) => !used.has(h) && !numeric.includes(h) && (SEGMENT.test(h) || new Set(rows.map((r) => (r[h] ?? "").trim())).size > 1),
  );
  const segment = text.find((h) => SEGMENT.test(h)) ?? null;
  const stepCandidates = text.filter((h) => h !== segment);
  // Three or more count columns (not "Android | iOS | Web") is one column per step: any text
  // column then splits people into groups, like a persona or app version.
  const stepColumn = stepCandidates.find((h) => /step|stage|event|screen|funnel|measure names/i.test(h));
  // Amounts and percents ("Unlock ATS", "PF %") are the flow's other numbers, not steps.
  const counts = numeric.filter((h) => !MONEY.test(h) && !PERCENT.test(h));
  if (!stepColumn && counts.filter((h) => !platformHeader(h)).length >= 3) {
    return { format: "wide", steps: counts, date, platform, segment: segment ?? stepCandidates[0] ?? null, variant };
  }
  if (stepCandidates.length >= 1 && numeric.length >= 1) {
    const step = stepCandidates.find((h) => /step|stage|event|screen|funnel|measure names/i.test(h)) ?? stepCandidates[0]!;
    const platformColumns = numeric.filter((h) => platformHeader(h));
    if (platformColumns.length >= 2 && !platform) {
      return { format: "long", step, value: "", platformColumns, date, platform: null, segment, variant };
    }
    const value = numeric.find((h) => /users|count|value|measure values|sessions|number/i.test(h)) ?? numeric[0]!;
    return { format: "long", step, value, date, platform, segment, variant };
  }
  return { format: "wide", steps: numeric, date, platform, segment, variant };
}

/* ---------------- Rate sheets ---------------- */

/** "0.68", "68%", "68.4 %" → 0.68 / 0.684; blanks and text → NaN. */
export function parseRate(v: string | undefined): number {
  const raw = String(v ?? "").replace(/[,\s]/g, "");
  if (!raw) return NaN;
  const pct = raw.endsWith("%");
  const n = Number(pct ? raw.slice(0, -1) : raw);
  return Number.isFinite(n) ? (pct ? n / 100 : n) : NaN;
}

const wordsKey = (s: string) => nameKey(s).split(" ").filter(Boolean).map(stem);

/**
 * Sheets that give a starting count and step-to-step rates instead of counts, e.g.
 * "Signup" = 162080, "Reg Done / Signups" = 0.68, "Unlocks / Reg Done" = 0.15, …
 * Each "B / A" rate column becomes a count column "B" = count(A) × rate, row by row
 * (A can itself come from another rate). Columns that can't be counts of people
 * (unrelated percentages, averages such as ticket sizes) are left out.
 * Other sheets come back unchanged.
 */
export function expandRateColumns(rows: Record<string, string>[]): Record<string, string>[] {
  const parts = rateParts(rows);
  if (!parts) return rows;
  const { known, derived, order, text } = parts;
  return rows.map((r) => {
    const value = new Map<string, number>();
    for (const n of known) {
      if (n.parent === null) value.set(n.label, parseRate(r[n.from!]));
    }
    for (const d of derived) value.set(d.label, (value.get(d.parent!) ?? NaN) * parseRate(r[d.source]));
    const out: Record<string, string> = {};
    for (const h of text) out[h] = r[h] ?? "";
    for (const n of order) {
      const v = value.get(n.label)!;
      out[n.label] = Number.isFinite(v) ? String(Math.round(v)) : "";
    }
    return out;
  });
}

interface RateNode {
  label: string;
  key: string[];
  /** The count column it is read from (starting counts). */
  from: string | null;
  /** The column it comes from: a count, or the rate column "B / A". */
  source: string;
  /** The step a rate starts from. */
  parent: string | null;
}

/** How a sheet of step-to-step rates fits together, or null when it isn't one. */
function rateParts(rows: Record<string, string>[]) {
  if (!rows.length) return null;
  const headers = Object.keys(rows[0]!);
  const filled = (h: string) => rows.filter((r) => (r[h] ?? "").trim() !== "");
  const isRate = (h: string) => {
    const parts = h.split("/").map((x) => x.trim());
    if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
    const vals = filled(h).map((r) => parseRate(r[h]));
    return vals.length > 0 && vals.every((n) => n >= 0 && n <= 10);
  };
  const rates = headers.filter(isRate);
  if (rates.length < 2) return null;

  const numeric = (h: string) => filled(h).length > 0 && filled(h).every((r) => !Number.isNaN(parseRate(r[h])));
  /** Whole numbers, some of them big: a count of people. */
  const isCount = (h: string) =>
    !rates.includes(h) && numeric(h) && filled(h).every((r) => Number.isInteger(parseRate(r[h]))) && filled(h).some((r) => parseRate(r[h]) > 10);
  const counts = headers.filter(isCount);
  const text = headers.filter((h) => !rates.includes(h) && !numeric(h));

  // Resolve each rate's denominator to a count column or an earlier rate's step, in any order.
  const known: RateNode[] = counts.map((h) => ({ label: h.trim(), key: wordsKey(h), from: h, source: h, parent: null }));
  const find = (name: string) => {
    const k = wordsKey(name);
    return known.find((n) => sameWords(n.key, k)) ?? known.find((n) => prefixWords(n.key, k));
  };
  let pending = [...rates];
  for (let pass = 0; pending.length && pass < rates.length + 1; pass++) {
    const next: string[] = [];
    for (const h of pending) {
      const [num, den] = h.split("/").map((x) => x.trim()) as [string, string];
      const parent = find(den);
      if (!parent) {
        next.push(h);
        continue;
      }
      if (known.some((n) => sameWords(n.key, wordsKey(num)))) continue; // the sheet already has that count
      known.push({ label: num, key: wordsKey(num), from: null, source: h, parent: parent.label });
    }
    if (next.length === pending.length) break;
    pending = next;
  }

  const derived = known.filter((n) => n.parent !== null);
  if (!derived.length) return null;
  // Order: counts the rates start from, then each rate's step in column order. A step that
  // branches off an earlier step and leads nowhere (e.g. "Experian / Reg Done") goes last.
  const hasChild = (label: string) => derived.some((d) => d.parent === label);
  const roots = known.filter((n) => n.parent === null && hasChild(n.label));
  const main: RateNode[] = [];
  const side: RateNode[] = [];
  for (const d of derived) {
    const last = main.at(-1)?.label ?? roots.at(-1)?.label;
    (d.parent === last || hasChild(d.label) ? main : side).push(d);
  }
  const otherCounts = known.filter((n) => n.parent === null && !hasChild(n.label));
  const order = [...roots, ...main, ...side, ...otherCounts];
  return { headers, rates, counts, text, known, derived, roots, main, side, otherCounts, order, numeric, isCount };
}

const sameWords = (a: string[], b: string[]) => a.length === b.length && a.every((w, i) => w === b[i]);
const prefixWords = (a: string[], b: string[]) => a.length > 0 && b.length > 0 && a.slice(0, Math.min(a.length, b.length)).every((w, i) => w === b[i]);

/* ---------------- Numbers that aren't people on a step ---------------- */

export type MetricUnit = "money" | "percent" | "number";

export interface SheetMetricDef {
  name: string;
  column: string;
  unit: MetricUnit;
  /** The step label it describes, when its name points at one ("Unlock ATS" → "Unlocks"). */
  attach: string | null;
}

const MONEY = /\bats\b|amount|ticket|revenue|gmv|\baov\b|\barpu\b|price|₹|\binr\b|\brs\b|\bvalue\b/i;
const PERCENT = /%|percent|\bpct\b|\brate\b|ratio|\bshare\b/i;
const unitWords = () => new Set(["ats", "avg", "average", "amount", "ticket", "size", "value", "pct", "percent", "rate", "ratio", "share", "mean", "median", "total"].map((w) => stem(w)));

/**
 * Columns that hold other numbers about the flow, not people on a step: ticket sizes and fees
 * (anything not a whole-number count), a rate that branches off the funnel ("Experian / Reg Done"),
 * and counts that aren't part of the funnel ("Redirected To App"). `skip`: columns already used.
 */
export function sheetMetrics(rows: Record<string, string>[], stepLabels: string[], skip: string[]): SheetMetricDef[] {
  if (!rows.length) return [];
  const headers = Object.keys(rows[0]!);
  const parts = rateParts(rows);
  const filled = (h: string) => rows.filter((r) => (r[h] ?? "").trim() !== "");
  const numeric = (h: string) => filled(h).length > 0 && filled(h).every((r) => !Number.isNaN(parseRate(r[h])));
  const wholeCounts = (h: string) => filled(h).every((r) => Number.isInteger(parseRate(r[h])));
  const labels = stepLabels.map((l) => ({ label: l, key: wordsKey(l) }));
  const UNIT_WORDS = unitWords();
  const attachByName = (name: string) => {
    const k = wordsKey(name).filter((w) => !UNIT_WORDS.has(w));
    if (!k.length) return null;
    return labels.find((l) => sameWords(l.key, k))?.label ?? labels.find((l) => prefixWords(l.key, k) && l.key.length <= k.length + 1)?.label ?? null;
  };
  const unitOf = (h: string): MetricUnit => {
    if (MONEY.test(h)) return "money";
    if (PERCENT.test(h)) return "percent";
    return filled(h).every((r) => Math.abs(parseRate(r[h])) <= 1) ? "percent" : "number";
  };
  const skipSet = new Set([TAB_COLUMN, ...skip]);
  const out: SheetMetricDef[] = [];
  for (const h of headers) {
    if (skipSet.has(h) || !numeric(h)) continue;
    if (parts) {
      const side = parts.side.find((d) => d.source === h);
      if (side) {
        out.push({ name: h.replace(/\s*\/\s*/, " / ").trim(), column: h, unit: "percent", attach: side.parent });
        continue;
      }
      if (parts.rates.includes(h)) continue;
      if (parts.otherCounts.some((c) => c.from === h)) {
        out.push({ name: h.trim(), column: h, unit: "number", attach: null });
        continue;
      }
      if (parts.counts.includes(h)) continue;
    } else if (wholeCounts(h) && !MONEY.test(h) && !PERCENT.test(h)) {
      continue; // counts of people are steps
    }
    out.push({ name: h.trim(), column: h, unit: unitOf(h), attach: attachByName(h) });
  }
  return out;
}

/** A metric cell as a number; percents as a fraction (5.87 or "5.87%" → 0.0587). */
export function metricValue(v: string | undefined, unit: MetricUnit, column: string, rows: Record<string, string>[]): number {
  const n = parseRate(v);
  if (unit !== "percent" || Number.isNaN(n)) return n;
  const asWhole = !String(v).includes("%") && rows.some((r) => Math.abs(parseRate(r[column])) > 1.5);
  return asWhole ? n / 100 : n;
}

/** Column added to Google Sheets data: the tab each row came from. */
export const TAB_COLUMN = "Sheet tab";

export interface MetricPoint {
  label: string;
  platform: string;
  segment: string;
  day: string;
  users: number;
}

/** Rows + mapping → one point per step label, platform, segment and day (duplicates summed). */
export function collectPoints(
  rows: Record<string, string>[],
  mapping: ColumnMapping,
  opts: { dateFormat?: DateFormat; today?: string } = {},
): { points: MetricPoint[]; badDates: string[] } {
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const agg = new Map<string, MetricPoint>();
  const badDates = new Set<string>();
  const add = (p: MetricPoint) => {
    const k = `${p.label}\u0000${p.platform}\u0000${p.segment}\u0000${p.day}`;
    const cur = agg.get(k);
    if (cur) cur.users += p.users;
    else agg.set(k, { ...p });
  };
  for (const r of rows) {
    const day = mapping.date ? parseDay(r[mapping.date] ?? "", opts.dateFormat) : today;
    if (!day) {
      badDates.add(r[mapping.date!] ?? "");
      continue;
    }
    const platform = mapping.platform ? normPlatform(r[mapping.platform]) : "all";
    const variant = mapping.variant ? (r[mapping.variant] ?? "").trim() : "";
    // A/B rows are kept apart: they never add into the totals or the persona numbers.
    const segment = variant && !/^\(all\)$|^all$|^total$/i.test(variant)
      ? `${VARIANT_PREFIX}${variant}`
      : mapping.segment
        ? (r[mapping.segment] ?? "").trim().replace(/^\(all\)$/i, "")
        : "";
    if (mapping.format === "long") {
      const label = (r[mapping.step] ?? "").trim();
      if (!label) continue;
      if (mapping.platformColumns?.length) {
        for (const col of mapping.platformColumns) {
          const users = parseNum(r[col]);
          if (!Number.isNaN(users)) add({ label, platform: platformHeader(col) ?? normPlatform(col), segment, day, users });
        }
      } else {
        const users = parseNum(r[mapping.value]);
        if (!Number.isNaN(users)) add({ label, platform, segment, day, users });
      }
    } else {
      for (const col of mapping.steps) {
        const users = parseNum(r[col]);
        if (!Number.isNaN(users)) add({ label: col.trim(), platform, segment, day, users });
      }
    }
  }
  // "all" rows only count when the file has no per-platform rows for that step, segment and day.
  const all = [...agg.values()];
  const split = new Set(all.filter((p) => p.platform !== "all").map((p) => `${p.label}|${p.segment}|${p.day}`));
  return { points: all.filter((p) => p.platform !== "all" || !split.has(`${p.label}|${p.segment}|${p.day}`)), badDates: [...badDates] };
}

/** Step labels in the order people reach them (most users first for long data, column order for wide). */
export function orderedLabels(points: MetricPoint[], mapping: ColumnMapping): string[] {
  if (mapping.format === "wide") return mapping.steps.map((s) => s.trim()).filter((l) => points.some((p) => p.label === l));
  // Rank on everyone's numbers: A/B rows and persona rows would distort the order.
  const counted = points.filter((p) => !isVariantSegment(p.segment));
  const base = counted.some((p) => p.segment === "") ? counted.filter((p) => p.segment === "") : counted;
  const totals = new Map<string, number>();
  for (const p of points) if (!totals.has(p.label)) totals.set(p.label, 0);
  for (const p of base) totals.set(p.label, totals.get(p.label)! + p.users);
  return [...totals.keys()].sort((a, b) => totals.get(b)! - totals.get(a)!);
}

/** Loose name key: "Delivery slot " ≈ "delivery-slot" ≈ "DeliverySlot". */
export const nameKey = (s: string) =>
  s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/^\s*\d+[\s.)-]+/, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Pick the screen for each label by name; labels with no match map to null. */
export function matchLabels(labels: string[], screens: { id: string; name: string }[]): Record<string, string | null> {
  const byKey = new Map<string, string>();
  for (const s of screens) if (!byKey.has(nameKey(s.name))) byKey.set(nameKey(s.name), s.id);
  const words = screens.map((s) => ({ id: s.id, w: nameKey(s.name).split(" ").filter(Boolean).map(stem) }));
  // Short forms: "Signup" ≈ "Signups", "Reg Done" ≈ "Registration done", "Bank Acc" ≈ "Bank account".
  const loose = (label: string) => {
    const lw = nameKey(label).split(" ").filter(Boolean).map(stem);
    if (!lw.length) return null;
    const same = words.filter((s) => s.w.length === lw.length && s.w.every((w, i) => w === lw[i]));
    if (same.length === 1) return same[0]!.id;
    const near = words.filter(
      (s) => s.w.length === lw.length && s.w.every((w, i) => Math.min(w.length, lw[i]!.length) >= 2 && (w.startsWith(lw[i]!) || lw[i]!.startsWith(w))),
    );
    return near.length === 1 ? near[0]!.id : null;
  };
  return Object.fromEntries(labels.map((l) => [l, byKey.get(nameKey(l)) ?? loose(l)]));
}

/* ---------------- Funnels ---------------- */

export interface MetricRow {
  surfaceId: string;
  platform: string;
  segment: string;
  day: string;
  users: number;
}

/**
 * One number per surface, platform and day. With a segment: that segment's rows. Without:
 * the everyone row ("") when the data has one, else the sum of the segments.
 */
export function dailyValues(rows: MetricRow[], segment: string | null): MetricRow[] {
  const groups = new Map<string, { base: MetricRow; everyone: number | null; sum: number }>();
  for (const r of rows) {
    if (segment !== null ? r.segment !== segment : isVariantSegment(r.segment)) continue;
    const k = `${r.surfaceId}|${r.platform}|${r.day}`;
    const g = groups.get(k) ?? { base: { ...r, segment: segment ?? "" }, everyone: null, sum: 0 };
    if (r.segment === "") g.everyone = r.users;
    g.sum += r.users;
    groups.set(k, g);
  }
  return [...groups.values()].map((g) => ({ ...g.base, users: segment === null && g.everyone !== null ? g.everyone : g.sum }));
}

export interface FunnelStep {
  key: string; // step id (design node id)
  surfaceId: string | null;
  users: number | null; // null = no numbers for this step
  pct: number | null; // share of the first measured step
  dropFromPrev: number | null; // % of the previous measured step who didn't reach this one
  /** % of people on this step who don't reach the next measured step ("leave here"). */
  leave: number | null;
  /** More people than the previous measured step (by this %): the order or the mapping is off. */
  rise?: number | null;
}
export interface Funnel {
  platform: string;
  steps: FunnelStep[];
  conversion: number | null;
}

export const PLATFORM_ORDER = ["android", "ios", "web"];

/** Users per surface and platform ("all" = every platform) between two days, inclusive. */
export function totalsBetween(daily: MetricRow[], from: string, to: string) {
  const out = new Map<string, number>(); // `${surface}|${platform}`
  for (const r of daily) {
    if (r.day < from || r.day > to) continue;
    for (const p of r.platform === "all" ? ["all"] : [r.platform, "all"]) {
      const k = `${r.surfaceId}|${p}`;
      out.set(k, (out.get(k) ?? 0) + r.users);
    }
  }
  return out;
}

export function buildFunnel(steps: { key: string; surfaceId: string | null }[], totals: Map<string, number>, platform: string): Funnel {
  const usersOf = (sid: string | null) => (sid ? totals.get(`${sid}|${platform}`) : undefined);
  let first: number | null = null;
  let prev: number | null = null;
  let last: number | null = null;
  let measured = 0;
  const out = steps.map((s) => {
    const u = usersOf(s.surfaceId);
    if (u === undefined) return { key: s.key, surfaceId: s.surfaceId, users: null, pct: null, dropFromPrev: null, leave: null };
    measured++;
    first ??= u;
    const rises = prev !== null && u > prev;
    const step: FunnelStep = {
      key: s.key,
      surfaceId: s.surfaceId,
      users: u,
      pct: first ? round1((100 * u) / first) : 0,
      // Never a negative drop: more people than the step before is flagged instead.
      dropFromPrev: prev === null || rises ? null : prev ? round1(100 - (100 * u) / prev) : 0,
      leave: null,
      rise: rises ? round1((100 * u) / prev! - 100) : null,
    };
    prev = u;
    last = u;
    return step;
  });
  // "Leave here" is the next measured step's drop, seen from this step.
  let nextDrop: number | null = null;
  for (let i = out.length - 1; i >= 0; i--) {
    const s = out[i]!;
    if (s.users === null) continue;
    s.leave = nextDrop;
    nextDrop = s.dropFromPrev;
  }
  return { platform, steps: out, conversion: measured > 1 && first ? round1((100 * last!) / first) : null };
}

/** Steps where a platform loses clearly more people than everyone: at least 10 points, on 30+ people. */
export function markOutliers(all: Funnel, platformFunnels: Funnel[]) {
  const out: { platform: string; key: string; drop: number; allDrop: number }[] = [];
  for (const f of platformFunnels) {
    f.steps.forEach((s, i) => {
      const a = all.steps[i];
      if (s.leave !== null && a?.leave != null && (s.users ?? 0) >= 30 && s.leave - a.leave >= 10) {
        out.push({ platform: f.platform, key: s.key, drop: s.leave, allDrop: a.leave });
      }
    });
  }
  return out;
}

/** The step that loses the largest share of its people. */
export function biggestLeave(f: Funnel): { key: string; drop: number } | null {
  let best: { key: string; drop: number } | null = null;
  for (const s of f.steps) if (s.leave !== null && s.leave > 0 && (!best || s.leave > best.drop)) best = { key: s.key, drop: s.leave };
  return best;
}

/** Daily conversion from the first to the last surface, for the trend line. */
export function dailyTrend(daily: MetricRow[], firstSurface: string, lastSurface: string, platform: string, from: string, to: string) {
  const days = new Map<string, { first: number; last: number }>();
  for (const r of daily) {
    if (r.day < from || r.day > to) continue;
    if (platform !== "all" && r.platform !== platform) continue;
    if (r.surfaceId !== firstSurface && r.surfaceId !== lastSurface) continue;
    const d = days.get(r.day) ?? { first: 0, last: 0 };
    if (r.surfaceId === firstSurface) d.first += r.users;
    if (r.surfaceId === lastSurface) d.last += r.users;
    days.set(r.day, d);
  }
  return [...days.entries()]
    .filter(([, v]) => v.first > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, v]) => ({ day, first: v.first, last: v.last, conversion: round1((100 * v.last) / v.first) }));
}

/** Share of people at one surface who reach the next, in a window. */
export function conversionBetween(daily: MetricRow[], from: string, to: string, a: string, b: string, platform = "all") {
  const t = totalsBetween(daily, from, to);
  const ua = t.get(`${a}|${platform}`) ?? 0;
  const ub = t.get(`${b}|${platform}`) ?? 0;
  return ua ? { users: ua, next: ub, rate: round1((100 * ub) / ua) } : null;
}

/* ---------------- Research → step suggestion ---------------- */

const STOP = new Set(
  "a an the and or but i me my we you it its is was were be been am are to of in on at for with from this that there then than so not no do did does dont didnt cant could would should have has had just really very too also when where which who what how why if as by up out about into after before again get got keep kept page screen app site website user users people".split(
    " ",
  ),
);

/** Very small stemmer: enough to match pay/paying/payment, coupon/coupons. */
const stem = (t: string) => t.replace(/(ments|ment|ings|ing|ed|es|s)$/, "") || t;

export const tokens = (s: string): string[] =>
  s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .map(stem)
    .filter((t) => t.length > 2 && !STOP.has(t));

export interface StepVocab {
  id: string;
  /** Names it is known by: the surface's name and its screens' names. */
  names: string[];
}

/**
 * Suggest the step a research note is about from the words in it. Name words count double for
 * whole-name matches. Returns null when nothing matches; a person confirms every suggestion.
 */
export function suggestStep(text: string, steps: StepVocab[]): { id: string; matched: string[] } | null {
  const words = new Set(tokens(text));
  const original = new Map<string, string>();
  for (const w of text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/)) if (w && !original.has(stem(w))) original.set(stem(w), w);
  let best: { id: string; matched: string[]; score: number } | null = null;
  for (const s of steps) {
    const nameToks = new Set(s.names.flatMap(tokens));
    const matched: string[] = [];
    let score = 0;
    for (const w of words) {
      if (nameToks.has(w)) {
        score += 1;
        matched.push(original.get(w) ?? w);
      }
    }
    // A whole multi-word name in the note ("delivery slot") is a strong signal.
    for (const n of s.names) {
      const nt = tokens(n);
      if (nt.length > 1 && nt.every((t) => words.has(t))) score += 2;
    }
    if (score > 0 && (!best || score > best.score)) best = { id: s.id, matched, score };
  }
  return best ? { id: best.id, matched: best.matched } : null;
}

/* ---------------- Periods (daily or monthly data) ---------------- */

export type Granularity = "day" | "month";

/** YYYY-MM-01 of the month n months after the one d is in. */
export function addMonths(d: string, n: number) {
  const [y, m] = d.split("-").map(Number) as [number, number];
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}-01`;
}

/** Monthly sheets store one value per month, on its first day. */
export const looksMonthly = (days: string[]) => days.length > 0 && days.every((d) => d.endsWith("-01"));

/**
 * The window ending on `anchor` and the one before it. Daily data: the last `days` days.
 * Monthly data: whole months (30 days → 1 month, 90 → 3), so a window never splits a month.
 */
/**
 * Monthly data: the month a period ends on. The current calendar month is still filling up, so
 * it is left out (and called partial) when an earlier month exists, unless asked for by name.
 */
export function monthAnchor(months: string[], today: string, wanted?: string | null) {
  const sorted = [...new Set(months)].sort();
  const current = `${today.slice(0, 7)}-01`;
  const partial = sorted.includes(current) ? current : null;
  const want = wanted && /^\d{4}-\d{2}$/.test(wanted) ? `${wanted}-01` : null;
  if (want && sorted.includes(want)) return { anchor: want, partial, picked: true };
  const complete = sorted.filter((m) => m !== partial);
  return { anchor: complete.at(-1) ?? sorted.at(-1)!, partial, picked: false };
}

export function periodWindow(anchor: string, granularity: Granularity, days: number) {
  if (granularity === "month") {
    const months = Math.min(Math.max(Math.round(days / 30), 1), 36);
    const from = addMonths(anchor, -(months - 1));
    return { from, prevFrom: addMonths(from, -months), prevTo: addDays(from, -1), months };
  }
  const from = addDays(anchor, -(days - 1));
  return { from, prevFrom: addDays(from, -days), prevTo: addDays(from, -1), months: null };
}

/* ---------------- A/B tests ---------------- */

/**
 * Two-sided p-value for "the two conversion rates differ" (two-proportion z-test).
 * Null when either group is too small for the normal approximation.
 */
export function twoProportionP(n1: number, x1: number, n2: number, x2: number): number | null {
  if (n1 < 30 || n2 < 30) return null;
  const p = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  if (!se) return null;
  const z = Math.abs(x1 / n1 - x2 / n2) / se;
  // Normal tail via the Abramowitz–Stegun erfc approximation (error < 1.5e-7).
  const t = 1 / (1 + 0.3275911 * (z / Math.SQRT2));
  const erfc = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-(z * z) / 2);
  return Math.min(1, Math.max(0, erfc));
}
