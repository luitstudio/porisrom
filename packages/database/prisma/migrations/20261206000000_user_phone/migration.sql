-- Existing accounts retain access and can add their phone during profile completion.
ALTER TABLE "User" ADD COLUMN "phone" TEXT;
