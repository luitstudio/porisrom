import express from "express";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { API_SECURITY_HEADERS, securityHeaders } from "../src/security-headers";

let server: ReturnType<ReturnType<typeof express>["listen"]> | undefined;
afterEach(() => new Promise<void>(done => (server ? server.close(() => done()) : done())));

async function start(configure: (app: express.Express) => void = () => undefined) {
  const app = express();
  app.disable("x-powered-by");
  app.use(securityHeaders());
  configure(app);
  app.get("/ok", (_request, response) => { response.json({ status: "ok" }); });
  await new Promise<void>(done => { server = app.listen(0, "127.0.0.1", () => done()); });
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

describe("API security header baseline", () => {
  it("sets the conservative baseline on every response and never advertises Express", async () => {
    const response = await fetch(`${await start()}/ok`);
    for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) expect(response.headers.get(name)).toBe(value);
    expect(response.headers.get("x-powered-by")).toBeNull();
  });

  it("also covers error and not-found responses", async () => {
    const response = await fetch(`${await start()}/missing`);
    expect(response.status).toBe(404);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("does not override or duplicate a header a handler already chose", async () => {
    const base = await start(app => app.get("/frame", (_request, response) => { response.setHeader("X-Frame-Options", "SAMEORIGIN"); response.send("ok"); }));
    const response = await fetch(`${base}/frame`);
    expect(response.headers.get("x-frame-options")).toBe("SAMEORIGIN");
  });

  it("deliberately omits headers that need a confirmed deployment topology", () => {
    for (const name of ["Strict-Transport-Security", "Content-Security-Policy", "Cross-Origin-Resource-Policy"]) expect(API_SECURITY_HEADERS[name]).toBeUndefined();
  });
});
