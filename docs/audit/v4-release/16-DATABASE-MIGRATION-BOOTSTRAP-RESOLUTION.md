# Database migration bootstrap resolution

## Root cause

The failed Docker rehearsal ran Prisma migrations without the repository's required pre-migration bootstrap, `deploy/migration-role-shell-bootstrap.sql`. Migration `20261130000000_admission_identity_lookup_lock` correctly grants execute permission to `porisrom_admission_runtime`; that role must therefore exist before migration deployment.

## Existing durable architecture verified

The version-controlled bootstrap is idempotent and creates only NOLOGIN, NOINHERIT, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION shells for `porisrom_admission_runtime`, `porisrom_backend_runtime`, `porisrom_verifier_runtime`, `porisrom_finalizer_runtime`, and `porisrom_dispatcher_runtime`. It grants no application data access. `deploy/backup-admission-role-provision.sql` later enables LOGIN and applies least-privilege grants after migration, using separately supplied operator secrets. The migration executor must be the controlled owner with role-creation privileges; application roles must not receive these privileges.

## Fresh Docker rehearsal

The failed database was preserved. A new database, `porisrom_v4_release_rehearsal_test`, was created only inside the disposable `porisrom-v4-release-test-db` PostgreSQL 16 container on localhost:5544. The bootstrap was applied, then `prisma migrate deploy` applied all 41 migrations successfully. A query confirmed 41 completed migration records and current-schema columns: `User.phone`; `CompanyProfile.clientType`, `businessCategory`, `hiringPurpose`, `contactPerson`, `websiteUrl`, `district`; and `BackupCaptureJob.finalizedAt`.

## Required production order

1. Controlled migration owner performs preflight/connectivity and runs `migration-role-shell-bootstrap.sql`.
2. Run `prisma migrate deploy` with `MIGRATION_DATABASE_URL` only.
3. Verify migration status and run the reviewed post-migration role/login provisioning procedure.
4. Start runtime services only after role and migration verification.

No production action occurred. Database-gated test rerun, synthetic legacy migration rehearsal, and runtime-role privilege tests remain required before a GO decision.
