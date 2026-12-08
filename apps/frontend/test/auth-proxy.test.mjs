import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const state = vi.hoisted(() => ({ session: {}, cookie: "authjs.session-token=synthetic-new; Path=/; HttpOnly" }));
vi.mock("next-auth", () => ({ default: () => ({ auth: callback => async request => {
  const response = await callback({ nextUrl: request.nextUrl, auth: state.session });
  if (state.cookie) response.headers.append("Set-Cookie", state.cookie);
  return response;
} }) }));
vi.mock("@/lib/backend-api", () => ({ backendFetch: vi.fn() }));
import proxy from "../src/proxy";
import { backendFetch } from "@/lib/backend-api";
import { GET as googleLinkResult } from "../src/app/auth/google-link-result/route";
import { createGoogleLinkIntent, GOOGLE_LINK_INTENT_COOKIE } from "@/lib/google-link-intent";

beforeEach(() => {
  state.session = { user: { role: "client", isOnboarded: true }, accessToken: "synthetic-new" };
  state.cookie = "authjs.session-token=synthetic-new; Path=/; HttpOnly";
  vi.mocked(backendFetch).mockResolvedValue({ role: "client", isOnboarded: true });
});
afterEach(() => vi.unstubAllEnvs());

it("forwards the refreshed cookie to read-only rendering as well as the browser", async () => {
  const request = new NextRequest("https://synthetic.example/dashboard/client", { headers: { cookie: "authjs.session-token=stale; unrelated=preserved" } });
  const response = await proxy(request, {});
  expect(response.headers.get("x-middleware-request-cookie")).toContain("authjs.session-token=synthetic-new");
  expect(response.headers.get("x-middleware-request-cookie")).toContain("unrelated=preserved");
  expect(response.headers.get("x-middleware-request-cookie")).not.toContain("stale");
  expect(response.headers.get("set-cookie")).toContain("synthetic-new");
});

it("does not overwrite a winner's cookie when proxy refresh loses", async () => {
  state.session.error = "RefreshPending";
  const response = await proxy(new NextRequest("https://synthetic.example/dashboard/client"), {});
  expect(response.status).toBe(409);
  expect(response.headers.get("set-cookie")).toBeNull();
});

it("allows login after refresh revocation instead of redirecting back to a broken dashboard", async () => {
  state.session.error = "RefreshFailed";
  const response = await proxy(new NextRequest("https://synthetic.example/auth/login"), {});
  expect(response.headers.get("location")).toBeNull();
});

it("allows login when an otherwise unexpired cached JWT belongs to a revoked backend session", async () => {
  backendFetch.mockRejectedValueOnce(new Error("Unauthorized"));
  const response = await proxy(new NextRequest("https://synthetic.example/auth/login"), {});
  expect(response.headers.get("location")).toBeNull();
});

it("uses the backend role for dashboard routing when the Auth.js JWT role is stale", async () => {
  state.session = { user: { role: "client", isOnboarded: true }, accessToken: "synthetic-new" };
  backendFetch.mockResolvedValueOnce({ role: "freelancer", isOnboarded: true });
  const response = await proxy(new NextRequest("https://synthetic.example/dashboard/client"), {});
  expect(response.headers.get("location")).toBe("https://synthetic.example/dashboard/freelancer");
});

it("keeps the public landing page and sends public application routes to the app host", async () => {
  expect((await proxy(new NextRequest("https://www.porisrom.com/"), {})).headers.get("location")).toBeNull();
  const response = await proxy(new NextRequest("https://www.porisrom.com/dashboard/client?tab=work"), {});
  expect(response.headers.get("location")).toBe("https://app.porisrom.com/dashboard/client?tab=work");
});

it("redirects apex paths to the fixed public origin", async () => {
  const response = await proxy(new NextRequest("https://porisrom.com/about?q=one"), {});
  expect(response.headers.get("location")).toBe("https://www.porisrom.com/about?q=one");
});

it("routes app root through the protected dashboard and unauthenticated visitors to login", async () => {
  expect((await proxy(new NextRequest("https://app.porisrom.com/"), {})).headers.get("location")).toBe("https://app.porisrom.com/dashboard");
  state.session = null;
  const response = await proxy(new NextRequest("https://app.porisrom.com/dashboard/client"), {});
  expect(response.headers.get("location")).toBe("https://app.porisrom.com/auth/login?from=%2Fdashboard%2Fclient");
});

it("does not forward public-host authentication POSTs", async () => {
  const response = await proxy(new NextRequest("https://www.porisrom.com/api/auth/signin", { method: "POST" }), {});
  expect(response.status).toBe(421);
});

it("does not redirect OAuth callback parameters from the public host", async () => {
  const response = await proxy(new NextRequest("https://www.porisrom.com/api/auth/callback/google?code=example"), {});
  expect(response.status).toBe(421);
  expect(response.headers.get("location")).toBeNull();
});

it("rejects unknown production hosts even when a forwarded host claims to be trusted", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const response = await proxy(new NextRequest("https://attacker.example/dashboard", { headers: { "x-forwarded-host": "app.porisrom.com" } }), {});
  expect(response.status).toBe(421);
});

it("does not use a forwarded host to select the apex redirect destination", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const response = await proxy(new NextRequest("https://porisrom.com/about?next=https://attacker.example", { headers: { "x-forwarded-host": "attacker.example" } }), {});
  expect(new URL(response.headers.get("location")).origin).toBe("https://www.porisrom.com");
});

it.each(["linked", "identity_in_use", "expired_or_invalid"])("passes the authenticated link result %s to the handler and clears the app cookie", async result => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("AUTH_SECRET", "test-only-secret");
  const intent = createGoogleLinkIntent({ userId: "user", sessionId: "session", returnPath: "/dashboard/client/settings", nonce: "nonce" });
  const request = new NextRequest(`https://app.porisrom.com/auth/google-link-result?result=${result}`, { headers: { cookie: `${GOOGLE_LINK_INTENT_COOKIE}=${intent}` } });
  const response = await proxy(request, {});
  expect(response.headers.get("location")).toBeNull();
  expect(response.headers.get("x-middleware-next")).toBe("1");
  const handled = googleLinkResult(request);
  expect(handled.headers.get("location")).toBe(`https://app.porisrom.com/dashboard/client/settings?googleLink=${result}`);
  const cookie = handled.headers.get("set-cookie");
  expect(cookie).toContain(`${GOOGLE_LINK_INTENT_COOKIE}=`);
  expect(cookie).toMatch(/Max-Age=0/i);
  expect(cookie).toMatch(/Path=\//i);
  expect(cookie).toMatch(/HttpOnly/i);
  expect(cookie).toMatch(/Secure/i);
  expect(cookie).toMatch(/SameSite=lax/i);
  expect(cookie).not.toMatch(/Domain=/i);
});

it("lets unauthenticated result requests clear an invalid intent before the dashboard gate", async () => {
  state.session = null;
  const request = new NextRequest("https://app.porisrom.com/auth/google-link-result?result=https://attacker.example", { headers: { cookie: `${GOOGLE_LINK_INTENT_COOKIE}=invalid` } });
  expect((await proxy(request, {})).headers.get("location")).toBeNull();
  const handled = googleLinkResult(request);
  expect(handled.headers.get("location")).toBe("https://app.porisrom.com/dashboard/freelancer/settings?googleLink=unavailable");
  expect(handled.headers.get("set-cookie")).toMatch(/Max-Age=0/i);
  expect((await proxy(new NextRequest(handled.headers.get("location")), {})).headers.get("location")).toContain("/auth/login?");
});

it("still redirects authenticated login, signup and similarly named auth paths", async () => {
  for (const path of ["/auth/login", "/auth/signup", "/auth/google-link-result/other"]) {
    const response = await proxy(new NextRequest(`https://app.porisrom.com${path}`), {});
    expect(response.headers.get("location")).toBe("https://app.porisrom.com/dashboard/client");
  }
});

it("keeps result requests on the canonical app host", async () => {
  const response = await proxy(new NextRequest("https://www.porisrom.com/auth/google-link-result?result=linked"), {});
  expect(response.headers.get("location")).toBe("https://app.porisrom.com/auth/google-link-result?result=linked");
});

it("allows the app-host Google OAuth callback to reach Auth.js", async () => {
  const response = await proxy(new NextRequest("https://app.porisrom.com/api/auth/callback/google?code=synthetic&state=synthetic"), {});
  expect(response.headers.get("location")).toBeNull();
  expect(response.headers.get("x-middleware-next")).toBe("1");
});

it("retains refresh-pending protection on the result path", async () => {
  state.session.error = "RefreshPending";
  const response = await proxy(new NextRequest("https://app.porisrom.com/auth/google-link-result?result=linked"), {});
  expect(response.status).toBe(409);
  expect(response.headers.get("set-cookie")).toBeNull();
});

it("accepts the validated Host header when standalone Next.js uses 0.0.0.0", async () => {
  vi.stubEnv("NODE_ENV", "production");

  const request = new NextRequest("http://0.0.0.0:3000/", {
    headers: {
      host: "www.porisrom.com",
      "x-forwarded-host": "www.porisrom.com",
      "x-forwarded-proto": "https",
    },
  });

  const response = await proxy(request, {});
  expect(response.status).toBe(200);
  expect(response.headers.get("location")).toBeNull();
});

it("rejects a malicious Host even when forwarded headers claim a trusted domain", async () => {
  vi.stubEnv("NODE_ENV", "production");

  const request = new NextRequest("http://0.0.0.0:3000/", {
    headers: {
      host: "attacker.example",
      "x-forwarded-host": "app.porisrom.com",
      "x-forwarded-proto": "https",
    },
  });

  const response = await proxy(request, {});
  expect(response.status).toBe(421);
});

it("keeps Google linking completion on the app domain when the runtime URL is 0.0.0.0", () => {
  vi.stubEnv("NODE_ENV", "production");

  const request = new NextRequest(
    "http://0.0.0.0:3000/auth/google-link-result?result=session_changed",
  );

  const response = googleLinkResult(request);

  expect(response.status).toBe(307);
  expect(response.headers.get("location")).toBe(
    "https://app.porisrom.com/dashboard/freelancer/settings?googleLink=session_changed",
  );
});
