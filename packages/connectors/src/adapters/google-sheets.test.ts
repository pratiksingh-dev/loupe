import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createGoogleSheetsAdapter, parseSpreadsheetId } from "./google-sheets.js";
import { readXlsx } from "../xlsx.js";
import { IntegrationError } from "../types.js";

/** Minimal zip writer, enough to build test .xlsx files. */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, "utf8");
    const data = deflateRawSync(raw);
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(n.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(data.length, 20);
    cen.writeUInt32LE(raw.length, 24);
    cen.writeUInt16LE(n.length, 28);
    cen.writeUInt32LE(offset, 42);
    locals.push(local, n, data);
    central.push(cen, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const sheet = (rows: string) => `<?xml version="1.0"?><worksheet><sheetData>${rows}</sheetData></worksheet>`;

export function sampleXlsx() {
  return zip({
    "xl/workbook.xml": `<workbook><sheets><sheet name="Nov 2026" sheetId="1" r:id="rId1"/><sheet name="Dec &amp; more" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>`,
    "xl/sharedStrings.xml": `<sst><si><t>Step</t></si><si><t>Android</t></si><si><r><t>Verify </t></r><r><t>OTP</t></r></si><si><t>Date</t></si></sst>`,
    "xl/styles.xml": `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd&quot;/&quot;mm&quot;/&quot;yyyy"/></numFmts><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    "xl/worksheets/sheet1.xml": sheet(
      `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>3</v></c></row>` +
        `<row r="2"/>` +
        `<row r="3"><c r="A3" t="s"><v>2</v></c><c r="B3"><v>1204</v></c><c r="C3" s="1"><v>46357</v></c></row>`,
    ),
    "xl/worksheets/sheet2.xml": sheet(`<row r="1"><c r="B1" t="inlineStr"><is><t>x &lt; y</t></is></c></row>`),
  });
}

describe("readXlsx", () => {
  it("reads every tab with shared strings, rich text, dates and gaps", () => {
    const tabs = readXlsx(sampleXlsx());
    expect(tabs.map((t) => t.title)).toEqual(["Nov 2026", "Dec & more"]);
    expect(tabs[0]!.rows).toEqual([["Step", "Android", "Date"], [], ["Verify OTP", "1204", "2026-12-01"]]);
    expect(tabs[1]!.rows).toEqual([["", "x < y"]]);
  });
});

describe("google sheets adapter", () => {
  it("parses sheet links", () => {
    expect(parseSpreadsheetId("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0")).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789");
    expect(parseSpreadsheetId("https://example.com/x")).toBeNull();
  });

  it("reads a link-shared sheet through the xlsx export", async () => {
    const calls: string[] = [];
    const adapter = createGoogleSheetsAdapter(async (url) => {
      calls.push(String(url));
      return new Response(new Uint8Array(sampleXlsx()), { headers: { "content-type": "application/vnd.openxmlformats", "content-disposition": `attachment; filename="Funnel.xlsx"` } });
    });
    const wb = await adapter.readWorkbook(null, "sheet-id-12345678901234567890");
    expect(calls[0]).toContain("/export?format=xlsx");
    expect(wb.title).toBe("Funnel");
    expect(wb.tabs[0]!.rows[2]).toEqual(["Verify OTP", "1204", "2026-12-01"]);
  });

  it("explains how to share a private sheet", async () => {
    const adapter = createGoogleSheetsAdapter(async () => new Response("<html>sign in</html>", { headers: { "content-type": "text/html" } }));
    const err = await adapter.readWorkbook(null, "sheet-id-12345678901234567890").catch((e) => e);
    expect(err).toBeInstanceOf(IntegrationError);
    expect((err as IntegrationError).userMessage).toMatch(/Anyone with the link/);
  });

  it("reads every tab through the Sheets API with a connected account", async () => {
    const adapter = createGoogleSheetsAdapter(async (url, init) => {
      expect((init?.headers as Record<string, string>).authorization).toBe("Bearer tok");
      const u = new URL(String(url));
      if (!u.pathname.endsWith(":batchGet")) {
        return Response.json({ properties: { title: "Loans" }, sheets: [{ properties: { title: "Dec 2026", index: 1 } }, { properties: { title: "Nov 2026", index: 0 } }] });
      }
      expect(u.searchParams.getAll("ranges")).toEqual(["'Nov 2026'", "'Dec 2026'"]);
      return Response.json({ valueRanges: [{ values: [["Step", "Users"], ["Apply", 10]] }, { values: [["Step", "Users"]] }] });
    });
    const wb = await adapter.readWorkbook({ accessToken: "tok" }, "sheet-id-12345678901234567890");
    expect(wb).toEqual({ id: "sheet-id-12345678901234567890", title: "Loans", tabs: [{ title: "Nov 2026", rows: [["Step", "Users"], ["Apply", "10"]] }, { title: "Dec 2026", rows: [["Step", "Users"]] }] });
  });
});
