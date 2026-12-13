# Porisrom deployment runbook

Companion documents: `SSH-DEPLOY-ACCESS.md` (server and GitHub settings), `STAGING-AND-RESOURCES.md`, `CADDY-AND-TRUST-PROXY.md`, `deploy/PRODUCTION-DEPLOYMENT.md` (first, manual bring-up), `docs/ci/GHCR-ACTIVATION.md` (publishing).

## Status of this work

| Area | Implemented | Locally validated | Remotely untested |
|---|---|---|---|
| `deploy.yml` workflow | yes | actionlint, policy checks (incl. negative cases), invariant tests | everything that needs GitHub: environments, approvals, artifact download by run id, the publishing and staging-run checks against the API |
| Request grammar, manifest/staging gates, evidence | yes | unit tests (JS and bash parsers agree; injection rejected) | |
| Server entrypoint | yes | `bash -n`, sourced unit tests for parser, bundle allowlist, image env, migration classification, isolation check, no-delete/no-eval assertions | Docker, Compose, locks, disk/RAM gates, pull by digest, migrations, rollback, staging start/stop, history |
| Smoke test | yes | against a mock server (pass and four failure classes) | against real services and Caddy |
| Staging override | yes | `docker compose config` with placeholders: project, volumes, ports, limits | a real staging start |
| Caddy | proposal only | not validated | all |
| SSH restriction, sudoers, keys | specified only | | all |

## Architecture

1. **Publish** (`publish-images.yml`, environment `ghcr-publish`) produces the seven digests and `release-manifest.json` for a commit and environment.
2. **Deploy** (`deploy.yml`) verifies and ships; the VPS entrypoint re-verifies and executes.
3. The workflow trusts nothing it is told: the manifest SHA-256 is pinned by the dispatcher, the manifest must validate (seven images, owner, digests, no `latest`), match the commit, environment and publishing run id, and that run must have succeeded with all 17 jobs. Tags never authorize anything.
4. Production additionally needs the numeric id of a successful **staging deploy** run for the same commit; its evidence artifact must say `deploy/succeeded`. The server independently requires a `succeeded` staging history record for that commit.
5. Frontend and admin images are environment-specific; the other five are rebuilt by every publish, so production digests differ from the staging-tested ones. The workflow detects this and refuses unless `accept_rebuilt_shared_images` is ticked. **Recommended follow-up:** let the publish workflow reuse tested digests for shared images so the bytes promoted to production are the bytes tested on staging.
6. Concurrency: one queue per environment in GitHub, never cancelling a started run; the VPS holds a single `flock` so staging and production cannot act at the same time.

## What a deployment does on the server (in order, stopping at the first failure)

validate request, size and hash the bundle, allowlist and extract it, re-validate manifest and image env, require staging record (production), preflight (env file mode, Docker, disk, RAM, swap, `compose config`, staging isolation), pull every image by digest and check its revision label equals the commit, start PostgreSQL only, **classify migration state** (`prisma migrate status`), then:

| Migration state | Behaviour |
|---|---|
| up to date | continue |
| pending, `allow_migrations` off | stop before touching running services; history `blocked_pending_migrations` (exit 20) |
| pending, allowed | production requires a verified recovery point (below), then forward-only `migrate deploy` |
| failed or partially applied | write `BLOCKED`, stop (exit 30). Nothing is retried or reversed |
| database ahead of the release | stop (exit 31) |
| unknown output | stop (exit 32) |

then start services, wait for health, require verifier and finalizer to stay running (no restarts) after a settle period, compare every running container's image ID with the manifest digest, run the smoke test locally and through Caddy, and finally record the release (`current`/`previous` links, `history.jsonl`).

**Recovery evidence (production migrations).** `recovery_point_id` must name an existing set under `/opt/porisrom/backups/sets` with `INTEGRITY_VERIFIED`, a passing `manifest.sha256`, an age of at most 30 hours, and at least one `RESTORE_VERIFIED` set must exist (integrity alone is not recovery evidence). Create the set only through the approved coordinator workflow; this tooling never runs backup capture.

## Failure, rollback and roll-forward

- **Verification failed, no migration applied in this run, previous release matches the live schema:** the entrypoint restores the previous images (`rolled_back`, exit 40) and the workflow fails.
- **Anything else** (migration applied, previous state not provable): `BLOCKED`. No automatic action. Operator investigates, then either rolls forward with a corrective release or, with database-owner approval, restores database **and** application together from the recovery point. Never restore only application images after finalized backup-workflow records exist (`deploy/PRODUCTION-DEPLOYMENT.md`).
- **Manual rollback** (`action=rollback`): images only, and only if `prisma migrate status` run with the previous release's own migration image says the schema is up to date, i.e. the database contains no migration unknown to that release. Otherwise refused.
- **Roll forward** is the default recovery for anything involving a migration.
- Clearing `BLOCKED` is a deliberate manual act on the server after the cause is understood.

## Release history and durability

On the VPS: `/var/lib/porisrom/deployments/<env>/history.jsonl` (append-only, no secrets), `current`/`previous` links, and each release's bundle (manifest, image env, compose files) under `/opt/porisrom/releases/<env>/<release-id>/`. GitHub keeps the evidence artifact 90 days. Include both server paths in an independent backup. Production manifests must also be retained with the release record and backed up elsewhere, as in the GHCR activation document.

## First deployment (production), briefly

1. Read-only VPS inspection (checklist in `SSH-DEPLOY-ACCESS.md`). Decide how the currently running stack is adopted: moving it to digest images recreates its containers while keeping the same project name and volumes. Confirm the existing project name and volume names first; if they differ from `porisrom-production`, stop and decide, because a different name would create empty volumes.
2. Apply server configuration with approval (SSH, sudoers, entrypoint, registry login, `staging.env`, Caddy).
3. Publish staging images and deploy staging (first staging bring-up is manual per `deploy/PRODUCTION-DEPLOYMENT.md`, then create `initialized`).
4. Verify staging manually (Google OAuth sign-in on `staging.` with the staging OAuth client, admin sign-in, one upload, realtime), then stop staging.
5. Publish production images (separate manifest), obtain a verified recovery point, dispatch production with `staging_run_id`, and `allow_migrations` only if migrations are pending and reviewed.
6. After the first successful production deployment, create `initialized` only if the stack was brought up manually; enable the backup timers per `deploy/backup/FIRST-DAILY-COMMISSIONING.md`.

## Staging procedure

Dispatch `action=staging-start` (checks resources, ports, isolation, then starts and smoke-tests the current staging release); deploy a release with `action=deploy, environment=staging`; verify; `action=staging-stop`. Stop keeps all staging data. To delete staging data, an operator does it by hand on the server; no workflow or script can.

## Manual verification that automation cannot do

- **Google OAuth:** on the target environment sign in with a test Google account through the marketplace; confirm redirect to the correct `AUTH_URL`, session cookie flags (`Secure`, `HttpOnly`), and that the Google console lists only that environment's redirect URIs.
- **Admin authentication:** sign in to the admin site with an admin account, confirm a non-admin is refused, and that admin pages call the intended API origin.
- Realtime (Socket.IO) connect and one upload through Caddy.
- Deployed release identity: confirm the `RESULT` release id and the `history.jsonl` entry; the applications do not expose a version endpoint (adding one would be an application change, listed below).

## Production release checklist

- [ ] CI run green for the exact commit; publishing run green; manifest SHA-256 recorded and backed up.
- [ ] Staging deployment run for the same commit succeeded; shared-image rebuild reviewed.
- [ ] Migrations reviewed; recovery point verified (integrity and a restore-verified set); database-owner approval recorded if migrating.
- [ ] Memory and disk gates acceptable; staging stopped.
- [ ] Reviewers on the `production` environment approve.
- [ ] After deployment: smoke result, manual OAuth and admin checks, release recorded.

## Remaining blockers and follow-ups

1. SSH key, sudoers, entrypoint installation, GitHub environments and secrets, pinned host key (all unapplied).
2. GHCR first publish (activation strategy, `ghcr-publish` protection), then the VPS registry credential.
3. Read-only VPS inspection: existing project name and volumes, port 3100, Caddy configuration, who owns what under `/opt/porisrom`, and the pending reboot.
4. Trusted-proxy application change and tests before production traffic.
5. Staging DNS records and Google OAuth client, Cloudinary account/namespace and database for staging.
6. Backup-coordinator mTLS route design in Caddy.
7. Optional: reuse tested digests for shared images; a release identity endpoint; Caddy configuration validation.
