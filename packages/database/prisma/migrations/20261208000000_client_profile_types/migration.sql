-- Existing profiles remain unclassified; no existing account is reclassified.
CREATE TYPE "ClientProfileType" AS ENUM ('company', 'individual');
ALTER TABLE "CompanyProfile"
  ADD COLUMN "clientType" "ClientProfileType",
  ADD COLUMN "businessCategory" TEXT,
  ADD COLUMN "hiringPurpose" TEXT,
  ADD COLUMN "contactPerson" TEXT,
  ADD COLUMN "websiteUrl" TEXT,
  ADD COLUMN "district" TEXT;
