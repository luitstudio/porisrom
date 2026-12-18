import { describe, expect, it, vi } from "vitest";
import { FreelancerProfileService } from "../src/profiles/freelancer-profile.service";
import type { PrismaService } from "../src/prisma/prisma.service";
import type { ProfilePhotoStorageService } from "../src/profiles/profile-photo-storage.service";

function fixture(overrides: { phone?: string | null; isOnboarded?: boolean } = {}) {
  const user = { name: "Example User", phone: overrides.phone ?? null, isOnboarded: overrides.isOnboarded ?? false, termsAcceptedAt: new Date(), privacyPolicyAcceptedAt: new Date() };
  const profile = { id: "profile", languages: [], district: null, experienceLevel: null, bio: null, categories: [{ categoryId: "category" }], skills: [{ skillId: "skill" }] };
  const tx = {
    user: { findUnique: vi.fn().mockResolvedValue(user), findUniqueOrThrow: vi.fn().mockResolvedValue(user), update: vi.fn().mockResolvedValue(user) },
    freelancerProfile: { upsert: vi.fn().mockResolvedValue(profile), findUnique: vi.fn().mockResolvedValue(profile) },
    freelancerCategory: { count: vi.fn().mockResolvedValue(1), deleteMany: vi.fn(), createMany: vi.fn() },
    freelancerSkill: { deleteMany: vi.fn(), createMany: vi.fn() },
    category: { count: vi.fn().mockResolvedValue(1) }, skill: { count: vi.fn().mockResolvedValue(0) },
  };
  const prisma = { db: { $transaction: (fn: (value: typeof tx) => unknown) => fn(tx) } } as unknown as PrismaService;
  return { service: new FreelancerProfileService(prisma, {} as ProfilePhotoStorageService), tx };
}

describe("freelancer onboarding draft", () => {
  it("saves canonical name and normalized phone without completing or verifying", async () => {
    const { service, tx } = fixture();
    await service.saveDraft("owner", { name: "  New Name  ", phone: "98765 43210" });
    expect(tx.user.update).toHaveBeenCalledWith({ where: { id: "owner" }, data: { name: "New Name", phone: "+919876543210" } });
    expect(tx.user.update.mock.calls.every(([args]) => !("isOnboarded" in args.data))).toBe(true);
    expect(tx.freelancerProfile.upsert.mock.calls[0][0].update).not.toHaveProperty("verificationStatus");
  });
  it("allows an incomplete draft and rejects malformed phone numbers", async () => {
    const { service } = fixture();
    await expect(service.saveDraft("owner", {})).resolves.toEqual({ saved: true });
    await expect(service.saveDraft("owner", { phone: "invalid" })).rejects.toThrow();
  });
  it("requires phone at completion, while keeping already completed accounts compatible", async () => {
    await expect(fixture().service.completeOnboarding("owner")).rejects.toThrow();
    const oldAccount = fixture({ isOnboarded: true });
    await expect(oldAccount.service.completeOnboarding("owner")).resolves.toEqual({ completed: true });
    expect(oldAccount.tx.user.update).not.toHaveBeenCalled();
  });
  it("does not complete without a skill or recorded consent", async () => {
    const missingSkill = fixture({ phone: "+919876543210" });
    missingSkill.tx.freelancerProfile.findUnique.mockResolvedValueOnce({ id: "profile", languages: [], district: null, experienceLevel: null, bio: null, categories: [{ categoryId: "category" }], skills: [] });
    await expect(missingSkill.service.completeOnboarding("owner")).rejects.toThrow();
    expect(missingSkill.tx.user.update).not.toHaveBeenCalled();
    const missingConsent = fixture({ phone: "+919876543210" });
    missingConsent.tx.user.findUnique.mockResolvedValueOnce({ name: "Example User", phone: "+919876543210", isOnboarded: false, termsAcceptedAt: null, privacyPolicyAcceptedAt: null });
    await expect(missingConsent.service.completeOnboarding("owner")).rejects.toThrow();
    expect(missingConsent.tx.user.update).not.toHaveBeenCalled();
  });
  it("rejects legacy updates for incomplete accounts instead of silently completing them", async () => {
    const { service, tx } = fixture();
    await expect(service.upsertOwn("owner", {})).rejects.toThrow("updated client");
    expect(tx.freelancerProfile.upsert).not.toHaveBeenCalled();
  });
  it("retains legacy profile updates for completed accounts", async () => {
    const { service, tx } = fixture({ isOnboarded: true });
    await service.upsertOwn("owner", { bio: "Updated" });
    expect(tx.freelancerProfile.upsert).toHaveBeenCalled();
    expect(tx.user.update).not.toHaveBeenCalled();
  });
});
