import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE, verifySessionToken } from "@/lib/auth";

// Reachable without a session: the login screen and the endpoints it calls.
const PUBLIC_PATHS = new Set(["/login", "/api/login", "/api/signup"]);

export async function proxy(request: NextRequest) {
  const secret = process.env.AUTH_SECRET;
  if (!secret) return NextResponse.next(); // gate disabled (local dev)

  const { pathname } = request.nextUrl;
  if (PUBLIC_PATHS.has(pathname)) return NextResponse.next();

  const token = request.cookies.get(AUTH_COOKIE)?.value;
  if (token && (await verifySessionToken(token, secret))) return NextResponse.next();

  // API callers (the box sync fetches) get a 401 they can react to; page
  // navigations get sent to the login screen.
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const login = request.nextUrl.clone();
  login.pathname = "/login";
  login.search = "";
  return NextResponse.redirect(login);
}

export const config = {
  // Gate pages only; static assets, icons, manifest, and the service worker
  // stay public so PWA install and offline caching work. /ingest (the
  // PostHog proxy rewrite) stays public too, or the login page's own
  // analytics get 307'd to /login before the rewrite can run.
  matcher: ["/((?!_next/|pals/|icons/|ingest/|favicon\\.ico|manifest\\.webmanifest|sw\\.js).*)"],
};
