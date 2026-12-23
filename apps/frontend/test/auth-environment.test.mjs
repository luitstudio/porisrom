import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const state = vi.hoisted(() => ({ session: null }));
vi.mock("next-auth", () => ({ default: () => ({ auth: callback => async request => callback(Object.assign(request, { auth: state.session })) }) }));
vi.mock("@/lib/backend-api", () => ({ backendFetch: vi.fn(), BackendApiError: class extends Error {} }));

const PRODUCTION = /(www|app)\.porisrom\.com|\/\/porisrom\.com/;
const load = async env => {
  vi.resetModules();
  vi.stubEnv("PORISROM_SITE_ENV", env); vi.stubEnv("NODE_ENV", "production");
  const { backendFetch } = await import("@/lib/backend-api");
  return { proxy: (await import("../src/proxy")).default, exit: (await import("../src/app/auth/exit/route")).GET, backendFetch };
};
const visit = (origin, path, headers = {}) => new NextRequest(`${origin}${path}`, { headers: { host: new URL(origin).host, ...headers } });
const location = response => response.headers.get("location");
const client = { user: { id: "u", role: "client", isOnboarded: true }, accessToken: "synthetic" };
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); state.session = null; });

describe("staging", () => {
  const origin = "https://staging.porisrom.com";
  it("never redirects to a production host, signed in or out", async () => {
    const { proxy, backendFetch } = await load("staging");
    for (const [session, me] of [[null], [client, { role: "client", isOnboarded: true }], [client, { role: null, isOnboarded: false }], [client, { role: "admin", isOnboarded: true }]]) {
      state.session = session;
      backendFetch.mockResolvedValue(me);
      for (const path of ["/", "/auth/login", "/auth/signup?from=/dashboard", "/auth/exit", "/dashboard", "/dashboard/freelancer", "/onboarding", "/freelancers", "/safety"]) {
        const target = location(await proxy(visit(origin, path), {}));
        if (target) expect(new URL(target).origin, `${path} -> ${target}`).toBe(origin);
      }
    }
  });
  it("leaves authentication for the staging homepage", async () => {
    expect(location((await load("staging")).exit(visit(origin, "/auth/exit")))).toBe(`${origin}/`);
  });
});

describe("production", () => {
  const app = "https://app.porisrom.com";
  it("moves login from the public host to the app host and leaves for the public homepage", async () => {
    const { proxy, exit } = await load("production");
    expect(location(await proxy(visit("https://www.porisrom.com", "/auth/login?from=%2Ffreelancers%2Fabc"), {}))).toBe(`${app}/auth/login?from=%2Ffreelancers%2Fabc`);
    // "/" on the app host leads to the dashboard and back to login, which is what signing out used to do.
    expect(location(await proxy(visit(app, "/auth/exit"), {}))).toBeNull();
    expect(location(exit(visit(app, "/auth/exit")))).toBe("https://www.porisrom.com/");
  });
  it("does not leave while still signed in", async () => {
    const { proxy, backendFetch } = await load("production");
    state.session = client; backendFetch.mockResolvedValue({ role: "client", isOnboarded: true });
    expect(location(await proxy(visit(app, "/auth/login"), {}))).toBe(`${app}/dashboard/client`);
  });
});

describe("return destinations", () => {
  const app = "https://app.porisrom.com";
  it("keeps the full intended path through login", async () => {
    const { proxy } = await load("production");
    expect(location(await proxy(visit(app, "/dashboard/client/messages?id=1"), {}))).toBe(`${app}/auth/login?from=${encodeURIComponent("/dashboard/client/messages?id=1")}`);
  });
  it("continues to a safe destination, but sends unfinished accounts to onboarding first", async () => {
    const { proxy, backendFetch } = await load("production");
    state.session = client;
    const go = async (from, me) => { backendFetch.mockResolvedValue(me); return location(await proxy(visit(app, `/auth/login?from=${encodeURIComponent(from)}`), {})); };
    expect(await go("/freelancers/abc", { role: "client", isOnboarded: true })).toBe(`${app}/freelancers/abc`);
    expect(await go("/freelancers/abc", { role: null, isOnboarded: false })).toBe(`${app}/onboarding`);
    for (const bad of ["https://attacker.example", "//attacker.example", "/\\attacker.example", "/dashboard/../auth/login", "/freelancers/..//attacker.example"]) {
      expect(await go(bad, { role: "client", isOnboarded: true }), bad).toBe(`${app}/dashboard/client`);
    }
  });
});

describe("session renewal in progress", () => {
  it("gives a page navigation a page that retries, and scripts a JSON answer", async () => {
    const { proxy } = await load("staging");
    state.session = { ...client, error: "RefreshPending" };
    const page = await proxy(visit("https://staging.porisrom.com", "/dashboard", { accept: "text/html" }), {});
    expect(page.status).toBe(409);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(await page.text()).toContain('http-equiv="refresh"');
    const script = await proxy(visit("https://staging.porisrom.com", "/dashboard", { rsc: "1", accept: "text/html" }), {});
    expect(script.headers.get("content-type")).toContain("application/json");
  });
  it("does not report the browser as signed out", async () => {
    const { proxy } = await load("staging");
    state.session = { ...client, error: "RefreshPending" };
    const response = await proxy(visit("https://staging.porisrom.com", "/api/auth/session"), {});
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});

it("keeps environment hosts out of code that runs in the browser", () => {
  const root = fileURLToPath(new URL("../src", import.meta.url));
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(name => /\.tsx?$/.test(name)).map(name => name.replaceAll("\\", "/"));
  expect(files.length).toBeGreaterThan(100);
  expect(readFileSync(join(root, "lib/site-domains.ts"), "utf8")).toMatch(/^import "server-only";/);
  for (const name of files) {
    const source = readFileSync(join(root, name), "utf8");
    if (name !== "lib/site-domains.ts") expect(source, `${name} hardcodes a production host`).not.toMatch(PRODUCTION);
    if (/^\s*"use client"/.test(source)) expect(source, `${name} resolves the environment in the browser`).not.toContain("site-domains");
  }
});
