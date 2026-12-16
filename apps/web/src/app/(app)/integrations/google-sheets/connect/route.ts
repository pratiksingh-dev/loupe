import { NextResponse, type NextRequest } from "next/server";
import { api, ApiError } from "@/lib/api";

/** Starts Google OAuth (for reading private Google Sheets): asks the API for a signed consent URL and sends the browser there. */
export async function GET(req: NextRequest) {
  try {
    const { url } = await api<{ url: string }>("/v1/oauth/google-sheets/start", { method: "POST" });
    return NextResponse.redirect(url);
  } catch (e) {
    const msg = e instanceof ApiError ? e.message : "Could not start the Google connection.";
    return NextResponse.redirect(new URL(`/integrations?error=${encodeURIComponent(msg)}`, req.url));
  }
}
