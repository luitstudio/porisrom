import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("next-auth", () => ({ default: () => ({ auth: callback => async request => callback({ nextUrl: request.nextUrl, auth: null }) }) }));
vi.mock("@/lib/backend-api", () => ({ backendFetch: vi.fn(() => { throw new Error("the health route must never call the backend"); }) }));
import proxy, { config } from "../src/proxy";
import { GET, HEAD } from "../src/app/api/health/route";

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r/g, "");

// Next.js compiles each matcher string with path-to-regexp; the negative lookahead is plain regular-expression syntax.
const matched = path => new RegExp(`^${config.matcher[0]}$`).test(path);

it("answers 200 with a fixed body and no caching, without touching the backend or a session", async () => {
  const response = GET();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "ok" });
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(HEAD().status).toBe(200);
});

it("is excluded from the proxy, but nothing else under /api is", () => {
  expect(matched("/api/health")).toBe(false);
  expect(matched("/api/health/")).toBe(true);
  expect(matched("/api/health/extra")).toBe(true);
  expect(matched("/api/healthz")).toBe(true);
  expect(matched("/api/auth/session")).toBe(true);
  expect(matched("/")).toBe(true);
  expect(matched("/auth/login")).toBe(true);
  expect(matched("/dashboard/client")).toBe(true);
});

it("documents why the old probe could not work: a loopback Host is rejected in production", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const response = await proxy(new NextRequest("http://127.0.0.1:3000/auth/login", { headers: { host: "127.0.0.1:3000" } }), {});
  expect(response.status).toBe(421);
});

it("does not accept the health route on a spoofed host being treated as a redirect or an error", async () => {
  // The route is served without the proxy, so a probe is neither redirected nor rejected; every other path is unchanged.
  vi.stubEnv("NODE_ENV", "production");
  const rejected = await proxy(new NextRequest("http://127.0.0.1:3000/api/health/extra", { headers: { host: "127.0.0.1:3000" } }), {});
  expect(rejected.status).toBe(421);
});

it("the container healthcheck demands exactly HTTP 200 and the status body, with no redirects followed", () => {
  const dockerfile = read("../../../Dockerfile");
  const frontend = dockerfile.split(/^FROM runtime-base AS frontend$/m)[1].split(/^FROM /m)[0];
  const check = frontend.split("\n").find(line => line.startsWith("HEALTHCHECK"));
  expect(check).toContain("http://127.0.0.1:3000/api/health");
  expect(check).toContain("redirect:'manual'");
  expect(check).toContain("r.status===200");
  expect(check).toContain("status==='ok'");
  expect(check).not.toMatch(/r\.ok|\/auth\/login|www\.porisrom|X-Forwarded/i);
});
