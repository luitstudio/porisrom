# Client workspace audit

## Status: FAIL / NOT TESTED

The uncommitted migration `20261208000000_client_profile_types` adds nullable company/individual profile classification fields and explicitly avoids classifying legacy accounts. This intent is appropriate, but runtime compatibility is unverified.

Critical evidence: backend type-check reports missing generated Prisma fields such as `clientType`, `contactPerson`, `businessCategory`, `hiringPurpose`, `websiteUrl`, and `district`. The test `client-phone-onboarding.spec.ts` also fails: first completion without a phone resolved instead of rejecting.

Company and individual onboarding, document upload/privacy, dashboard, settings persistence, legacy-client compatibility, and user interactions are NOT TESTED. Do not release client-profile-types functionality until the generated client/build issue, phone enforcement, and isolated E2E coverage pass.
