# Final release candidate execution

## Gate 1 — V3-to-V4 preservation

No production-specific upgrade rehearsal was performed. Repository inspection found no versioned Prisma migration baseline in `origin/main`; the current V4 migration history begins in this working tree and its exact deployed V3 predecessor cannot be established from the available repository evidence. Creating synthetic records against a guessed baseline would not prove deployed-V3 preservation, so this gate remains **NOT VERIFIED**.

The existing fresh-database migration rehearsal remains valid: 41/41 migrations completed on the isolated PostgreSQL 16 environment. It does not replace the required V3 upgrade rehearsal.

## Gate 2 — browser E2E

**OWNER-CONFIRMED MANUAL PASS (12/12 checkpoints).** The owner manually completed the approved V4 browser workflows. This is recorded as manual E2E verification, not as automated browser evidence. No automated screenshots or browser transcript are claimed.

## Gate 3 — release candidate review

`origin/main` is the available production-source reference; `v4.0.0` does not currently exist as a local tag. The working tree contains 140 modified or untracked candidate paths. A release candidate cannot be immutable until its owner reviews and selects those paths.

Required inclusion classes: reviewed `apps/` source and tests, `packages/` source and Prisma migrations, `deploy/migration-role-shell-bootstrap.sql`, `deploy/backup-admission-role-provision.sql`, relevant deployment configuration, `pnpm-lock.yaml`, and audited release documentation. The provisioner includes restricted backend grants for `FreelancerCustomSkill` and `FreelancerCustomProfession`.

### Exact proposed manifest

The manifest is the **135** paths reported by `git status --porcelain=v1` at this review point, excluding exactly the five entries listed below. This includes the tracked application, package, deployment, lockfile, migration, test, asset, script, and audit-document paths shown by that command; it does not include any ignored output. This deterministic path set is the manifest submitted for owner approval.

Mandatory exclusions: `artifacts/`, `release-artifacts/`, `frontend-production-release-v3.zip`, `apps/backend/vitest.frontend.temp.mjs`, generated build output/caches, `.env` files and credentials, private documents, database dumps, synthetic accounts, and transient logs/screenshots.

The exact currently-present excluded entries are: `artifacts/`, `release-artifacts/`, `frontend-production-release-v3.zip`, `apps/backend/vitest.frontend.temp.mjs`, and `apps/verifier/.env.example`. The tracked `apps/frontend/.env.example` is included: it contains only placeholders and is required frontend configuration documentation.

The inspected blank line at EOF in `apps/frontend/src/components/auth/google-link-settings-card.tsx` belonged to a proposed release source file and was removed. The scoped diff now passes `git diff --check`.

The isolated cluster test now supplies `PRIVATE_DOCUMENT_UPLOAD_DIR` only via its spawned test-process environment and removes that synthetic directory in teardown; it does not alter production storage configuration.

Proposed owner-reviewed commands (do not execute yet):

```powershell
git add <reviewed-manifest-paths>
git commit -m "release: Porisrom V4 marketplace and onboarding redesign"
git tag -a v4.0.0 -m "Porisrom V4"
```

Local and remote tag checks returned no `v4.0.0` tag, so the proposed tag name is available.

## Gate 4 — production preparation

No authorized VPS connection was available. The reviewed deployment files require a controlled migration identity, separate restricted backend runtime identity, pre-migration role bootstrap, post-migration role provisioning, persistent database/upload storage, reverse-proxy HTTPS, backup/restore validation, and OAuth credential rotation evidence. Production read-only preflight, V3 image/migration identification, disk/health checks, and credential-rotation evidence require owner authorization.

## Defects corrected in this verification chain

- Added restricted backend runtime grants for V4 custom skills and professions.
- Made the database-backed realtime cluster document-upload test use and clean up an isolated private-document directory.
- Affected serial database suite: 513 passed, 0 failed, 16 specialised verifier tests skipped; dedicated verifier harness: 16 passed, 0 failed. Backend type-check passed.

## Decisions

- **Local application readiness: GO.** Database/backend gates and owner-confirmed manual browser E2E are complete.
- **Release candidate preparation readiness: GO pending owner approval of the exact manifest.** The manifest is proposed, not yet immutable.
- **Production deployment readiness: NO-GO.** Production-specific inspection, backups, credentials, migration authorization, and all unresolved local gates remain.

## Addendum (Phase 2) — verifier environment template

The exclusion list above records `apps/verifier/.env.example` as excluded **at the time of the release-candidate review**; that statement is preserved unchanged as historical evidence. The file was then an untracked draft that did not match the worker: it set `VERIFIER_ARTIFACT_DATABASE_URL` (the worker refuses to start when that variable is present) and listed a PEM private-key variable that nothing reads.

During Phase 2 the file was rewritten from `apps/verifier/src/main.ts`, `apps/verifier/src/artifact-verifier-admission.worker.ts` and the `verifier` service in `deploy/compose.production.yml`, and is now tracked as a deployment template. It contains placeholders only, lists every required variable, shows the compose-fixed paths as comments, and states which variables must not be set. It supersedes the exclusion for this one file; the other four exclusions are unchanged.
