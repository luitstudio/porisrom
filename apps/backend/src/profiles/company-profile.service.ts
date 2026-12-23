import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { randomUUID } from "node:crypto";

import { blockedCounterparts } from "../marketplace-access";
import { PrismaService } from "../prisma/prisma.service";
import { StorageMutationCoordinator, type StorageMutationLease } from "../storage-maintenance/storage-mutation-coordinator.service";
import type { UpdateCompanyProfileDto } from "./dto/update-company-profile.dto";
import { ProfilePhotoStorageService } from "./profile-photo-storage.service";
import { normalizePhoneNumber } from "./phone-number";
import { COMPANY_BUSINESS_CATEGORIES, INDIVIDUAL_HIRING_PURPOSES } from "@porisrom/shared-types";
import type { ClientProfileDraftDto } from "./dto/client-profile-draft.dto";

const PROFILE_INCLUDE = {
  categories: { include: { category: true } },
  user: { select: { name: true } },
} as const;

const PUBLIC_PROFILE_SELECT = {
  id: true,
  userId: true,
  companyName: true,
  logoUrl: true,
  about: true,
  state: true,
  isBadgeVerified: true,
  ratingAvg: true,
  ratingCount: true,
  user: { select: { name: true } },
  categories: { select: { category: { select: { id: true, name: true } } } },
} as const;

const OWNER_PROFILE_SELECT = {
  id: true,
  companyName: true,
  logoUrl: true,
  about: true,
  address: true,
  state: true,
  clientType: true,
  businessCategory: true,
  hiringPurpose: true,
  contactPerson: true,
  websiteUrl: true,
  district: true,
  verificationStatus: true,
  isBadgeVerified: true,
  ratingAvg: true,
  ratingCount: true,
  documents: { select: { id: true, type: true, uploadStatus: true, createdAt: true, updatedAt: true } },
  user: { select: { id: true, name: true, phone: true, isOnboarded: true } },
  categories: {
    select: { category: { select: { id: true, name: true, slug: true } } },
  },
} as const;

type CategoryLookupClient = {
  category: {
    count: (args: { where: { id: { in: string[] } } }) => Promise<number>;
  };
};

@Injectable()
export class CompanyProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly profilePhotos: ProfilePhotoStorageService,
    private readonly maintenance?: StorageMutationCoordinator,
  ) {}

  async getOwnProfile(userId: string) {
    const profile = await this.prisma.db.companyProfile.findUnique({
      where: { userId },
      select: OWNER_PROFILE_SELECT,
    });
    if (!profile) {
      throw new NotFoundException("Company profile not found");
    }

    const { user, ...ownerProfile } = profile;
    return {
      ...ownerProfile,
      isOnboarded: user.isOnboarded,
      user: { id: user.id, name: user.name, phone: user.phone },
    };
  }

  async getPublicProfile(id: string, viewerId?: string) {
    // A blocked profile is reported exactly like a missing one.
    const hidden = await blockedCounterparts(this.prisma.db, viewerId);
    const profile = await this.prisma.db.companyProfile.findFirst({
      where: { id, verificationStatus: "approved", user: { role: "client", status: "active" }, ...(hidden.length ? { userId: { notIn: hidden } } : {}) },
      select: PUBLIC_PROFILE_SELECT,
    });
    if (!profile) {
      throw new NotFoundException("Company profile not found");
    }
    return profile;
  }

  async saveClientDraft(userId: string, dto: ClientProfileDraftDto) {
    if (dto.businessCategory && !COMPANY_BUSINESS_CATEGORIES.some(item => item.id === dto.businessCategory)) throw new BadRequestException("Invalid business category");
    if (dto.hiringPurpose && !INDIVIDUAL_HIRING_PURPOSES.some(item => item.id === dto.hiringPurpose)) throw new BadRequestException("Invalid hiring purpose");
    if (dto.websiteUrl?.trim()) {
      try { const url = new URL(dto.websiteUrl); if (!["http:", "https:"].includes(url.protocol)) throw new Error(); }
      catch { throw new BadRequestException("Enter a valid HTTP or HTTPS website URL"); }
    }
    const phone = dto.phone?.trim() ? normalizePhoneNumber(dto.phone) : undefined;
    return this.prisma.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true, isOnboarded: true } });
      if (!user) throw new NotFoundException("User not found");
      if (user.isOnboarded) throw new BadRequestException("Completed profiles cannot change account type through onboarding");
      const existing = await tx.companyProfile.findUnique({ where: { userId } });
      const switched = existing?.clientType !== dto.clientType;
      const changes = {
        clientType: dto.clientType,
        companyName: dto.clientType === "company" ? (dto.companyName === undefined ? (switched ? "" : existing?.companyName ?? "") : dto.companyName.trim()) : (dto.name?.trim() || user.name),
        contactPerson: dto.clientType === "company" ? (dto.contactPerson === undefined ? (switched ? null : existing?.contactPerson ?? null) : dto.contactPerson.trim() || null) : null,
        businessCategory: dto.clientType === "company" ? (dto.businessCategory || (switched ? null : existing?.businessCategory) || null) : null,
        hiringPurpose: dto.clientType === "individual" ? (dto.hiringPurpose || (switched ? null : existing?.hiringPurpose) || null) : null,
        websiteUrl: dto.clientType === "company" ? (dto.websiteUrl === undefined ? (switched ? null : existing?.websiteUrl ?? null) : dto.websiteUrl.trim() || null) : null,
        address: dto.address === undefined ? (switched ? null : existing?.address ?? null) : dto.address.trim() || null,
        state: dto.state === undefined ? (switched ? null : existing?.state ?? null) : dto.state.trim() || null,
        district: dto.district === undefined ? (switched ? null : existing?.district ?? null) : dto.district.trim() || null,
      };
      const profile = await tx.companyProfile.upsert({ where: { userId }, create: { userId, ...changes }, update: changes });
      if (phone || (dto.clientType === "individual" && dto.name?.trim())) await tx.user.update({ where: { id: userId }, data: { ...(phone ? { phone } : {}), ...(dto.clientType === "individual" && dto.name?.trim() ? { name: dto.name.trim() } : {}) } });
      return profile;
    });
  }

  async completeClientOnboarding(userId: string) {
    return this.prisma.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true, email: true, phone: true, isOnboarded: true, termsAcceptedAt: true, privacyPolicyAcceptedAt: true } });
      if (!user) throw new NotFoundException("User not found");
      if (user.isOnboarded) return { completed: true };
      if (!user.phone) throw new BadRequestException("Phone number is required before submitting your profile");
      const profile = await tx.companyProfile.findUnique({ where: { userId } });
      if (!profile?.clientType || !user.email || !user.termsAcceptedAt || !user.privacyPolicyAcceptedAt || !profile.address || !profile.state || !profile.district) throw new BadRequestException("Complete all required profile fields and accept the terms before submitting");
      normalizePhoneNumber(user.phone);
      if (profile.clientType === "company" && (!profile.companyName.trim() || !profile.contactPerson?.trim() || !COMPANY_BUSINESS_CATEGORIES.some(item => item.id === profile.businessCategory))) throw new BadRequestException("Complete the company name, contact person and business category");
      if (profile.clientType === "individual" && (!user.name.trim() || !INDIVIDUAL_HIRING_PURPOSES.some(item => item.id === profile.hiringPurpose))) throw new BadRequestException("Complete your name and hiring purpose");
      await tx.user.update({ where: { id: userId }, data: { isOnboarded: true, profileCompleteness: 100 } });
      return { completed: true };
    });
  }

  async upsertOwn(userId: string, dto: UpdateCompanyProfileDto) {
    const phone = dto.phone?.trim() ? normalizePhoneNumber(dto.phone) : undefined;
    return this.prisma.db.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { phone: true, isOnboarded: true } });
      if (!user) throw new NotFoundException("User not found");
      const existing = await tx.companyProfile.findUnique({ where: { userId } });
      if (!user.isOnboarded && existing?.clientType) throw new BadRequestException("Complete onboarding before editing your profile");
      if (dto.websiteUrl?.trim()) {
        try { const url = new URL(dto.websiteUrl); if (!["http:", "https:"].includes(url.protocol)) throw new Error(); }
        catch { throw new BadRequestException("Enter a valid HTTP or HTTPS website URL"); }
      }
      if (dto.businessCategory && !COMPANY_BUSINESS_CATEGORIES.some(item => item.id === dto.businessCategory)) throw new BadRequestException("Invalid business category");
      if (dto.hiringPurpose && !INDIVIDUAL_HIRING_PURPOSES.some(item => item.id === dto.hiringPurpose)) throw new BadRequestException("Invalid hiring purpose");
      if (existing?.clientType && (!(dto.address ?? existing.address)?.trim() || !(dto.state ?? existing.state)?.trim() || !(dto.district ?? existing.district)?.trim() || !(phone ?? user.phone))) throw new BadRequestException("Phone number and location are required");
      if (existing?.clientType === "company" && (!dto.companyName.trim() || !(dto.contactPerson ?? existing.contactPerson)?.trim() || !(dto.businessCategory ?? existing.businessCategory))) throw new BadRequestException("Company name, contact person and business category are required");
      if (existing?.clientType === "individual" && (!(dto.name ?? dto.companyName).trim() || !(dto.hiringPurpose ?? existing.hiringPurpose))) throw new BadRequestException("Name and hiring purpose are required");
      if (dto.categoryIds) await this.assertCategoryIdsExist(tx, dto.categoryIds);

      const profile = await tx.companyProfile.upsert({
        where: { userId },
        create: {
          userId,
          companyName: dto.companyName,
          logoUrl: dto.logoUrl,
          about: dto.about,
          address: dto.address,
          state: dto.state,
        },
        update: {
          companyName: dto.companyName,
          logoUrl: dto.logoUrl,
          about: dto.about,
          address: dto.address,
          state: dto.state,
          ...(existing?.clientType === "company" ? { contactPerson: dto.contactPerson?.trim(), businessCategory: dto.businessCategory, websiteUrl: dto.websiteUrl === undefined ? undefined : dto.websiteUrl.trim() || null, district: dto.district } : {}),
          ...(existing?.clientType === "individual" ? { hiringPurpose: dto.hiringPurpose, district: dto.district } : {}),
          ...(existing?.verificationStatus === "rejected" ? { verificationStatus: "pending" as const } : {}),
        },
      });

      if (dto.categoryIds) {
        await tx.companyCategory.deleteMany({ where: { companyProfileId: profile.id } });
        await tx.companyCategory.createMany({
          data: dto.categoryIds.map((categoryId) => ({ companyProfileId: profile.id, categoryId })),
          skipDuplicates: true,
        });
      }

      await tx.user.update({
        where: { id: userId },
        data: { isOnboarded: true, profileCompleteness: 100, ...(phone ? { phone } : {}), ...(existing?.clientType === "individual" && dto.name?.trim() ? { name: dto.name.trim() } : {}) },
      });

      return tx.companyProfile.findUnique({
        where: { id: profile.id },
        include: PROFILE_INCLUDE,
      });
    });
  }

  private async assertCategoryIdsExist(tx: CategoryLookupClient, categoryIds: string[]) {
    const uniqueCategoryIds = [...new Set(categoryIds)];
    if (uniqueCategoryIds.length === 0) return;

    const found = await tx.category.count({ where: { id: { in: uniqueCategoryIds } } });
    if (found !== uniqueCategoryIds.length) {
      throw new BadRequestException("One or more category IDs are invalid");
    }
  }

  async uploadLogo(userId: string, file: Express.Multer.File | undefined) {
    if (!this.maintenance) throw new ServiceUnavailableException("Logo storage maintenance is unavailable");
    return this.maintenance.run("profile_photo", async lease => {
      const profile = await this.prisma.db.companyProfile.findUnique({ where: { userId }, select: { id: true, logoUrl: true, logoStorageId: true } });
      if (!profile) throw new NotFoundException("Complete your company profile before adding a logo");
      const stored = await this.profilePhotos.storePublicPhoto(lease, `profiles/companies/${userId}/logo-${randomUUID()}`, file);
      try {
        const updated = await this.prisma.db.companyProfile.update({
          where: { userId },
          data: { logoUrl: stored.url, logoStorageId: stored.storageId },
          select: { id: true, logoUrl: true },
        });
        if (profile.logoStorageId) {
          await this.replacePreviousLogo(lease, userId, profile, stored.storageId);
        }
        return updated;
      } catch (error) {
        await this.profilePhotos.removeStoredPublicPhoto(lease, stored.storageId).catch(() => undefined);
        throw error;
      }
    });
  }

  private async replacePreviousLogo(lease: StorageMutationLease, userId: string, previous: { logoUrl: string | null; logoStorageId: string | null }, newStorageId: string) {
    try {
      await this.profilePhotos.removeStoredPublicPhoto(lease, previous.logoStorageId!);
    } catch (cleanupError) {
      try {
        await this.prisma.db.companyProfile.update({ where: { userId }, data: { logoUrl: previous.logoUrl, logoStorageId: previous.logoStorageId } });
      } catch {
        throw cleanupError;
      }
      await this.profilePhotos.removeStoredPublicPhoto(lease, newStorageId).catch(() => undefined);
      throw cleanupError;
    }
  }
}
