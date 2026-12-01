import { NextResponse, type NextRequest } from "next/server";
import { api, ApiError } from "@/lib/api";

/** Starts Figma OAuth: asks the API for a signed consent URL and sends the browser there. */
export async function GET(req: NextRequest) {
  try {
    const { url } = await api<{ url: string }>("/v1/oauth/figma/start", { method: "POST" });
    return NextResponse.redirect(url);
  } catch (e) {
    const msg = e instanceof ApiError ? e.message : "Could not start Figma connection.";
    return NextResponse.redirect(new URL(`/figma?error=${encodeURIComponent(msg)}`, req.url));
  }
}
