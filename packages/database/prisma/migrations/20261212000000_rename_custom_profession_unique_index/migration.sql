-- Migration 20261206130000_freelancer_professions requested the unique index name
-- "FreelancerCustomProfession_freelancerProfileId_normalizedName_key" (65 characters).
-- PostgreSQL truncates identifiers to 63 bytes, so the index was created as
-- "..._normalizedName_k", while Prisma derives "..._normalizedNa_key" from the schema.
-- The index definition (UNIQUE btree on "freelancerProfileId", "normalizedName") is already
-- correct; only its name differs. Renaming is metadata-only and keeps all data and uniqueness.
-- RenameIndex
ALTER INDEX "FreelancerCustomProfession_freelancerProfileId_normalizedName_k" RENAME TO "FreelancerCustomProfession_freelancerProfileId_normalizedNa_key";
