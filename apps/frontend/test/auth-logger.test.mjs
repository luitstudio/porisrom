import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { authLogger } from "../src/lib/auth-logger";

const SECRETS = ["state-value-abc123", "pkce-verifier-xyz", "nonce-qwe", "__Secure-authjs.state=cookiesecret", "eyJhbGciOi.tokenbody.sig", "client-secret-value"];

describe("Auth.js logging", () => {
  it("never writes state, PKCE, nonce, cookies, tokens or stack traces", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const error = Object.assign(new Error(`state mismatch ${SECRETS.join(" ")}`), { name: "InvalidCheck", type: "InvalidCheck", cause: { err: SECRETS, providerResponse: SECRETS.join() }, stack: SECRETS.join() });
    authLogger.error(error);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    authLogger.warn(`debug-enabled ${SECRETS[0]}`);
    authLogger.debug();
    const written = JSON.stringify([...spy.mock.calls, ...warn.mock.calls]);
    for (const secret of SECRETS) expect(written).not.toContain(secret);
    expect(JSON.parse(spy.mock.calls[0][0])).toEqual({ event: "authjs_error", name: "InvalidCheck", type: "InvalidCheck" });
    expect(JSON.parse(warn.mock.calls[0][0])).toEqual({ event: "authjs_warning", code: "unknown" });
    spy.mockRestore(); warn.mockRestore();
  });

  it("drops names that are not plain identifiers and handles non-Error values", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    authLogger.error({ name: "bad name with spaces state=abc", type: "x".repeat(200) });
    authLogger.error("a string with a token eyJhbGciOi");
    authLogger.error(null);
    for (const call of spy.mock.calls) expect(JSON.parse(call[0])).toEqual({ event: "authjs_error", name: "Error" });
    spy.mockRestore();
  });

  it("is wired into every Auth.js configuration with debug disabled, and OAuth checks stay on", () => {
    const config = readFileSync(new URL("../src/auth.config.ts", import.meta.url), "utf8");
    expect(config).toMatch(/debug: false,\s*\n\s*logger: authLogger/);
    const auth = readFileSync(new URL("../src/auth.ts", import.meta.url), "utf8");
    expect(auth).not.toMatch(/debug\s*:\s*true/); expect(auth).toContain("GOOGLE_OIDC_CHECKS");
    expect(readFileSync(new URL("../src/lib/google-oidc-security.ts", import.meta.url), "utf8")).toContain('["state", "pkce", "nonce"]');
  });

  it("the application code logs no raw errors, requests or tokens on the authentication paths", () => {
    const auth = readFileSync(new URL("../src/auth.ts", import.meta.url), "utf8");
    const calls = auth.split("\n").filter((line) => /console\.(warn|error)\(/.test(line)).map((line) => line.trim().replace(/;$/, ""));
    expect(calls.sort()).toEqual([
      'console.error("Backend login failed during authorize()")',
      "console.warn(JSON.stringify(diagnostic))",
      "console.warn(googleDiagnosticLogPayload(diagnostic))",
    ].sort());
  });
});
