import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { randomUUID } from "node:crypto";

import { blockedCounterparts } from "../marketplace-access";
import { PrismaService } from "../prisma/prisma.service";
import { StorageMutationCoordinator, type StorageMutationLease } from "../storage-maintenance/storage-mutation-coordinator.service";
import type { CreatePortfolioItemDto } from "./dto/create-portfolio-item.dto";
import type { UpdateFreelancerProfileDto } from "./dto/update-freelancer-profile.dto";
import { ProfilePhotoStorageService } from "./profile-photo-storage.service";
import { normalizePhoneNumber } from "./phone-number";

const PROFILE_INCLUDE = {
  categories: { include: { category: true } },
  skills: { include: { skill: true } },
  customSkills: true,
  customProfessions: true,
  portfolioItems: true,
  user: { select: { name: true } },
} as const;

const PUBLIC_PROFILE_SELECT = {
  id: true,
  userId: true,
  bio: true,
  profilePhotoUrl: true,
  state: true,
  district: true,
  languages: true,
  experienceLevel: true,
  isBadgeVerified: true,
  ratingAvg: true,
  ratingCount: true,
  user: { select: { name: true } },
  categories: { select: { category: { select: { id: true, name: true } } } },
  skills: { select: { skill: { select: { id: true, name: true } } } },
  customSkills: { select: { id: true, name: true } },
  customProfessions: { select: { id: true, name: true } },
  portfolioItems: {
    select: { id: true, title: true, description: true, type: true, url: true },
    orderBy: { createdAt: "desc" as const },
  },
} as const;

const OWNER_PROFILE_SELECT = {
  id: true,
  bio: true,
  profilePhotoUrl: true,
  address: true,
  state: true,
  district: true,
  languages: true,
  experienceLevel: true,
  verificationStatus: true,
  isBadgeVerified: true,
  ratingAvg: true,
  ratingCount: true,
  identityDocument: { select: { status: true, reviewedAt: true } },
  user: { select: { id: true, name: true, phone: true, isOnboarded: true } },
  categories: {
    select: { category: { select: { id: true, name: true, slug: true } } },
  },
  skills: {
    select: { skill: { select: { id: true, name: true, categoryId: true } } },
  },
  customSkills: { select: { id: true, name: true } },
  customProfessions: { select: { id: true, name: true } },
  portfolioItems: {
    select: { id: true, title: true, description: true, type: true, url: true, createdAt: true },
    orderBy: { createdAt: "desc" as const },
  },
} as const;

type ProfileRelationLookupClient = {
  category: {
    count: (args: { where: { id: { in: string[] } } }) => Promise<number>;
  };
  skill: {
    count: (args: { where: { id: { in: string[] } } }) => Promise<number>;
  };
};

@Injectable()
export class FreelancerProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly profilePhotos: ProfilePhotoStorageService,
    private readonly maintenance?: StorageMutationCoordinator,
  ) {}

  async getOwnProfile(userId: string) {
    const profile = await this.prisma.db.freelancerProfile.findUnique({
      where: { userId },
      select: OWNER_PROFILE_SELECT,
    });
    if (!profile) {
      throw new NotFoundException("Freelancer profile not found");
    }

    const { user, ...ownerProfile } = profile;
    return {
      ...ownerProfile,
      isOnboarded: user.isOnboarded,
      identityDocumentReview: profile.identityDocument
        ? { status: profile.identityDocument.status, reviewedAt: profile.identityDocument.reviewedAt }
        : { status: "not_submitted" as const, reviewedAt: null },
      user: { id: user.id, name: user.name, phone: user.phone },
    };
  }

  async getPublicProfile(id: string, viewerId?: string) {
    // A blocked profile is reported exactly like a missing one.
    const hidden = await blockedCounterparts(this.prisma.db, viewerId);
    const profile = await this.prisma.db.freelancerProfile.findFirst({
      where: { id, verificationStatus: "approved", user: { role: "freelancer", status: "active" }, ...(hidden.length ? { userId: { notIn: hidden } } : {}) },
      select: PUBLIC_PROFILE_SELECT,
    });
    if (!profile) {
      throw new NotFoundException("Freelancer profile not found");
    }
    return profile;
  }

  async upsertOwn(userId: string, dto: UpdateFreelancerProfileDto) {
    return this.prisma.db.$transaction(async (tx) => {
      const account = await tx.user.findUnique({ where: { id: userId }, select: { isOnboarded: true } });
      if (!account) throw new NotFoundException("User not found");
      if (!account.isOnboarded) throw new ConflictException("Onboarding requires an updated client: save a draft and complete onboarding explicitly.");
      if (dto.categoryIds) await this.assertCategoryIdsExist(tx, dto.categoryIds);
      if (dto.skillIds) await this.assertSkillIdsExist(tx, dto.skillIds);

      const profile = await tx.freelancerProfile.upsert({
        where: { userId },
        create: {
          userId,
          bio: dto.bio,
          address: dto.address,
          state: dto.state,
          district: dto.district,
          languages: dto.languages ?? [],
          experienceLevel: dto.experienceLevel,
        },
        update: {
          bio: dto.bio,
          address: dto.address,
          state: dto.state,
          district: dto.district,
          languages: dto.languages,
          experienceLevel: dto.experienceLevel,
        },
      });

      if (dto.categoryIds) {
        await tx.freelancerCategory.deleteMany({ where: { freelancerProfileId: profile.id } });
        await tx.freelancerCategory.createMany({
          data: dto.categoryIds.map((categoryId) => ({ freelancerProfileId: profile.id, categoryId })),
          skipDuplicates: true,
        });
      }

      if (dto.skillIds) {
        await tx.freelancerSkill.deleteMany({ where: { freelancerProfileId: profile.id } });
        await tx.freelancerSkill.createMany({
          data: dto.skillIds.map((skillId) => ({ freelancerProfileId: profile.id, skillId })),
          skipDuplicates: true,
        });
      }

      return tx.freelancerProfile.findUnique({
        where: { id: profile.id },
        include: PROFILE_INCLUDE,
      });
    });
  }

  async saveDraft(userId: string, dto: UpdateFreelancerProfileDto) {
    const phone = dto.phone?.trim() ? normalizePhoneNumber(dto.phone) : undefined;
    const name = dto.name?.trim();
    const customSkills = dto.customSkillNames?.map(raw => {
      const name = raw.normalize("NFKC").trim().replace(/\s+/gu, " ");
      if (name.length < 2 || name.length > 60 || !/^[\p{L}\p{N}][\p{L}\p{N} .+#&'()/-]*$/u.test(name)) throw new BadRequestException("Enter a valid skill name between 2 and 60 characters");
      return { name, normalizedName: name.toLocaleLowerCase("en-US") };
    });
    if (customSkills && new Set(customSkills.map(skill => skill.normalizedName)).size !== customSkills.length) throw new BadRequestException("Duplicate custom skills are not allowed");
    const customProfessions = dto.customProfessionNames?.map(raw => {
      const name = raw.normalize("NFKC").trim().replace(/\s+/gu, " ");
      if (name.length < 2 || name.length > 60 || !/^[\p{L}\p{N}][\p{L}\p{N} .+#&'()/-]*$/u.test(name)) throw new BadRequestException("Enter a valid profession name between 2 and 60 characters");
      return { name, normalizedName: name.toLocaleLowerCase("en-US") };
    });
    if (customProfessions && new Set(customProfessions.map(item => item.normalizedName)).size !== customProfessions.length) throw new BadRequestException("Duplicate custom professions are not allowed");
    if (dto.name !== undefined && (!name || name.length < 2)) throw new BadRequestException("Enter your full name");
    return this.prisma.db.$transaction(async (tx) => {
      // Lock the owning account before creating the first profile, too: concurrent
      // first saves otherwise race on FreelancerProfile.userId.
      if (customSkills || customProfessions) await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
      if (dto.categoryIds) await this.assertCategoryIdsExist(tx, dto.categoryIds);
      if (dto.skillIds) await this.assertSkillIdsExist(tx, dto.skillIds);
      const profile = await tx.freelancerProfile.upsert({
        where: { userId },
        create: { userId, bio: dto.bio, address: dto.address, state: dto.state, district: dto.district, languages: dto.languages ?? [], experienceLevel: dto.experienceLevel },
        update: { bio: dto.bio, address: dto.address, state: dto.state, district: dto.district, languages: dto.languages, experienceLevel: dto.experienceLevel },
      });
      if (dto.categoryIds) {
        await tx.freelancerCategory.deleteMany({ where: { freelancerProfileId: profile.id } });
        await tx.freelancerCategory.createMany({ data: dto.categoryIds.map(categoryId => ({ freelancerProfileId: profile.id, categoryId })), skipDuplicates: true });
      }
      if (dto.skillIds) {
        await tx.freelancerSkill.deleteMany({ where: { freelancerProfileId: profile.id } });
        await tx.freelancerSkill.createMany({ data: dto.skillIds.map(skillId => ({ freelancerProfileId: profile.id, skillId })), skipDuplicates: true });
      }
      if (customSkills) {
        // Serialize changes for this account, including concurrent draft saves.
        await tx.$queryRaw`SELECT "id" FROM "FreelancerProfile" WHERE "id" = ${profile.id} FOR UPDATE`;
        for (const skill of customSkills) {
          const existing = await tx.skill.findFirst({ where: { name: { equals: skill.name, mode: "insensitive" } }, select: { id: true } });
          if (existing) throw new BadRequestException("Select the existing catalogue skill instead");
        }
        await tx.freelancerCustomSkill.deleteMany({ where: { freelancerProfileId: profile.id, normalizedName: { notIn: customSkills.map(skill => skill.normalizedName) } } });
        for (const skill of customSkills) await tx.freelancerCustomSkill.upsert({
          where: { freelancerProfileId_normalizedName: { freelancerProfileId: profile.id, normalizedName: skill.normalizedName } },
          create: { freelancerProfileId: profile.id, ...skill }, update: { name: skill.name },
        });
      }
      if (customProfessions) {
        for (const profession of customProfessions) {
          const existing = await tx.category.findFirst({ where: { name: { equals: profession.name, mode: "insensitive" } }, select: { id: true } });
          if (existing) throw new BadRequestException("Select the existing catalogue profession instead");
        }
        await tx.freelancerCustomProfession.deleteMany({ where: { freelancerProfileId: profile.id, normalizedName: { notIn: customProfessions.map(item => item.normalizedName) } } });
        for (const profession of customProfessions) await tx.freelancerCustomProfession.upsert({
          where: { freelancerProfileId_normalizedName: { freelancerProfileId: profile.id, normalizedName: profession.normalizedName } },
          create: { freelancerProfileId: profile.id, ...profession }, update: { name: profession.name },
        });
      }
      if (name || phone) await tx.user.update({ where: { id: userId }, data: { ...(name ? { name } : {}), ...(phone ? { phone } : {}) } });
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, phone: true, isOnboarded: true } });
      const categoryCount = await tx.freelancerCategory.count({ where: { freelancerProfileId: profile.id } });
      if (!user.isOnboarded) {
        const completed = [user.name.trim().length >= 2, Boolean(user.phone), (categoryCount > 0 || Boolean(customProfessions?.length)), Boolean(profile.languages.length), Boolean(profile.district), Boolean(profile.experienceLevel), Boolean(profile.bio?.trim())].filter(Boolean).length;
        await tx.user.update({ where: { id: userId }, data: { profileCompleteness: Math.round(completed / 7 * 100) } });
      }
      return { saved: true };
    });
  }

  async completeOnboarding(userId: string) {
    return this.prisma.db.$transaction(async tx => {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true, phone: true, isOnboarded: true, termsAcceptedAt: true, privacyPolicyAcceptedAt: true } });
      if (!user) throw new NotFoundException("User not found");
      if (user.isOnboarded) return { completed: true };
      const profile = await tx.freelancerProfile.findUnique({ where: { userId }, include: { categories: true, skills: true, customSkills: true, customProfessions: true } });
      if (user.name.trim().length < 2 || !user.phone || !(profile?.categories.length || profile?.customProfessions.length) || !(profile.skills.length || profile.customSkills.length) || !user.termsAcceptedAt || !user.privacyPolicyAcceptedAt) throw new BadRequestException("A name, phone number, category, skill and recorded terms and privacy consent are required to complete onboarding");
      normalizePhoneNumber(user.phone);
      const completed = [user.name.trim().length >= 2, Boolean(user.phone), (profile.categories.length > 0 || profile.customProfessions.length > 0), Boolean(profile.languages.length), Boolean(profile.district), Boolean(profile.experienceLevel), Boolean(profile.bio?.trim())].filter(Boolean).length;
      await tx.user.update({ where: { id: userId }, data: { isOnboarded: true, profileCompleteness: Math.round(completed / 7 * 100) } });
      return { completed: true };
    });
  }

  private async assertCategoryIdsExist(tx: ProfileRelationLookupClient, categoryIds: string[]) {
    const uniqueCategoryIds = [...new Set(categoryIds)];
    if (uniqueCategoryIds.length === 0) return;

    const found = await tx.category.count({ where: { id: { in: uniqueCategoryIds } } });
    if (found !== uniqueCategoryIds.length) {
      throw new BadRequestException("One or more category IDs are invalid");
    }
  }

  private async assertSkillIdsExist(tx: ProfileRelationLookupClient, skillIds: string[]) {
    const uniqueSkillIds = [...new Set(skillIds)];
    if (uniqueSkillIds.length === 0) return;

    const found = await tx.skill.count({ where: { id: { in: uniqueSkillIds } } });
    if (found !== uniqueSkillIds.length) {
      throw new BadRequestException("One or more skill IDs are invalid");
    }
  }

  async uploadProfilePhoto(userId: string, file: Express.Multer.File | undefined) {
    if (!this.maintenance) throw new ServiceUnavailableException("Profile photo storage maintenance is unavailable");
    return this.maintenance.run("profile_photo", async lease => {
      const profile = await this.prisma.db.freelancerProfile.findUnique({ where: { userId }, select: { id: true, profilePhotoUrl: true, profilePhotoStorageId: true } });
      if (!profile) throw new NotFoundException("Complete your freelancer profile before adding a profile photo");
      const stored = await this.profilePhotos.storePublicPhoto(lease, `profiles/freelancers/${userId}/avatar-${randomUUID()}`, file);
      try {
        const updated = await this.prisma.db.freelancerProfile.update({
          where: { userId },
          data: { profilePhotoUrl: stored.url, profilePhotoStorageId: stored.storageId },
          select: { id: true, profilePhotoUrl: true },
        });
        if (profile.profilePhotoStorageId) {
          await this.replacePreviousPhoto(lease, userId, profile, stored.storageId);
        }
        return updated;
      } catch (error) {
        await this.profilePhotos.removeStoredPublicPhoto(lease, stored.storageId).catch(() => undefined);
        throw error;
      }
    });
  }

  private async replacePreviousPhoto(lease: StorageMutationLease, userId: string, previous: { profilePhotoUrl: string | null; profilePhotoStorageId: string | null }, newStorageId: string) {
    try {
      await this.profilePhotos.removeStoredPublicPhoto(lease, previous.profilePhotoStorageId!);
    } catch (cleanupError) {
      try {
        await this.prisma.db.freelancerProfile.update({ where: { userId }, data: { profilePhotoUrl: previous.profilePhotoUrl, profilePhotoStorageId: previous.profilePhotoStorageId } });
      } catch {
        throw cleanupError;
      }
      await this.profilePhotos.removeStoredPublicPhoto(lease, newStorageId).catch(() => undefined);
      throw cleanupError;
    }
  }

  async addPortfolioItem(userId: string, dto: CreatePortfolioItemDto) {
    const profile = await this.prisma.db.freelancerProfile.findUnique({ where: { userId } });
    if (!profile) {
      throw new NotFoundException("Complete your profile before adding portfolio items");
    }
    return this.prisma.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
      const existing = await tx.portfolioItem.findFirst({ where: { freelancerProfileId: profile.id, url: dto.url, type: dto.type } });
      if (existing) return existing;
      return tx.portfolioItem.create({ data: { freelancerProfileId: profile.id, title: dto.title,
        description: dto.description, type: dto.type, url: dto.url } });
    });
  }

  async removePortfolioItem(userId: string, itemId: string) {
    const profile = await this.prisma.db.freelancerProfile.findUnique({ where: { userId } });
    if (!profile) {
      throw new NotFoundException("Freelancer profile not found");
    }

    const item = await this.prisma.db.portfolioItem.findUnique({ where: { id: itemId } });
    if (!item || item.freelancerProfileId !== profile.id) {
      throw new NotFoundException("Portfolio item not found");
    }

    await this.prisma.db.portfolioItem.delete({ where: { id: itemId } });
    return { success: true };
  }
}
