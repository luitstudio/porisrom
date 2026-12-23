import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {} }));
vi.mock("@/auth", () => ({ signIn: vi.fn() }));
vi.mock("@/lib/backend-api", () => ({ backendFetch: vi.fn(), BackendApiError: class extends Error { constructor(status, message) { super(message); this.status = status; } } }));
const jar = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));
import { signIn } from "@/auth";
import { backendFetch, BackendApiError } from "@/lib/backend-api";
import { AuthError } from "next-auth";
import { connectGoogleAction, loginAction, signupAction } from "../src/app/auth/actions";
import { authErrorMessage, googleFailurePath, loginRejection } from "../src/lib/auth-errors";
import { challengeEmail, googleConnectCookieOptions, googleConnectPath, linkChallengeFrom, returnPathFromCallbackCookie } from "../src/lib/google-connect";
const form = { email: " Synthetic@example.test ", password: "Synthetic-test-only!" };
const rejected = code => Object.assign(new AuthError("Synthetic credential rejection"), { code });
beforeEach(() => { vi.resetAllMocks(); });

describe("password login", () => {
  it("logs in only through Credentials without issuing a discarded preflight session", async () => {
    expect(await loginAction(form)).toEqual({ redirectTo: "/dashboard" });
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(signIn).toHaveBeenCalledWith("credentials", { email: "synthetic@example.test", password: form.password, redirect: false });
    expect(backendFetch).not.toHaveBeenCalled();
  });
  it("does not authenticate invalid form data", async () => {
    expect(await loginAction({ ...form, email: "invalid" })).toHaveProperty("error");
    expect(signIn).not.toHaveBeenCalled();
  });
  it("returns to a same-site destination and ignores every other one", async () => {
    expect(await loginAction({ ...form, from: "/freelancers/abc?tab=work" })).toEqual({ redirectTo: "/freelancers/abc?tab=work" });
    for (const from of ["https://attacker.example", "//attacker.example", "/\\attacker.example", "/auth/login", "/api/auth/signout"]) {
      expect(await loginAction({ ...form, from })).toEqual({ redirectTo: "/dashboard" });
    }
  });
  it("reports rejected credentials without saying whether the email exists", async () => {
    signIn.mockRejectedValueOnce(rejected("invalid"));
    const { error } = await loginAction(form);
    expect(error).toContain("Incorrect email or password");
    expect(error).not.toMatch(/not (found|registered)|no account/i);
  });
  it("explains rate limits, inactive accounts and outages", async () => {
    signIn.mockRejectedValueOnce(rejected("rate_limited")).mockRejectedValueOnce(rejected("inactive")).mockRejectedValueOnce(rejected("unavailable"));
    expect((await loginAction(form)).error).toContain("Too many attempts");
    expect((await loginAction(form)).error).toContain("isn’t active");
    expect((await loginAction(form)).error).toContain("couldn’t reach");
  });
});

describe("password signup", () => {
  it("creates a pending account and revokes the transient session before Credentials sign-in", async () => {
    backendFetch.mockResolvedValueOnce({ accessToken: "synthetic-registration", refreshToken: "synthetic-registration-refresh" }).mockResolvedValueOnce({ success: true });
    expect(await signupAction(form)).toEqual({ redirectTo: "/onboarding" });
    // Name, account type and consent are captured by activation, so none may be assumed here.
    expect(backendFetch).toHaveBeenNthCalledWith(1, "/auth/signup", { method: "POST", body: { email: "synthetic@example.test", password: form.password } });
    expect(backendFetch).toHaveBeenLastCalledWith("/auth/logout", { method: "POST", accessToken: "synthetic-registration", body: { refreshToken: "synthetic-registration-refresh" } });
    expect(backendFetch.mock.invocationCallOrder[1]).toBeLessThan(signIn.mock.invocationCallOrder[0]);
  });
  it("answers a registered email like any other rejected signup", async () => {
    backendFetch.mockRejectedValueOnce(new BackendApiError(409, "exists")).mockRejectedValueOnce(new BackendApiError(400, "bad"));
    const taken = await signupAction(form);
    expect(taken).toEqual(await signupAction(form));
    expect(taken.error).not.toMatch(/already|in use/i);
    expect(signIn).not.toHaveBeenCalled();
  });
  it("does not claim registration-session revocation if it failed", async () => {
    backendFetch.mockResolvedValueOnce({ accessToken: "a", refreshToken: "b" }).mockRejectedValueOnce(Error("Synthetic outage"));
    expect((await signupAction(form)).error).toContain("account was created");
    expect(signIn).not.toHaveBeenCalled();
  });
});

describe("connecting Google with an existing password", () => {
  it("signs in with the stored challenge, forgets it and continues to the intended page", async () => {
    jar.get.mockReturnValue({ value: "synthetic-challenge" });
    expect(await connectGoogleAction({ password: "pw", from: "/freelancers/abc" })).toEqual({ redirectTo: "/freelancers/abc" });
    expect(signIn).toHaveBeenCalledWith("google-connect", { challenge: "synthetic-challenge", password: "pw", redirect: false });
    expect(jar.set).toHaveBeenCalledWith("porisrom_google_connect", "", expect.objectContaining({ maxAge: 0, path: "/auth" }));
    expect(await connectGoogleAction({ password: "pw", from: "//attacker.example" })).toEqual({ redirectTo: "/dashboard" });
  });
  it("keeps the step after a wrong password and restarts when the challenge is gone", async () => {
    jar.get.mockReturnValue({ value: "synthetic-challenge" });
    signIn.mockRejectedValueOnce(rejected("invalid"));
    expect((await connectGoogleAction({ password: "pw" })).error).toContain("password isn’t right");
    expect(jar.set).not.toHaveBeenCalled();
    signIn.mockRejectedValueOnce(rejected("expired"));
    const restart = { redirectTo: "/auth/login?error=google_connect_expired&from=%2Fsafety" };
    expect(await connectGoogleAction({ password: "pw", from: "/safety" })).toEqual(restart);
    jar.get.mockReturnValue(undefined);
    expect(await connectGoogleAction({ password: "pw", from: "/safety" })).toEqual(restart);
  });
  it("keeps the challenge out of URLs and scripts, and preserves only safe destinations", () => {
    expect(googleConnectCookieOptions()).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/auth", maxAge: 600 });
    expect(linkChallengeFrom({ linkChallenge: "x" })).toBe("x");
    expect(linkChallengeFrom({ message: "x" })).toBeNull();
    const cookie = url => `a=b; authjs.callback-url=${encodeURIComponent(url)}`;
    expect(googleConnectPath(returnPathFromCallbackCookie(cookie("http://localhost:3000/auth/login?from=%2Ffreelancers%2Fabc")))).toBe("/auth/login?step=connect-google&from=%2Ffreelancers%2Fabc");
    expect(returnPathFromCallbackCookie(cookie("http://localhost:3000/auth/login?from=https%3A%2F%2Fattacker.example"))).toBeNull();
    expect(returnPathFromCallbackCookie(null)).toBeNull();
    const token = exp => `h.${Buffer.from(JSON.stringify({ email: "person@example.test", exp })).toString("base64url")}.s`;
    expect(challengeEmail(token(Date.now() / 1000 + 60))).toBe("person@example.test");
    expect(challengeEmail(token(1))).toBeNull();
    expect(challengeEmail("garbage")).toBeNull();
  });
});

it("reports an inactive account only when the backend says so, not for a 403 from a proxy in between", () => {
  expect(loginRejection(new BackendApiError(403, "Account is not active"))).toBe("inactive");
  // An empty edge response reaches the client as this generic message.
  expect(loginRejection(new BackendApiError(403, "Request failed"))).toBe("unavailable");
  expect(loginRejection(new BackendApiError(401, "Invalid credentials"))).toBe("invalid");
  expect(loginRejection(new BackendApiError(429, "slow down"))).toBe("rate_limited");
  expect(loginRejection(new BackendApiError(502, "bad gateway"))).toBe("unavailable");
  expect(loginRejection(new Error("offline"))).toBe("unavailable");
  expect(googleFailurePath("backend_rejected")).toBe("/auth/login?error=google_unavailable");
});

it("never echoes an unknown error code from the address bar", () => {
  expect(authErrorMessage("google_link_required")).toContain("already has a Porisrom password");
  expect(authErrorMessage("<script>constructor")).toBe("We couldn’t sign you in. Please try again.");
  expect(authErrorMessage("constructor")).toBe("We couldn’t sign you in. Please try again.");
  expect(authErrorMessage(undefined)).toBeNull();
});
