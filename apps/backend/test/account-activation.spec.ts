import { ConflictException, ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { describe, expect, it, vi } from "vitest";

import { AuthService } from "../src/auth/auth.service";
import { ActivateAccountDto } from "../src/auth/dto/activate-account.dto";
import { SignupDto } from "../src/auth/dto/signup.dto";

const user = { id: "user-1", name: "", email: "new@example.test", passwordHash: "hash", role: null, status: "active", isOnboarded: false, profileCompleteness: 0 };

function harness() {
  const db = {
    user: { findUnique: vi.fn(), create: vi.fn(async ({ data }: { data: object }) => ({ ...user, ...data })), updateMany: vi.fn() },
    authSession: { create: vi.fn() },
  };
  const jwt = { sign: vi.fn(() => "token"), decode: vi.fn(() => ({ exp: Math.floor(Date.now() / 1000) + 600 })) };
  const config = { getOrThrow: vi.fn(() => "secret"), get: vi.fn() };
  return { db, service: new AuthService({ db } as never, jwt as never, config as never) };
}
const errors = async (type: new () => object, value: object) => (await validate(plainToInstance(type, value))).map((error) => error.property);

describe("password signup", () => {
  it("creates a pending account without role or consent from an email and password", async () => {
    const { db, service } = harness();
    expect(await errors(SignupDto, { email: "new@example.test", password: "valid-pass" })).toEqual([]);
    await expect(service.signup({ email: "new@example.test", password: "valid-pass" })).resolves.toMatchObject({ user: { role: null, isOnboarded: false } });
    const { data } = db.user.create.mock.calls[0]![0];
    expect(data).toMatchObject({ role: null, name: "" });
    expect(data).not.toHaveProperty("termsAcceptedAt");
  });

  it("still refuses to assign a role without consent", async () => {
    const { db, service } = harness();
    await expect(service.signup({ email: "new@example.test", password: "valid-pass", role: "client" })).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.user.create).not.toHaveBeenCalled();
  });

  it("does not name the registered email as the reason for a rejection", async () => {
    const { db, service } = harness();
    db.user.findUnique.mockResolvedValue(user);
    const error = await service.signup({ email: "new@example.test", password: "valid-pass" }).catch((reason: Error) => reason);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as Error).message).not.toMatch(/email|in use|exists/i);
  });

  it("checks a password even when no account matches, and answers both cases alike", async () => {
    const { db, service } = harness();
    const compare = vi.spyOn((await import("bcryptjs")).default, "compare");
    db.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(user);
    const unknown = await service.login({ email: "unknown@example.test", password: "x" }).catch((reason: Error) => reason);
    const wrong = await service.login({ email: user.email, password: "x" }).catch((reason: Error) => reason);
    expect(unknown).toBeInstanceOf(UnauthorizedException);
    expect((unknown as Error).message).toBe((wrong as Error).message);
    expect(compare).toHaveBeenCalledTimes(2);
    compare.mockRestore();
  });
});

describe("account activation", () => {
  const dto = { name: "New User", role: "freelancer", acceptedTerms: true } as const;

  it("records name, role and consent only for a pending active account", async () => {
    const { db, service } = harness();
    db.user.updateMany.mockResolvedValue({ count: 1 });
    db.user.findUnique.mockResolvedValue({ ...user, name: "New User", role: "freelancer" });
    await expect(service.activateAccount("user-1", dto)).resolves.toMatchObject({ role: "freelancer", name: "New User" });
    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { id: "user-1", role: null, status: "active" },
      data: expect.objectContaining({ name: "New User", role: "freelancer", termsAcceptedAt: expect.any(Date), termsVersion: expect.any(String), privacyPolicyAcceptedAt: expect.any(Date), privacyPolicyVersion: expect.any(String) }),
    });
  });

  it("requires consent and cannot change an existing account type", async () => {
    const { db, service } = harness();
    await expect(service.activateAccount("user-1", { ...dto, acceptedTerms: false })).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.user.updateMany).not.toHaveBeenCalled();
    db.user.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.activateAccount("user-1", dto)).rejects.toBeInstanceOf(ConflictException);
  });

  it("never accepts the admin role or a blank name", async () => {
    expect(await errors(ActivateAccountDto, { ...dto, role: "admin" })).toEqual(["role"]);
    expect(await errors(ActivateAccountDto, { ...dto, name: "   " })).toEqual(["name"]);
  });
});
