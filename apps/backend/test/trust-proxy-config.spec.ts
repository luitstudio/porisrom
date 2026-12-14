import express from "express";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { resolveTrustProxy } from "../src/trust-proxy";

let server: ReturnType<ReturnType<typeof express>["listen"]> | undefined;
afterEach(() => new Promise<void>(done => (server ? server.close(() => done()) : done())));

async function ipSeenBy(setting: string | undefined, forwarded?: string) {
  const app = express();
  app.set("trust proxy", resolveTrustProxy(setting));
  app.get("/ip", (request, response) => { response.json({ ip: request.ip }); });
  await new Promise<void>(done => { server = app.listen(0, "127.0.0.1", () => done()); });
  const port = (server!.address() as AddressInfo).port;
  const response = await fetch(`http://127.0.0.1:${port}/ip`, { headers: forwarded ? { "X-Forwarded-For": forwarded } : {} });
  return ((await response.json()) as { ip: string }).ip;
}
const loopback = /^(::ffff:)?127\.0\.0\.1$/;

describe("TRUSTED_PROXY parsing", () => {
  it("is disabled by default", () => {
    for (const value of [undefined, "", "  ", "disabled", "DISABLED"]) expect(resolveTrustProxy(value)).toBe(false);
  });
  it("accepts a bounded hop count and narrow exact peers", () => {
    expect(resolveTrustProxy("hops:1")).toBe(1);
    expect(resolveTrustProxy("172.18.0.1")).toEqual(["172.18.0.1"]);
    expect(resolveTrustProxy("172.18.0.0/16, 10.1.2.3, fd00:1:2:3::/64")).toEqual(["172.18.0.0/16", "10.1.2.3", "fd00:1:2:3::/64"]);
  });
  it("rejects permissive, keyword and malformed values at start-up", () => {
    for (const value of ["true", "false", "1", "*", "loopback", "uniquelocal", "hops:0", "hops:4", "hops:-1", "0.0.0.0/0", "::/0", "10.0.0.0/8", "172.16.0.0/12", "172.18.0.0/33", "300.1.1.1", "1.2.3.4/", "1.2.3.4/16/1", "172.18.0.1,", "172.18.0.1,,10.1.1.1"]) {
      expect(() => resolveTrustProxy(value), value).toThrow();
    }
  });
});

describe("request.ip with the configured trust", () => {
  it("ignores spoofed X-Forwarded-For when disabled (direct requests)", async () => {
    expect(await ipSeenBy(undefined, "203.0.113.50")).toMatch(loopback);
  });
  it("hops:1 uses the entry appended by the proxy, not client-supplied ones", async () => {
    expect(await ipSeenBy("hops:1", "198.51.100.9, 203.0.113.50")).toBe("203.0.113.50");
  });
  it("a CIDR list honours the header only from a listed peer", async () => {
    expect(await ipSeenBy("127.0.0.1", "203.0.113.50")).toBe("203.0.113.50");
    expect(await ipSeenBy("172.18.0.1", "203.0.113.50")).toMatch(loopback);
    expect(await ipSeenBy("172.18.0.0/16", "198.51.100.9, 203.0.113.50")).toMatch(loopback);
  });
  it("a trusted proxy cannot be bypassed by a client prepending addresses", async () => {
    expect(await ipSeenBy("127.0.0.1", "10.9.9.9, 203.0.113.50")).toBe("203.0.113.50");
  });
});
