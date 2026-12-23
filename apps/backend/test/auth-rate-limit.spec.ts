import { HttpException } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import type { JwtService } from "@nestjs/jwt";
import bcrypt from "bcryptjs";
import { describe, expect, it, vi } from "vitest";

import { AuthService } from "../src/auth/auth.service";
import { AuthRateLimitGuard } from "../src/auth/guards/auth-rate-limit.guard";
import type { PrismaService } from "../src/prisma/prisma.service";

function context(path: string, body: object, ip = "127.0.0.1") {
  return {
    switchToHttp: () => ({ getRequest: () => ({ route: { path }, path, body, cookies: {}, ip }) }),
  } as never;
}

function authService(db: object) {
  const jwt = {
    decode: vi.fn(() => ({ exp: Math.floor(Date.now() / 1000) + 604800 })),
    sign: vi.fn().mockReturnValueOnce("access-token").mockReturnValueOnce("refresh-token"),
  };
  const config = { getOrThrow: vi.fn().mockReturnValue("secret"), get: vi.fn() };
  return new AuthService(
    { db } as unknown as PrismaService,
    jwt as unknown as JwtService,
    config as unknown as ConfigService,
  );
}

describe("auth rate limiting", () => {
  it.each([
    ["/signup", { email: "person@example.com" }, 5],
    ["/login", { email: "person@example.com" }, 10],
    ["/google", {}, 10],
    ["/refresh", { refreshToken: "refresh-token" }, 30],
  ] as const)("limits %s after its configured allowance", (path, body, allowance) => {
    const guard = new AuthRateLimitGuard();
    for (let attempt = 0; attempt < allowance; attempt += 1) {
      expect(guard.canActivate(context(path, body))).toBe(true);
    }

    expect(() => guard.canActivate(context(path, body))).toThrow(HttpException);
    try {
      guard.canActivate(context(path, body));
    } catch (error) {
      expect((error as HttpException).getStatus()).toBe(429);
      expect((error as HttpException).message).not.toContain("person@example.com");
      expect((error as HttpException).message).not.toContain("refresh-token");
    }
  });

  it("limits Google sign-in and logout per account, not across everyone behind the marketplace server", () => {
    const guard = new AuthRateLimitGuard();
    const idToken = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub })).toString("base64url")}.s`;
    for (let attempt = 0; attempt < 10; attempt += 1) guard.canActivate(context("/google", { idToken: idToken("first") }));
    expect(() => guard.canActivate(context("/google", { idToken: idToken("first") }))).toThrow(HttpException);
    expect(guard.canActivate(context("/google", { idToken: idToken("second") }))).toBe(true);
    for (let attempt = 0; attempt < 30; attempt += 1) guard.canActivate(context("/logout", { refreshToken: "first" }));
    expect(guard.canActivate(context("/logout", { refreshToken: "second" }))).toBe(true);
  });

  it("keeps separate account limits independent", () => {
    const guard = new AuthRateLimitGuard();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      guard.canActivate(context("/login", { email: "first@example.com" }));
    }

    expect(guard.canActivate(context("/login", { email: "second@example.com" }))).toBe(true);
  });

  it.each(["/auth/login", "auth/login", "/api/auth/login"] as const)("normalizes mounted route path %s", (path) => {
    const guard = new AuthRateLimitGuard();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect(guard.canActivate(context(path, { email: "person@example.com" }))).toBe(true);
    }

    expect(() => guard.canActivate(context(path, { email: "person@example.com" }))).toThrow(HttpException);
  });
});

describe("existing auth behavior", () => {
  it("still signs up a valid user", async () => {
    const created = {
      id: "user-1",
      name: "New User",
      email: "new@example.com",
      passwordHash: "hash",
      role: "client",
      status: "active",
      isOnboarded: false,
      profileCompleteness: 0,
    };
    const service = authService({
      user: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue(created),
      },
      authSession: { create: vi.fn() },
    });

    await expect(
      service.signup({
        name: "New User",
        email: "new@example.com",
        password: "valid-pass",
        role: "client",
        acceptedTerms: true,
      }),
    ).resolves.toMatchObject({
      user: { id: "user-1", email: "new@example.com", role: "client" },
      accessToken: "access-token",
      refreshToken: "refresh-token",
    });
    expect(service["prisma"].db.authSession.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: "user-1",
          tokenHash: expect.any(String),
          expiresAt: expect.any(Date),
        }),
      }),
    );
  });

  it("still logs in a valid active user", async () => {
    const passwordHash = await bcrypt.hash("valid-pass", 4);
    const service = authService({
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: "user-1",
          name: "Existing User",
          email: "existing@example.com",
          passwordHash,
          role: "freelancer",
          status: "active",
          isOnboarded: true,
          profileCompleteness: 100,
        }),
      },
      authSession: { create: vi.fn() },
    });

    await expect(
      service.login({ email: "existing@example.com", password: "valid-pass" }),
    ).resolves.toMatchObject({
      user: { id: "user-1", email: "existing@example.com", role: "freelancer" },
      accessToken: "access-token",
      refreshToken: "refresh-token",
    });
    expect(service["prisma"].db.authSession.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: "user-1",
          tokenHash: expect.any(String),
          expiresAt: expect.any(Date),
        }),
      }),
    );
  });
});
