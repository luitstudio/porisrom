import NextAuth from "next-auth";
import { NextResponse, type NextRequest, type NextFetchEvent } from "next/server";

import { authConfig } from "@/auth.config";
import { backendFetch } from "@/lib/backend-api";
import { loginPath, safeReturnPath } from "@/lib/return-path";
import { refreshPendingResponse, SESSION_PENDING_HEADER } from "@/lib/session-pending";
import { ALLOWED_HOSTS, APEX_HOST, APP_HOST, APP_ORIGIN, PUBLIC_HOST, PUBLIC_ORIGIN, SINGLE_HOST, isAppRoute } from "@/lib/site-domains";

const { auth } = NextAuth(authConfig);

function dashboardPathFor(role: "freelancer" | "client" | "admin" | null) {
  // Admins have no workflow inside apps/frontend â€” the real admin console is
  // the separate apps/admin app (Phase 9), so just send them to the homepage.
  if (role === "admin") return "/";
  if (role === "freelancer") return "/dashboard/freelancer";
  if (role === "client") return "/dashboard/client";
  return "/onboarding";
}

const authenticatedProxy = auth(async (req) => {
  const { nextUrl } = req;
  const session = req.auth?.error === "RefreshFailed" ? null : req.auth;
  const { pathname } = nextUrl;
  if (session?.error === "RefreshPending") {
    // Auth.js endpoints answer for themselves; blocking them would report a signed-in browser as signed out.
    if (pathname.startsWith("/api/auth/")) return NextResponse.next({ headers: { [SESSION_PENDING_HEADER]: "1" } });
    return refreshPendingResponse(req);
  }

  // The linking completion handler must clear its intent cookie and report the
  // result before normal authenticated auth-page redirects apply.
  const isAuthPage = pathname.startsWith("/auth") && pathname !== "/auth/google-link-result" && pathname !== "/auth/exit";
  const isOnboardingPage = pathname.startsWith("/onboarding");
  const isDashboardPage = pathname.startsWith("/dashboard");

  if (!session?.user) {
    if (isDashboardPage || isOnboardingPage) {
      return NextResponse.redirect(new URL(loginPath(`${pathname}${nextUrl.search}`), nextUrl));
    }
    return NextResponse.next();
  }

  if (isAuthPage) {
    let current: { role: "freelancer" | "client" | "admin" | null; isOnboarded: boolean };
    try { current = await backendFetch<typeof current>("/auth/me", { accessToken: session.accessToken }); }
    catch { return NextResponse.next(); }
    const { role, isOnboarded } = current;
    if (role === "admin" && nextUrl.hostname === APP_HOST) return NextResponse.redirect(PUBLIC_ORIGIN);
    const target = isOnboarded ? safeReturnPath(nextUrl.searchParams.get("from")) ?? dashboardPathFor(role) : "/onboarding";
    return NextResponse.redirect(new URL(target, nextUrl));
  }

  if (isDashboardPage) {
    // The backend owns the authoritative role. This prevents a stale Auth.js
    // JWT role from bouncing the user between the two dashboard roots.
    let authoritative: { role: "freelancer" | "client" | "admin" | null; isOnboarded: boolean };
    try {
      authoritative = await backendFetch<typeof authoritative>("/auth/me", { accessToken: session.accessToken });
    } catch {
      // Preserve the route while the bounded server gate renders a retryable
      // state; a transient backend failure must not force a sign-out.
      return NextResponse.next();
    }
    if (authoritative.role === "admin") {
      return NextResponse.redirect(nextUrl.hostname === APP_HOST ? PUBLIC_ORIGIN : new URL("/", nextUrl));
    }
    if (!authoritative.isOnboarded) {
      return NextResponse.redirect(new URL("/onboarding", nextUrl));
    }
    const expectedDashboard = dashboardPathFor(authoritative.role);
    if (authoritative.role === null) {
      return NextResponse.redirect(new URL(expectedDashboard, nextUrl));
    }
    if (!pathname.startsWith(expectedDashboard)) {
      return NextResponse.redirect(new URL(expectedDashboard, nextUrl));
    }
  }

  return NextResponse.next();
});

export default async function proxy(request: NextRequest, event: NextFetchEvent) {
  const { pathname, search } = request.nextUrl;

  // Next.js standalone can expose 0.0.0.0 as nextUrl.hostname.
  // Validate the actual HTTP Host against a fixed production allowlist.
  const rawHost = request.headers.get("host") ?? request.nextUrl.host;
  const hostname = rawHost.toLowerCase();

  if (process.env.NODE_ENV === "production" &&
      !ALLOWED_HOSTS.includes(hostname)) {
    return new NextResponse("Unrecognized host", { status: 421 });
  }

  // Normalize the URL after validating the HTTP Host.
  // Never derive a redirect destination from X-Forwarded-Host.
  if (process.env.NODE_ENV === "production") {
    request.nextUrl.hostname = hostname;
    request.nextUrl.protocol = "https:";
  }

  if ((APEX_HOST !== null && hostname === APEX_HOST) || (!SINGLE_HOST && hostname === PUBLIC_HOST && isAppRoute(pathname))) {
    if (!["GET", "HEAD"].includes(request.method)) return new NextResponse("Wrong host", { status: 421 });
    // OAuth callback parameters must never be forwarded to another host.
    if (pathname === "/api/auth" || pathname.startsWith("/api/auth/")) return new NextResponse("Wrong host", { status: 421 });
    const origin = hostname === APEX_HOST ? PUBLIC_ORIGIN : APP_ORIGIN;
    const destination = new URL(origin);
    destination.pathname = pathname;
    destination.search = search;
    return NextResponse.redirect(destination, 302);
  }
  if (!SINGLE_HOST && hostname === APP_HOST && pathname === "/") {
    return NextResponse.redirect(new URL("/dashboard", APP_ORIGIN));
  }
  // Auth.js types this wrapper as a route handler although its runtime also
  // supports Next proxy events; retain the real event for middleware execution.
  const response = await authenticatedProxy(request, event as unknown as Parameters<typeof authenticatedProxy>[1]);
  if (!response) return response;
  if (response.status === 409 || response.headers.has(SESSION_PENDING_HEADER)) {
    // Never overwrite the winner's cookie with a losing request's stale JWT.
    response.headers.delete("set-cookie");
    return response;
  }
  if (response.headers.has("location")) return response;
  const changes = response.headers.getSetCookie().map(value => value.split(";", 1)[0]);
  if (!changes.some(value => value.includes("authjs.session-token"))) return response;
  const headers = new Headers(request.headers);
  const cookies = new Map((headers.get("cookie") ?? "").split(/;\s*/).filter(Boolean).map(value => {
    const index = value.indexOf("="); return [value.slice(0, index), value.slice(index + 1)];
  }));
  for (const key of cookies.keys()) if (key.includes("authjs.session-token")) cookies.delete(key);
  for (const value of changes) {
    const index = value.indexOf("=");
    if (value.slice(index + 1)) cookies.set(value.slice(0, index), value.slice(index + 1));
  }
  headers.set("cookie", [...cookies].map(([key, value]) => `${key}=${value}`).join("; "));
  const forwarded = NextResponse.next({ request: { headers } });
  for (const [key, value] of response.headers) if (key !== "set-cookie") forwarded.headers.set(key, value);
  for (const value of response.headers.getSetCookie()) forwarded.headers.append("set-cookie", value);
  return forwarded;
}

export const config = {
  // `api/health$` (exact) is the container liveness probe; it carries no Host, session or redirect logic.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/health$|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
