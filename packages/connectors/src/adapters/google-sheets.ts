import { IntegrationError, type OAuthProvider, type SheetAdapter, type SheetWorkbookDTO } from "../types.js";
import { readXlsx } from "../xlsx.js";

/**
 * Google Sheets. Two ways in:
 *  - a connected Google account (OAuth, read-only scope): private sheets, through the Sheets API;
 *  - no connection: a sheet shared as "Anyone with the link can view", exported as .xlsx.
 * Either way every tab comes back as rows of strings.
 */
type Fetch = typeof fetch;

export const GOOGLE_SHEETS_SCOPES = ["https://www.googleapis.com/auth/spreadsheets.readonly", "openid", "email"];
const SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets";
const MAX_EXPORT_BYTES = 25 * 1024 * 1024;

export function parseSpreadsheetId(input: string): string | null {
  const s = input.trim();
  const m = s.match(/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{20,})/);
  if (m) return m[1]!;
  return /^[a-zA-Z0-9_-]{25,}$/.test(s) ? s : null;
}

function fail(kind: IntegrationError["kind"], userMessage: string, detail: string): never {
  throw new IntegrationError("google-sheets", kind, userMessage, detail);
}

async function call(f: Fetch, url: string, init: RequestInit, linkMode: boolean): Promise<Response> {
  let res: Response;
  try {
    res = await f(url, { redirect: "follow", ...init });
  } catch (e) {
    fail("unavailable", "Could not reach Google Sheets. Try again in a minute.", (e as Error).message);
  }
  if (res.ok) return res;
  const text = await res.text().catch(() => "");
  if (linkMode && (res.status === 401 || res.status === 403 || res.status === 404)) {
    fail(
      "access",
      "Loupe can't open that sheet. In Google Sheets choose Share → General access → “Anyone with the link” (Viewer), or connect a Google account under Integrations.",
      `${res.status} ${text.slice(0, 200)}`,
    );
  }
  if (res.status === 401) fail("auth", "Google signed Loupe out. Reconnect Google Sheets under Integrations.", text.slice(0, 200));
  if (res.status === 403) fail("access", "That Google account can't open this sheet. Ask the owner to share it with you.", text.slice(0, 200));
  if (res.status === 404) fail("access", "Google couldn't find that sheet. Check the link.", text.slice(0, 200));
  if (res.status === 429) fail("rate_limit", "Google is rate limiting requests. Try again in a minute.", text.slice(0, 200));
  fail("unavailable", `Google Sheets answered ${res.status}.`, text.slice(0, 200));
}

/** A1 range for a whole tab: quotes doubled inside single quotes. */
const tabRange = (title: string) => `'${title.replace(/'/g, "''")}'`;

async function viaApi(f: Fetch, token: string, id: string): Promise<SheetWorkbookDTO> {
  const headers = { authorization: `Bearer ${token}` };
  const meta = (await (
    await call(f, `${SHEETS_API}/${encodeURIComponent(id)}?fields=properties.title,sheets.properties(title,index,sheetType)`, { headers }, false)
  ).json()) as { properties?: { title?: string }; sheets?: { properties: { title: string; index: number; sheetType?: string } }[] };
  const titles = (meta.sheets ?? [])
    .map((s) => s.properties)
    .filter((p) => !p.sheetType || p.sheetType === "GRID")
    .sort((a, b) => a.index - b.index)
    .map((p) => p.title);
  const tabs: SheetWorkbookDTO["tabs"] = [];
  // batchGet takes many ranges per call; keep URLs a sane length.
  for (let i = 0; i < titles.length; i += 40) {
    const chunk = titles.slice(i, i + 40);
    // Exact numbers (a rate shown as "68%" is really 0.6788), dates as they're shown.
    const q = new URLSearchParams({ majorDimension: "ROWS", valueRenderOption: "UNFORMATTED_VALUE", dateTimeRenderOption: "FORMATTED_STRING" });
    for (const t of chunk) q.append("ranges", tabRange(t));
    const data = (await (await call(f, `${SHEETS_API}/${encodeURIComponent(id)}/values:batchGet?${q}`, { headers }, false)).json()) as {
      valueRanges?: { values?: unknown[][] }[];
    };
    chunk.forEach((title, j) => {
      const values = data.valueRanges?.[j]?.values ?? [];
      tabs.push({ title, rows: values.map((r) => r.map((v) => String(v ?? "").trim())) });
    });
  }
  return { id, title: meta.properties?.title ?? null, tabs };
}

async function viaLink(f: Fetch, id: string): Promise<SheetWorkbookDTO> {
  const res = await call(f, `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/export?format=xlsx`, {}, true);
  const type = res.headers.get("content-type") ?? "";
  // A private sheet answers with Google's sign-in page instead of a file.
  if (type.includes("text/html")) {
    fail(
      "access",
      "That sheet isn't shared publicly. In Google Sheets choose Share → General access → “Anyone with the link” (Viewer), or connect a Google account under Integrations.",
      "html instead of xlsx",
    );
  }
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > MAX_EXPORT_BYTES) fail("unavailable", "That sheet is too large to read (over 25 MB).", `content-length ${len}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_EXPORT_BYTES) fail("unavailable", "That sheet is too large to read (over 25 MB).", `size ${buf.length}`);
  let tabs;
  try {
    tabs = readXlsx(buf);
  } catch (e) {
    fail("unavailable", "Loupe couldn't read that sheet's contents.", (e as Error).message);
  }
  const disposition = res.headers.get("content-disposition") ?? "";
  const name = decodeURIComponent(disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1] ?? disposition.match(/filename="([^"]+)"/)?.[1] ?? "");
  return { id, title: name.replace(/\.xlsx$/i, "") || null, tabs };
}

export function googleOAuth(f: Fetch = fetch): OAuthProvider {
  const token = async (body: Record<string, string>) => {
    const res = await call(
      f,
      "https://oauth2.googleapis.com/token",
      { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) },
      false,
    );
    return (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number; id_token?: string };
  };
  const expiresAt = (s?: number) => (s ? new Date(Date.now() + s * 1000).toISOString() : undefined);
  return {
    authorizeUrl(app, state) {
      const q = new URLSearchParams({
        client_id: app.clientId,
        redirect_uri: app.redirectUri,
        response_type: "code",
        scope: (app.scopes?.length ? app.scopes : GOOGLE_SHEETS_SCOPES).join(" "),
        access_type: "offline",
        prompt: "consent",
        include_granted_scopes: "true",
        state,
      });
      return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
    },
    async exchangeCode(app, code) {
      const t = await token({ code, client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: app.redirectUri, grant_type: "authorization_code" });
      // The id token's payload names the account; it came straight from Google over TLS.
      let claims: { sub?: string; email?: string } = {};
      try {
        claims = JSON.parse(Buffer.from((t.id_token ?? "").split(".")[1] ?? "", "base64url").toString("utf8"));
      } catch {
        /* no id token: the account stays unnamed */
      }
      return { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: expiresAt(t.expires_in), accountId: claims.sub, accountName: claims.email };
    },
    async refresh(app, refreshToken) {
      const t = await token({ refresh_token: refreshToken, client_id: app.clientId, client_secret: app.clientSecret, grant_type: "refresh_token" });
      return { accessToken: t.access_token, refreshToken: t.refresh_token ?? refreshToken, expiresAt: expiresAt(t.expires_in) };
    },
  };
}

export function createGoogleSheetsAdapter(f: Fetch = fetch): SheetAdapter {
  return {
    meta: { id: "google-sheets", name: "Google Sheets", kind: "reports", capabilities: ["reports"], auth: "oauth" },
    oauth: googleOAuth(f),
    parseSpreadsheetId,
    async testConnection(creds) {
      try {
        await call(f, "https://www.googleapis.com/oauth2/v3/userinfo", { headers: { authorization: `Bearer ${creds.accessToken}` } }, false);
        return { ok: true };
      } catch (e) {
        return { ok: false, message: (e as Error).message };
      }
    },
    async readWorkbook(creds, id) {
      return creds?.accessToken ? viaApi(f, creds.accessToken, id) : viaLink(f, id);
    },
  };
}

export const googleSheetsAdapter = createGoogleSheetsAdapter((...a) => fetch(...a));
