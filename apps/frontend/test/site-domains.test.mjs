import { afterEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("next-auth", () => ({ default: () => ({ auth: callback => async request => callback({ nextUrl: request.nextUrl, auth: null }) }) }));
vi.mock("@/lib/backend-api", () => ({ backendFetch: vi.fn() }));

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
const load = async env => { vi.resetModules(); if (env !== undefined) vi.stubEnv("PORISROM_SITE_ENV", env); vi.stubEnv("NODE_ENV", "production"); return (await import("../src/proxy")).default; };

it("defaults to the production hostnames and rejects every unknown value instead of guessing", async () => {
  const { resolveSite } = await import("../src/lib/site-domains");
  expect(resolveSite(undefined).name).toBe("production");
  expect(resolveSite("  ").name).toBe("production");
  expect(resolveSite("staging").name).toBe("staging");
  for (const bad of ["prod", "Staging", "development", "staging,production", "*"]) expect(() => resolveSite(bad)).toThrow(/PORISROM_SITE_ENV/);
});

it("production keeps its exact behaviour: apex and www redirects, app root, and a host allowlist", async () => {
  const proxy = await load(undefined);
  expect((await proxy(new NextRequest("https://porisrom.com/about", { headers: { host: "porisrom.com" } }), {})).headers.get("location")).toBe("https://www.porisrom.com/about");
  expect((await proxy(new NextRequest("https://app.porisrom.com/", { headers: { host: "app.porisrom.com" } }), {})).headers.get("location")).toBe("https://app.porisrom.com/dashboard");
  expect((await proxy(new NextRequest("https://staging.porisrom.com/", { headers: { host: "staging.porisrom.com" } }), {})).status).toBe(421);
});

it("staging serves only its own host, never redirects to production, and has no www/app split", async () => {
  const proxy = await load("staging");
  const landing = await proxy(new NextRequest("https://staging.porisrom.com/", { headers: { host: "staging.porisrom.com" } }), {});
  expect(landing.headers.get("location")).toBeNull();
  const login = await proxy(new NextRequest("https://staging.porisrom.com/auth/login", { headers: { host: "staging.porisrom.com" } }), {});
  expect(login.headers.get("location")).toBeNull();
  const dashboard = await proxy(new NextRequest("https://staging.porisrom.com/dashboard/client", { headers: { host: "staging.porisrom.com" } }), {});
  expect(new URL(dashboard.headers.get("location")).origin).toBe("https://staging.porisrom.com");
  for (const host of ["app.porisrom.com", "www.porisrom.com", "porisrom.com", "attacker.example"]) {
    expect((await proxy(new NextRequest(`https://${host}/`, { headers: { host } }), {})).status, host).toBe(421);
  }
});

it("a spoofed forwarded host cannot select the staging or production origin", async () => {
  const proxy = await load("staging");
  const response = await proxy(new NextRequest("https://staging.porisrom.com/dashboard", { headers: { host: "staging.porisrom.com", "x-forwarded-host": "app.porisrom.com" } }), {});
  expect(new URL(response.headers.get("location")).origin).toBe("https://staging.porisrom.com");
});

it("the staging override sets the site environment for the frontend only", async () => {
  const { readFileSync } = await import("node:fs");
  const staging = readFileSync(new URL("../../../deploy/compose.vps-staging.yml", import.meta.url), "utf8").replace(/\r/g, "");
  expect(staging).toMatch(/frontend:[\s\S]*?environment:[\s\S]*?PORISROM_SITE_ENV: staging/);
  const production = readFileSync(new URL("../../../deploy/compose.production.yml", import.meta.url), "utf8");
  expect(production).not.toContain("PORISROM_SITE_ENV");
});
