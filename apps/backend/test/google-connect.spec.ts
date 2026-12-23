import type { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import bcrypt from "bcryptjs";
import { OAuth2Client } from "google-auth-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthService } from "../src/auth/auth.service";
import { AuthRateLimitGuard } from "../src/auth/guards/auth-rate-limit.guard";
import type { PrismaService } from "../src/prisma/prisma.service";

const PASSWORD = "synthetic-password";
const jwt = new JwtService();
type Intent = { nonce: string; userId: string; sessionId: string; expiresAt: Date; consumedAt: Date | null };

function harness(overrides: Record<string, unknown> = {}) {
  const user = { id: "user-1", name: "Existing", email: "person@example.test", passwordHash: bcrypt.hashSync(PASSWORD, 4), role: "freelancer", status: "active", isOnboarded: true, profileCompleteness: 90, ...overrides };
  const intents: Intent[] = [];
  const identities: { userId: string; providerSubject: string }[] = [];
  const usable = (where: { nonce: string; sessionId: string }) => intents.find((i) => i.nonce === where.nonce && i.sessionId === where.sessionId && !i.consumedAt && i.expiresAt > new Date());
  const db = {
    user: { findUnique: vi.fn(async () => user), create: vi.fn(), update: vi.fn() },
    externalIdentity: {
      findUnique: vi.fn(async ({ where }) => identities.some((i) => i.providerSubject === where.provider_providerSubject.providerSubject) ? { user } : null),
      create: vi.fn(async ({ data }) => { identities.push(data); return data; }),
    },
    googleLinkIntent: {
      create: vi.fn(async ({ data }) => { intents.push({ consumedAt: null, ...data }); }),
      deleteMany: vi.fn(async ({ where }) => { for (let i = intents.length - 1; i >= 0; i -= 1) if (intents[i]!.userId === where.userId && intents[i]!.sessionId === where.sessionId) intents.splice(i, 1); }),
      findFirst: vi.fn(async ({ where }) => { const found = usable(where); return found ? { ...found, user } : null; }),
      updateMany: vi.fn(async ({ where, data }) => { const found = usable(where); if (found) Object.assign(found, data); return { count: found ? 1 : 0 }; }),
    },
    authSession: { create: vi.fn() },
    $transaction: vi.fn(async (run: (tx: unknown) => unknown) => run(db)),
  };
  const config = { getOrThrow: (name: string) => `synthetic-${name}`, get: () => undefined };
  return { db, user, identities, service: new AuthService({ db } as unknown as PrismaService, jwt, config as unknown as ConfigService) };
}

async function challengeFrom(service: AuthService) {
  const error = await service.googleAuthenticate({ idToken: "test" }).then(() => null, (e) => e);
  expect(error?.getStatus()).toBe(409);
  return error.getResponse().linkChallenge as string;
}
const status = (promise: Promise<unknown>) => promise.then(() => 200, (e) => e.getStatus?.() ?? e);

describe("connecting Google to an existing password account during sign-in", () => {
  beforeEach(() => {
    vi.spyOn(OAuth2Client.prototype, "verifyIdToken").mockResolvedValue({ getPayload: () => ({ sub: "google-subject", email: "person@example.test", email_verified: true, iss: "https://accounts.google.com" }) } as never);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it("links nothing for a matching email alone, then links and signs in to the same account with its password", async () => {
    const { db, service, identities } = harness();
    const challenge = await challengeFrom(service);
    expect(identities).toHaveLength(0);
    expect(db.authSession.create).not.toHaveBeenCalled();

    const result = await service.connectGoogleWithPassword({ challenge, password: PASSWORD });
    expect(result.user).toMatchObject({ id: "user-1", role: "freelancer", isOnboarded: true });
    expect(identities).toEqual([expect.objectContaining({ userId: "user-1", providerSubject: "google-subject" })]);
    expect(db.user.create).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
    // The next Google sign-in needs no password.
    expect((await service.googleAuthenticate({ idToken: "test" })).user.id).toBe("user-1");
  });

  it("allows a retry after a wrong password but only one successful use", async () => {
    const { service, identities } = harness();
    const challenge = await challengeFrom(service);
    expect(await status(service.connectGoogleWithPassword({ challenge, password: "wrong" }))).toBe(401);
    expect(identities).toHaveLength(0);
    expect(await status(service.connectGoogleWithPassword({ challenge, password: PASSWORD }))).toBe(200);
    expect(await status(service.connectGoogleWithPassword({ challenge, password: PASSWORD }))).toBe(410);
  });

  it("rejects expired, superseded, altered and foreign challenges", async () => {
    const { service } = harness();
    const first = await challengeFrom(service);
    const second = await challengeFrom(service);
    const [head, body, signature] = second.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body!, "base64url").toString()), googleSubject: "attacker" })).toString("base64url");
    const accessToken = jwt.sign({ sub: "user-1", sid: "s" }, { secret: "synthetic-JWT_ACCESS_SECRET" });
    for (const challenge of [first, `${head}.${forged}.${signature}`, accessToken, "nonsense"]) {
      expect(await status(service.connectGoogleWithPassword({ challenge, password: PASSWORD }))).toBe(410);
    }
    vi.useFakeTimers({ now: Date.now() + 11 * 60 * 1000 });
    expect(await status(service.connectGoogleWithPassword({ challenge: second, password: PASSWORD }))).toBe(410);
  });

  it("rejects a challenge once the account's email has changed, and an inactive account", async () => {
    const changed = harness();
    const challenge = await challengeFrom(changed.service);
    changed.user.email = "someone-else@example.test";
    expect(await status(changed.service.connectGoogleWithPassword({ challenge, password: PASSWORD }))).toBe(410);
    const inactive = harness({ status: "suspended" });
    expect(await status(inactive.service.connectGoogleWithPassword({ challenge: await challengeFrom(inactive.service), password: PASSWORD }))).toBe(403);
    expect(inactive.identities).toHaveLength(0);
  });

  it("offers no connection for admin accounts", async () => {
    const { db, service } = harness({ role: "admin" });
    expect(await challengeFrom(service)).toBeUndefined();
    expect(db.googleLinkIntent.create).not.toHaveBeenCalled();
  });

  it("limits password attempts per Google identity, across new challenges", async () => {
    const { service } = harness();
    const guard = new AuthRateLimitGuard();
    const attempt = (challenge: string) => guard.canActivate({ switchToHttp: () => ({ getRequest: () => ({ route: { path: "/auth/google/connect" }, body: { challenge }, ip: "127.0.0.1" }) }) } as never);
    const first = await challengeFrom(service);
    for (let i = 0; i < 5; i += 1) expect(attempt(first)).toBe(true);
    const second = await challengeFrom(service);
    expect(() => attempt(second)).toThrow("Too many authentication attempts");
  });
});
