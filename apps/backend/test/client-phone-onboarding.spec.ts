import { describe, expect, it, vi } from "vitest";
import { CompanyProfileService } from "../src/profiles/company-profile.service";
import type { PrismaService } from "../src/prisma/prisma.service";
import type { ProfilePhotoStorageService } from "../src/profiles/profile-photo-storage.service";

function fixture(isOnboarded: boolean, phone: string | null = null) {
  const tx = {
    $queryRaw: vi.fn(),
    user: { findUnique: vi.fn().mockResolvedValue({ name: "Example", email: "example@test.local", isOnboarded, phone, termsAcceptedAt: new Date(), privacyPolicyAcceptedAt: new Date() }), update: vi.fn() },
    companyProfile: { findUnique: vi.fn().mockResolvedValue({ id: "profile", clientType: "company", companyName: "Example", contactPerson: "Contact", businessCategory: "technology", address: "Address", state: "Assam", district: "Kamrup" }), upsert: vi.fn().mockResolvedValue({ id: "profile" }) },
    companyCategory: { deleteMany: vi.fn(), createMany: vi.fn() }, category: { count: vi.fn() },
  };
  const prisma = { db: { $transaction: (fn: (value: typeof tx) => unknown) => fn(tx) } } as unknown as PrismaService;
  return { service: new CompanyProfileService(prisma, {} as ProfilePhotoStorageService), tx };
}

describe("client onboarding phone", () => {
  it("rejects first completion without a phone", async () => {
    const { service, tx } = fixture(false);
    await expect(service.completeClientOnboarding("owner")).rejects.toThrow("Phone number");
    expect(tx.companyProfile.upsert).not.toHaveBeenCalled();
  });
  it("keeps completed accounts without a phone compatible", async () => {
    const { service, tx } = fixture(true);
    await expect(service.completeClientOnboarding("owner")).resolves.toEqual({ completed: true });
    expect(tx.user.update).not.toHaveBeenCalled();
  });
  it("normalizes a submitted phone", async () => {
    const { service, tx } = fixture(false);
    await service.saveClientDraft("owner", { clientType: "company", companyName: "Example", phone: "98765 43210" });
    expect(tx.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ phone: "+919876543210" }) }));
  });
});
