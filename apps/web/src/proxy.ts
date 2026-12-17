import { NextResponse, type NextRequest } from "next/server";

/**
 * Fast route guard: app pages need a session cookie, otherwise go to /login.
 * (The cookie is fully verified by the API on every request; this only avoids
 * rendering app pages for obviously signed-out visitors.)
 */
const APP_PREFIXES = ["/home", "/ask", "/flows", "/files", "/integrations", "/settings", "/research", "/activity", "/invite"];
const SESSION_COOKIES = ["better-auth.session_token", "__Secure-better-auth.session_token"];

export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const isApp = APP_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (!isApp) return NextResponse.next();

  const hasSession = SESSION_COOKIES.some((name) => req.cookies.has(name));
  if (hasSession) return NextResponse.next();

  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [
    "/home/:path*",
    "/ask/:path*",
    "/flows/:path*",
    "/files/:path*",
    "/integrations/:path*",
    "/settings/:path*",
    "/research/:path*",
    "/activity/:path*",
    "/invite/:path*",
  ],
};
