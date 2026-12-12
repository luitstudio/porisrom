import express from "express";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

let server: ReturnType<ReturnType<typeof express>["listen"]> | undefined;
afterEach(() => new Promise<void>(done => (server ? server.close(() => done()) : done())));

async function ipSeenBy(configure: (app: express.Express) => void, forwarded?: string) {
  const app = express();
  configure(app);
  app.get("/ip", (request, response) => { response.json({ ip: request.ip }); });
  await new Promise<void>(done => { server = app.listen(0, "127.0.0.1", () => done()); });
  const port = (server!.address() as AddressInfo).port;
  const response = await fetch(`http://127.0.0.1:${port}/ip`, { headers: forwarded ? { "X-Forwarded-For": forwarded } : {} });
  return ((await response.json()) as { ip: string }).ip;
}

const loopback = /^(::ffff:)?127\.0\.0\.1$/;

// Guards the secure default described in docs/SECURITY-HEADERS-AND-TRUSTED-PROXY.md. The auth rate limiter keys on
// request.ip, so a client-supplied X-Forwarded-For must never be believed unless a known proxy is configured.
describe("request.ip trust model (the backend does not set `trust proxy`)", () => {
  it("ignores a spoofed X-Forwarded-For by default", async () => {
    expect(await ipSeenBy(() => undefined, "203.0.113.50")).toMatch(loopback);
  });

  it("documents the future setting: trusting exactly one hop uses the entry that hop appended, not client-supplied ones", async () => {
    // Caddy appends the real peer address; a client may prepend anything. With one trusted hop the last entry wins.
    expect(await ipSeenBy(app => app.set("trust proxy", 1), "198.51.100.9, 203.0.113.50")).toBe("203.0.113.50");
  });

  it("does not honour forwarded headers from an untrusted peer even when a proxy range is configured", async () => {
    // Peer is 127.0.0.1; only the documented proxy address range is trusted, so the header is ignored.
    expect(await ipSeenBy(app => app.set("trust proxy", "10.0.0.0/8"), "203.0.113.50")).toMatch(loopback);
  });
});
