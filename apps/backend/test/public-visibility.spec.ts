import { NotFoundException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import { OptionalJwtAuthGuard } from "../src/auth/guards/optional-jwt-auth.guard";
import { CompanyProfileController } from "../src/profiles/company-profile.controller";
import { CompanyProfileService } from "../src/profiles/company-profile.service";
import { FreelancerProfileController } from "../src/profiles/freelancer-profile.controller";
import { FreelancerProfileService } from "../src/profiles/freelancer-profile.service";
import { ReviewsController } from "../src/reviews/reviews.controller";
import { ReviewsService } from "../src/reviews/reviews.service";
import { SearchService } from "../src/search/search.service";

const OWNER = "freelancer-user";
const VIEWER = "client-user";

/** Answers a profile only when the query does not exclude its owner, as the database would. */
function database(blocks: { blockerId: string; blockedUserId: string }[] = []) {
  const findFirst = vi.fn(async ({ where }: { where: { userId?: { notIn: string[] } } }) => (where.userId?.notIn.includes(OWNER) ? null : { id: "profile", userId: OWNER }));
  return {
    userBlock: { findMany: vi.fn().mockResolvedValue(blocks) },
    freelancerProfile: { findFirst, findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
    companyProfile: { findFirst },
    review: { findMany: vi.fn().mockResolvedValue([]) },
  };
}
const reads = (db: ReturnType<typeof database>) => ({
  "freelancer profile": (viewer?: string) => new FreelancerProfileService({ db } as never, {} as never).getPublicProfile("profile", viewer),
  "company profile": (viewer?: string) => new CompanyProfileService({ db } as never, {} as never).getPublicProfile("profile", viewer),
  "freelancer reviews": (viewer?: string) => new ReviewsService({ db } as never).listForFreelancer("profile", viewer),
  "company reviews": (viewer?: string) => new ReviewsService({ db } as never).listForCompany("profile", viewer),
});

describe("blocks on direct access", () => {
  it.each(["freelancer profile", "company profile", "freelancer reviews", "company reviews"] as const)("hides the %s in both directions, as if it did not exist", async (name) => {
    for (const block of [{ blockerId: VIEWER, blockedUserId: OWNER }, { blockerId: OWNER, blockedUserId: VIEWER }]) {
      const db = database([block]);
      await expect(reads(db)[name](VIEWER)).rejects.toBeInstanceOf(NotFoundException);
      expect(db.userBlock.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ unblockedAt: null }) }));
    }
  });

  it.each(["freelancer profile", "company profile", "freelancer reviews", "company reviews"] as const)("serves the approved %s to visitors and unrelated viewers", async (name) => {
    const db = database();
    await expect(reads(db)[name]()).resolves.toBeDefined();
    expect(db.userBlock.findMany).not.toHaveBeenCalled();
    await expect(reads(db)[name](VIEWER)).resolves.toBeDefined();
    const query = Object.values(db).flatMap((model) => ("findFirst" in model ? model.findFirst.mock.calls : []))[0]![0];
    expect(query.where).toMatchObject({ verificationStatus: "approved", user: { status: "active" } });
  });

  it("omits reviews written by someone the viewer has blocked", async () => {
    const db = database([{ blockerId: VIEWER, blockedUserId: "other-client" }]);
    await reads(db)["freelancer reviews"](VIEWER);
    expect(db.review.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ authorId: { notIn: ["other-client"] } }) }));
  });

  it("identifies the viewer on every public read without requiring one", () => {
    for (const handler of [FreelancerProfileController.prototype.getPublic, CompanyProfileController.prototype.getPublic, ReviewsController.prototype.listForFreelancer, ReviewsController.prototype.listForCompany]) {
      expect(Reflect.getMetadata("__guards__", handler)).toEqual([OptionalJwtAuthGuard]);
    }
  });
});

it("never selects contact details, addresses or documents for public listings and profiles", async () => {
  const db = database();
  await reads(db)["freelancer profile"]();
  await new SearchService({ db } as never).searchFreelancers({});
  const profile = db.freelancerProfile.findFirst.mock.calls[0]![0] as unknown as { select: object };
  const listing = db.freelancerProfile.findMany.mock.calls[0]![0] as { select: object };
  for (const { select } of [profile, listing]) {
    expect(JSON.stringify(select)).not.toMatch(/email|phone|address|identityDocument|storageId|passwordHash/i);
    expect(select).toMatchObject({ user: { select: { name: true } }, customSkills: expect.anything(), customProfessions: expect.anything() });
  }
});
