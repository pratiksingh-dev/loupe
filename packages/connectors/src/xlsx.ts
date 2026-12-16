/**
 * A small .xlsx reader: enough for Google Sheets / Excel exports of plain tables.
 * Reads every tab as rows of display-ready strings (dates as YYYY-MM-DD). No dependencies:
 * an .xlsx file is a zip of XML parts, and Node's zlib inflates them.
 */
import { inflateRawSync } from "node:zlib";

export interface WorkbookTab {
  title: string;
  rows: string[][];
}

const MAX_UNZIPPED = 60 * 1024 * 1024; // guards against zip bombs
const MAX_CELLS = 2_000_000;

/** Zip entries by name (only the central directory is trusted; data descriptors are fine). */
function unzip(buf: Buffer): Map<string, Buffer> {
  // End of central directory: the last "PK\x05\x06" record.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a zip file");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("bad zip directory");
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (!name.endsWith(".xml") && !name.endsWith(".rels")) continue;
    total += size;
    if (total > MAX_UNZIPPED) throw new Error("spreadsheet is too large");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + compSize);
    const body = method === 0 ? data : method === 8 ? inflateRawSync(data, { maxOutputLength: Math.max(size, 1) }) : null;
    if (body) out.set(name, body);
  }
  return out;
}

const decode = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&amp;/g, "&");

const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

/** Text of every <t> inside a fragment (rich text runs are split across several). */
const texts = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1]!)).join("");

/** Built-in number formats that show dates. */
const DATE_FORMAT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

function dateStyles(stylesXml: string | undefined): Set<number> {
  const out = new Set<number>();
  if (!stylesXml) return out;
  const custom = new Map<number, string>();
  for (const m of stylesXml.matchAll(/<numFmt\s[^>]*>/g)) custom.set(+(attr(m[0], "numFmtId") ?? -1), decode(attr(m[0], "formatCode") ?? ""));
  const xfs = stylesXml.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] ?? "";
  [...xfs.matchAll(/<xf\s[^>]*?\/?>/g)].forEach((m, i) => {
    const id = +(attr(m[0], "numFmtId") ?? 0);
    const code = custom.get(id)?.replace(/"[^"]*"|\[[^\]]*\]/g, "");
    if (DATE_FORMAT_IDS.has(id) || (code && /[dy]/i.test(code) && !/^[#0.,%\s]*$/.test(code))) out.add(i);
  });
  return out;
}

/** Excel serial day → YYYY-MM-DD (1900 system; Sheets exports use it). */
const serialToDay = (n: number) => new Date(Math.round((n - 25569) * 864e5)).toISOString().slice(0, 10);

const colIndex = (ref: string) => {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, "")) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** Every tab of an .xlsx file, in workbook order. */
export function readXlsx(buf: Buffer): WorkbookTab[] {
  const files = unzip(buf);
  const text = (name: string) => files.get(name)?.toString("utf8");
  const workbook = text("xl/workbook.xml");
  if (!workbook) throw new Error("not a spreadsheet");
  const rels = new Map<string, string>();
  for (const m of (text("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\s[^>]*>/g)) {
    const target = attr(m[0], "Target") ?? "";
    rels.set(attr(m[0], "Id") ?? "", target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`);
  }
  const shared = [...(text("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]!));
  const dates = dateStyles(text("xl/styles.xml"));
  let cells = 0;

  const tabs: WorkbookTab[] = [];
  for (const m of workbook.matchAll(/<sheet\s[^>]*>/g)) {
    const title = decode(attr(m[0], "name") ?? `Sheet ${tabs.length + 1}`);
    const xml = text(rels.get(attr(m[0], "r:id") ?? "") ?? "");
    if (!xml) continue;
    const rows: string[][] = [];
    for (const r of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const row: string[] = [];
      for (const c of (r[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        if (++cells > MAX_CELLS) throw new Error("spreadsheet is too large");
        const tag = c[1]!;
        const inner = c[2] ?? "";
        const ref = attr(tag, "r");
        const type = attr(tag, "t");
        const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        let value = "";
        if (type === "s") value = shared[+(v ?? -1)] ?? "";
        else if (type === "inlineStr") value = texts(inner);
        else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
        else if (v !== undefined) {
          const num = Number(v);
          value = type !== "str" && type !== "e" && dates.has(+(attr(tag, "s") ?? -1)) && Number.isFinite(num) ? serialToDay(num) : decode(v);
        }
        const at = ref ? colIndex(ref) : row.length;
        while (row.length < at) row.push("");
        row[at] = value.trim();
      }
      const ri = +(attr(r[1]!, "r") ?? rows.length + 1) - 1;
      while (rows.length < ri) rows.push([]);
      rows.push(row);
    }
    tabs.push({ title, rows });
  }
  return tabs;
}
