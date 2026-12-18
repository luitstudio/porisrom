# Final database and E2E verification

## Scope and isolation

All database work used only the disposable Docker PostgreSQL 16 container `porisrom-v4-release-test-db`, bound to `127.0.0.1:5544`. The failed `porisrom_v4_release_test` rehearsal database was preserved. The successful database is `porisrom_v4_release_rehearsal_test`; it has 41 Prisma migration records. No production or existing local database was contacted or changed.

## Runtime roles

`migration-role-shell-bootstrap.sql` and `backup-admission-role-provision.sql` were applied twice successfully. Backend, admission, dispatcher, and finalizer roles are LOGIN/NOINHERIT/non-superuser; verifier remains NOLOGIN. Restricted backend and admission identities connected successfully. Backend could read `User`; admission could read its certificate registry; admission was denied `User`, and backend was denied the admission identity table. Runtime roles have no CREATEDB, CREATEROLE, or superuser attribute.

The provisioner initially omitted the V4 `FreelancerCustomSkill` and `FreelancerCustomProfession` tables. It was corrected and retested under the restricted backend identity.

## Backend integration evidence

Complete serial run against the restricted backend runtime URL: **513 passed, 0 failed, 16 skipped**. The skips were exclusively `backup-verifier-postgres.spec.ts`, whose fixed synthetic identity contract requires its dedicated verifier harness. That harness then ran on a fresh labelled PostgreSQL 16 container at localhost port 5546: **16 passed, 0 failed**. All 529 backend tests therefore passed across their appropriate isolated environments.

## Synthetic backup and restore

A database-only `pg_dump` stream of the rehearsal database was restored into `porisrom_v4_release_restore_test`. The reviewed role provisioner was reapplied because database-only backups do not include cluster-level roles. The restored database reported 41 migration rows and retained the source's synthetic data counts (3 users; zero profiles, assignments, payments, reviews, and portfolio items at capture time). This is synthetic restore evidence only, not production backup readiness.

## Owner-confirmed manual browser E2E

The owner confirmed manual completion of all 12/12 V4 browser checkpoints. This is owner-confirmed manual E2E evidence, not automated browser-test evidence. It covers the approved freelancer, company-client, individual-client, marketplace, security, session, document-privacy, and mobile interaction flows described in the release brief.

## Not completed / blockers

- The exact deployed V3 migration baseline is not evidenced in this checkout; no V3-to-V4 preservation rehearsal is claimed.
- No automated browser-E2E run was executed in this session; owner-confirmed manual E2E is recorded above.
- The working tree remains dirty and contains unreviewed files and generated/release artifact candidates. No immutable release manifest can be approved.

## Proposed release manifest policy

Include only reviewed application source under `apps/` and `packages/`, versioned Prisma migrations, deployment SQL/configuration, tests, and audited documentation. Exclude `artifacts/`, `release-artifacts/`, `frontend-production-release-v3.zip`, `apps/backend/vitest.frontend.temp.mjs`, build output, environment files/credentials, private documents, synthetic data, and database dumps. The exact list requires human review of the dirty diff.

## Decisions

1. **Local application readiness: GO (database/backend gate only).**
2. **Release candidate readiness: NO-GO.** Legacy migration and browser E2E evidence are absent and the manifest is not reviewed/immutable.
3. **Production deployment readiness: NO-GO.** Production-only preflight, backup/restore, credentials, authorization, and the two local evidence gaps remain outstanding.
