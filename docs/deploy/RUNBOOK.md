# Porisrom deployment runbook

Companion documents: `SSH-DEPLOY-ACCESS.md` (server and GitHub settings), `STAGING-AND-RESOURCES.md`, `CADDY-AND-TRUST-PROXY.md`, `deploy/PRODUCTION-DEPLOYMENT.md` (first, manual bring-up), `docs/ci/GHCR-ACTIVATION.md` (publishing).

## Status of this work

| Area | Implemented | Locally validated | Remotely untested |
|---|---|---|---|
| `deploy.yml` workflow | yes | actionlint, policy checks (incl. negative cases), invariant tests | everything that needs GitHub: environments, approvals, artifact download by run id, the publishing and staging-run checks against the API |
| Request grammar, manifest/staging/sign-off gates, promotion, evidence | yes | unit tests (JS and bash parsers agree; injection rejected; exact-digest promotion; every sign-off check) | the GitHub-side calls themselves |
| Server entrypoint | yes | fixed `HOME`/`DOCKER_CONFIG`/`PATH`/locale and removal of caller `DOCKER_*`/`COMPOSE_*`/`GH_*`/proxy variables, token handling (never argv, logs or traces; redacted gh errors; strict token file), registry-credential check, `bash -n`, ShellCheck clean, sourced unit tests, real `tar` archive attacks, origin/recovery/promotion helpers, for parser, bundle allowlist, image env, migration classification, isolation check, no-delete/no-eval assertions | Docker, Compose, locks, disk/RAM gates, pull by digest, migrations, rollback, staging start/stop, history |
| Smoke test | yes | against a mock server (pass and four failure classes) | against real services and Caddy |
| Staging override | yes | `docker compose config` with placeholders: project, volumes, ports, limits | a real staging start |
| Caddy | proposal only | syntax validation attempted but the downloaded binary was not allowed to run in this session | all |
| SSH restriction, sudoers, keys (dedicated `porisrom-ci-staging` / `porisrom-ci-production` users, root-owned `restrict` forced-command keys, per-user sudoers) | specified; `bootstrap-ci-access.sh` and `verify-ci-ssh.sh` written | `bash -n`, ShellCheck, key validation, fail-closed rollback and key-deletion gating tests | everything that needs the VPS: users, sshd acceptance, sudoers (`sudo`/`visudo` flavour on Ubuntu 26.04), authentication tests |

## Architecture

1. **Publish** (`publish-images.yml`, environment `ghcr-publish`) produces the seven digests and `release-manifest.json` for a commit and environment.
2. **Deploy** (`deploy.yml`) verifies and ships; the VPS entrypoint re-verifies and executes.
3. The workflow trusts nothing it is told: the manifest SHA-256 is pinned by the dispatcher, the manifest must validate (seven images, owner, digests, no `latest`), match the commit, environment and publishing run id, and that run must have succeeded with all 17 jobs. Tags never authorize anything.
4. Production additionally needs the numeric id of a successful **staging deploy** run for the same commit; its evidence artifact must say `deploy/succeeded`. The server independently requires a `succeeded` staging history record for that commit.
5. **Promotion, not rebuild.** Frontend and admin bake environment origins and are built per environment; the other five images (backend, migrate, admission, verifier, finalizer) are identical across environments. A production *publish* therefore requires `staging_deploy_run_id` and `staging_signoff_run_id`, verifies both, and **reuses the exact staging-tested digests** for those five (they are verified and scanned again, not rebuilt). Frontend and admin are built for production and then checked independently: the environment label, the declared API host present in the frontend bundles, and no CI placeholder origin. At deploy time production requires exact digest equality, and the server independently requires a successful staging deployment with the same SHA-256 over the five shared references. The old `accept_rebuilt_shared_images` switch no longer exists.
6. **Operator sign-off.** Automated staging success is not enough. After deploying staging, a person performs the manual checks (Google OAuth on the staging client, admin sign-in and non-admin refusal, realtime and an upload) and dispatches **Staging sign-off** (environment `staging-signoff`, a second reviewer approves). Its artifact is required by both the production publish and the production deploy.
7. Concurrency: one queue per environment in GitHub, never cancelling a started run; the VPS holds a single `flock` so staging and production cannot act at the same time.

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

then start PostgreSQL, **recreate** every application and worker container (`--force-recreate`, never reuse), wait for health (the workers report healthy only after their real startup checks), verify the running state of each container (below), require verifier and finalizer to stay running and healthy (no restarts) after a settle period, compare every running container's image ID with the manifest digest, run the smoke test locally and through Caddy, and finally record the release (`current`/`previous` links, `history.jsonl`).

## Secret delivery, container reconciliation and readiness

**Why.** Standalone Compose bind-mounts file secrets with the host file's owner and mode; the service-level `uid`/`gid`/`mode` keys are Swarm-only and ignored. A root `0600` key is therefore unreadable by the `node` (1000) runtime user (`EACCES`). Compose's `config-hash` label also does not cover a secret's path or content, so `compose up` silently **reuses** an existing container with its old mounts after a secret is repointed or rotated. That reuse is why the staging deploy of `20261222T192522Z-c6327e0c21ee` failed again after the manual copies passed `compose run` probes: probes create fresh containers, while `up` restarted the old admission container, which still mounted the root-only key.

**What the entrypoint does now** (`prepare_secret_delivery`, inside `preflight`):

1. Each of the seven `*_FILE` values in the env file is validated. The file must be inside the env directory, with no `..` in the path, a regular file reached without symlinks, owned by root, and 1 B to 64 KiB in size. Private keys must be mode `0600` with one link; certificates must not be group or world writable. Any problem stops the deploy (exit 78) before anything is touched. `configure-staging-env.sh check` additionally requires the canonical `staging-pki/runtime/<file>` paths.
2. Docker must not run with user-namespace remapping or in rootless mode, because ownership would not map.
3. The files are copied into `/var/lib/porisrom/deployments/<env>/compose-secrets/` (`root 0700`) via a temp file, `chown 0:1000`, `chmod 0440`, `cmp` and an atomic rename. Only root and GID 1000 inside the containers can read them; the canonical keys stay `root 0600`. Compose is pointed at the copies through the process environment, which overrides the env file. Nothing is written into the attested release directory.
4. Every application and worker container is recreated on each deploy, rollback and `staging-start`, so rotated material and path changes always reach the running process.
5. `verify_runtime_state` then checks each service:
   - exactly one container, created during this run;
   - its `config-hash` equal to `compose config --hash`;
   - its running mounts identical to the declared mounts (type, source, target, read-only);
   - its delivered secret files byte-identical to the canonical files.
6. On any failure, `record_failure_diagnostics` logs state, exit code, OOM, restart count, health and mounts. It saves the last 200 log lines of each container to `/var/lib/porisrom/deployments/<env>/logs/<time>-diagnostics/` (root only, never sent to GitHub).

**Real readiness.** Each service proves it can work before it reports ready:
- **Admission** checks its database credential (`SELECT 1`) before listening. It exposes `GET /health/mtls`, which returns 200 only for an authorized client certificate.
- **Verifier** checks its signing key, inbox, output directories and database, plus an mTLS round trip to admission.
- **Finalizer** completes one processing pass.

Only then does each worker write `/tmp/porisrom-ready`, which its Compose health check tests. The verifier's candidate inbox is mounted at `/artifacts/backup-candidates`, beside (not inside) the read-only `/artifacts/private` volume, so no mountpoint has to exist inside a volume.

**Rotation or path change.** Replace the file under `staging-pki/runtime/` (root-owned; mode `0600` for keys). Run `configure-staging-env.sh check`, then deploy or run `staging-start`. Copies elsewhere are refused. `configure-staging-env.sh normalize-secret-paths` rewrites a `*_FILE` value to the canonical path, but only when the referenced file is byte-identical to the canonical file.

**Recovering a failed staging deployment that left `BLOCKED`.** Run `sudo porisrom-deploy-entrypoint staging recover-blocked`. It is interactive and runs on the server only; the CI sudoers rule cannot reach it.

Before it does anything, it requires:
- a staging `BLOCKED` marker whose last history record is `failed_blocked`, with no migration applied;
- no `IN_PROGRESS` marker;
- the recorded database identity;
- an up-to-date schema.

It then shows a summary and asks the operator to type the release id. Only after that does it stop staging, move the marker to `recovery/` and record `cleared` in history. Volumes and data are never touched. A production `BLOCKED` is still cleared only by the manual procedure above.

**Recovery evidence (production migrations).** `recovery_point_id` must name an existing set under `/opt/porisrom/backups/sets` with `INTEGRITY_VERIFIED`, a passing `manifest.sha256`, an age of at most 30 hours, and at least one `RESTORE_VERIFIED` set must exist (integrity alone is not recovery evidence). Create the set only through the approved coordinator workflow; this tooling never runs backup capture.

## Failure, rollback and roll-forward

- **Verification failed, no migration applied in this run, previous release matches the live schema:** the entrypoint restores the previous images (`rolled_back`, exit 40) and the workflow fails.
- **Anything else** (migration applied, previous state not provable): `BLOCKED`. No automatic action. Operator investigates, then either rolls forward with a corrective release or, with database-owner approval, restores database **and** application together from the recovery point. Never restore only application images after finalized backup-workflow records exist (`deploy/PRODUCTION-DEPLOYMENT.md`).
- **Manual rollback** (`action=rollback`): images only, and only if (1) `prisma migrate status` run with the previous release's own migration image says the schema is up to date, (2) the previous and current migrate images ship an identical migration directory, and (3) both can be read. Anything uncertain is a refusal. Data written by newer code in an unchanged schema cannot be proven compatible by tooling, so a rollback is approved by a person and roll-forward remains the default.
- **Interrupted operations.** Deployments run in a detached worker, so a dropped SSH session does not stop them. If a worker dies mid-change (power loss, kill), `IN_PROGRESS` remains and every later request is refused until an operator inspects the server and the release log under `/var/lib/porisrom/deployments/<env>/logs/` and removes the marker.
- **Roll forward** is the default recovery for anything involving a migration.
- Clearing `BLOCKED` is a deliberate manual act on the server after the cause is understood.

## Release history and durability

On the VPS: `/var/lib/porisrom/deployments/<env>/history.jsonl` (append-only, no secrets), `current`/`previous` links, and each release's bundle (manifest, image env, compose files) under `/opt/porisrom/releases/<env>/<release-id>/`. GitHub keeps the evidence artifact 90 days. Include both server paths in an independent backup. Production manifests must also be retained with the release record and backed up elsewhere, as in the GHCR activation document.

## First deployment (production), briefly

1. Read-only VPS inspection (checklist in `SSH-DEPLOY-ACCESS.md`). Then, locally as root, run `porisrom-deploy-entrypoint production adopt-record`. It refuses unless project `porisrom-production` owns the volume `porisrom-production_production_postgres_18`, exactly one running postgres container mounts it, and the database has an applied migration history; it prints the database name, volume creation time and PostgreSQL system identifier and requires you to type the database name. The record (`/var/lib/porisrom/deployments/production/identity`) is what later stops Compose from ever silently starting a replacement empty database. If the names differ, **stop and decide**; do not adopt.
2. Apply server configuration with approval (SSH, sudoers, entrypoint, registry login, `staging.env`, Caddy).
3. Publish staging images and deploy staging (first staging bring-up is manual per `deploy/PRODUCTION-DEPLOYMENT.md`, then create `initialized`).
4. Verify staging manually (Google OAuth sign-in on `staging.` with the staging OAuth client, admin sign-in, one upload, realtime), then stop staging.
5. Publish production images (separate manifest), obtain a verified recovery point, dispatch production with `staging_run_id`, and `allow_migrations` only if migrations are pending and reviewed.
6. Enable the backup timers per `deploy/backup/FIRST-DAILY-COMMISSIONING.md`. Recovery evidence is only accepted from sets created **after** the adoption record, so a first post-adoption backup (and restore rehearsal) must exist before the first migrating deployment.

## Reviewed hashes (server scripts)

SHA-256 of the LF files in `deploy/server/` at the commit that carries this table. The workflow's `identify` step compares the first two with the installed files; `bootstrap-ci-access.sh install-entrypoint` verifies them before installing. A test fails when this table and the files drift apart.

| File | SHA-256 |
|---|---|
| `porisrom-deploy-entrypoint` | `a7d1a2e9f5aa747f83b073c03846102e5fceef9af65296d563cb2480bf4966f4` |
| `porisrom-smoke.sh` | `9e5ad6b72888d647f433488cae3c1c304859fab6338d9bbc891a77d966bf066c` |
| `bootstrap-ci-access.sh` | `acc6cd40861ad479ca968d06fe30d61c5f8c6200c2c22e5940bc84103df3356c` |
| `verify-ci-ssh.sh` | `38482271e54ca7b817866accc16f07a4acfe0cc2e3ae8c4156898395d5bd80bf` |

(Previous entrypoint hashes: `27caf7fcf0ae4ffb7a79ec5e3704767111fa1d589b793d0bce4f0f04d105612a` (release c6327e0, before deterministic secret delivery) and `02eb5278388f14445980e10252459f311de0917aaafe2b2c5e692b81b29c1719` (before Phase 5.3); the smoke script is unchanged.)

## First staging deployment (bootstrap dependency)

**Why it needs a manual step.** The entrypoint refuses every request for an environment until `adopt-record` has recorded its PostgreSQL volume and cluster identity, and `adopt-record` needs an already running `porisrom-<env>` PostgreSQL with applied migrations. Production additionally requires a successful *staging* deployment of the same commit recorded in `/var/lib/porisrom/deployments/staging/history.jsonl` on this same server, and only the workflow writes that record. So staging is brought up by hand **up to a migrated, role-provisioned database**, adopted, and then deployed by the workflow like any other release. Everything is run by the same functions the entrypoint uses, with the same pinned Compose invocation (`compose_for`), so staging stays on project `porisrom-staging` and the volume `porisrom-staging_production_postgres_18` and never touches the production project, volume, containers, ports or environment file.

Prerequisites: the bootstrap in `SSH-DEPLOY-ACCESS.md` (steps 0 to 11) is complete; staging DNS, the staging Google OAuth client, the staging Cloudinary namespace and TLS/signing material exist (see the follow-ups below); staging images and the manifest were published for this commit with `environment=staging` (record the publishing run id `RUN` and the printed manifest SHA-256 `MANIFEST_SHA`); the host has at least 4 GiB `MemAvailable` once staging runs. Every script below is `bash -euo pipefail`: the first failed check ends it, nothing continues past it.

**1. Build the bundle from that publishing run (WS, clean checkout of exactly the commit).**

```bash
bash -euo pipefail <<'EOS'
SHA=<40-hex commit>; RUN=<publishing run id>; MANIFEST_SHA=<manifest sha256 printed by that run>
cd "$(git rev-parse --show-toplevel)"
[ "$(git rev-parse HEAD)" = "$SHA" ] || { echo "check out exactly $SHA"; exit 1; }
git diff --quiet HEAD || { echo "working tree is not clean"; exit 1; }
WORK=$(mktemp -d); echo "work dir: $WORK"
gh run download "$RUN" --repo luitstudio/porisrom -n "release-manifest-$SHA-staging" -D "$WORK/manifest"
[ "$(sha256sum "$WORK/manifest/release-manifest.json" | cut -d' ' -f1)" = "$MANIFEST_SHA" ] || { echo "manifest SHA-256 differs from the publishing run"; exit 1; }
node scripts/ci/deploy-cli.mjs bundle --manifest "$WORK/manifest/release-manifest.json" --out "$WORK/bundle-files"
(cd "$WORK/bundle-files" && tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='2000-01-01 00:00Z' -cf ../bundle.tar \
  release-manifest.json release.images.env release.meta compose.production.yml compose.production.images.yml compose.vps-staging.yml migration-role-shell-bootstrap.sql)
git show "$SHA:deploy/backup-admission-role-provision.sql" > "$WORK/backup-admission-role-provision.sql"
sha256sum "$WORK/bundle.tar" "$WORK/backup-admission-role-provision.sql"
EOS
# scp "$WORK"/bundle.tar "$WORK"/backup-admission-role-provision.sql deploy@"$VPS":/home/deploy/
```

**2. Create `/etc/porisrom/staging.env` (VPS).** Start from `deploy/staging.env.example` and add every key `check_isolation` compares (the same names as `deploy/production.env.example`, including the worker identities, TLS and signing file paths and `PORISROM_BACKUP_CANDIDATE_ROOT=/opt/porisrom/staging-backups/candidates`). Generate fresh values for all of them: no credential, identity, database name, channel prefix, OAuth client, Cloudinary namespace, TLS or signing file may equal production's. `BACKEND_URL` and `NEXT_PUBLIC_BACKEND_URL` must be `https://api-staging.porisrom.com`. Never paste values into a shell line.

```bash
sudo bash -euo pipefail <<'EOS'
[ ! -e /etc/porisrom/staging.env ] || { echo "/etc/porisrom/staging.env already exists: review it, do not overwrite"; exit 1; }
install -d -o root -g 1000 -m 0750 /opt/porisrom/staging-backups /opt/porisrom/staging-backups/candidates
install -o root -g root -m 0600 /dev/null /etc/porisrom/staging.env
EOS
sudoedit /etc/porisrom/staging.env                                      # fill every value; nothing goes through your shell history
sudo bash -euo pipefail <<'EOS'
source /usr/local/sbin/porisrom-deploy-entrypoint        # defines functions only; main runs only when executed
[ "$(stat -c '%U %a' /etc/porisrom/staging.env)" = "root 600" ]
check_isolation /etc/porisrom/production.env /etc/porisrom/staging.env   # prints only the NAMES of shared or missing keys; must print nothing
EOS
```

**3. Verify and extract the release with the entrypoint's own validators (VPS).**

```bash
sudo env SHA=<40-hex commit> MANIFEST_SHA=<manifest sha256> BUNDLE_SHA=<bundle.tar sha256 from step 1> BUNDLE=/home/deploy/bundle.tar bash -euo pipefail <<'EOS'
source /usr/local/sbin/porisrom-deploy-entrypoint
setup_context staging
[ ! -e "$STATE/identity" ]                                              # nothing adopted yet
[ ! -e "$STATE/initialized" ]
[ "$(sha256sum "$BUNDLE" | cut -d' ' -f1)" = "$BUNDLE_SHA" ]
[ "$(stat -c %s "$BUNDLE")" -le "$MAX_BUNDLE_BYTES" ]
tar -tvf "$BUNDLE" | validate_bundle_listing
REL="$RELEASES/$(date -u +%Y%m%dT%H%M%SZ)-${SHA:0:12}"
install -d -m 0750 "$REL"
tar -xf "$BUNDLE" --no-same-owner --no-same-permissions --no-overwrite-dir -C "$REL"
chmod 0640 "$REL"/*; chown -R root:root "$REL"
[ "$(sha256sum "$REL/release-manifest.json" | cut -d' ' -f1)" = "$MANIFEST_SHA" ]
validate_images_env "$REL/release.images.env"
grep -q "\"sha\": \"$SHA\"" "$REL/release-manifest.json"
grep -q '"environment": "staging"' "$REL/release-manifest.json"
grep -q '"status": "complete"' "$REL/release-manifest.json"
[ "$(meta_value "$REL/release.meta" source_sha)" = "$SHA" ]
[ "$(meta_value "$REL/release.meta" environment)" = staging ]
problems=$(build_config_problems staging "$REL" "$ENV_FILE"); [ -z "$problems" ] || { printf '%s\n' "$problems"; exit 1; }
require_registry_credential
WORK=$(mktemp -d); verify_attestations "$REL" "$SHA"                    # all seven images and the bundle files, as in a deployment
for var in $IMAGE_VARS_REAL; do
  ref=$(env_value "$REL/release.images.env" "$var"); docker pull --quiet "$ref" >/dev/null
  [ "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$ref")" = "$SHA" ]
done
install -o root -g root -m 0600 /home/deploy/backup-admission-role-provision.sql /root/porisrom-bootstrap/backup-admission-role-provision.sql
printf 'REL=%s\n' "$REL" > /root/porisrom-bootstrap/staging-release.env
echo "verified release directory: $REL"
EOS
```

Compare the SHA-256 of `/root/porisrom-bootstrap/backup-admission-role-provision.sql` with the value printed in step 1 (it is not part of the attested bundle). Record production's state so isolation can be proven afterwards:

```bash
sudo bash -euo pipefail <<'EOS'
docker ps -q --filter label=com.docker.compose.project=porisrom-production | sort > /root/porisrom-bootstrap/production-containers.before
docker volume inspect --format '{{.CreatedAt}}' porisrom-production_production_postgres_18 > /root/porisrom-bootstrap/production-volume.before
[ -z "$(docker volume ls -q --filter name=porisrom-staging)" ]          # no staging volume exists yet
[ -z "$(docker ps -a -q --filter label=com.docker.compose.project=porisrom-staging)" ]
for p in 4400 3300 3301; do ! ss -Hltn "sport = :$p" | grep -q . || { echo "port $p in use"; exit 1; }; done
EOS
```

**4. Start PostgreSQL only, then schema, roles and taxonomy (VPS).** Follows `deploy/PRODUCTION-DEPLOYMENT.md` steps 5 and 6 with the staging invocation; migrations are forward-only and nothing is reset.

```bash
sudo bash -euo pipefail <<'EOS'
source /usr/local/sbin/porisrom-deploy-entrypoint; source /root/porisrom-bootstrap/staging-release.env
setup_context staging; compose_for "$REL"                              # COMPOSE = the exact pinned invocation the entrypoint uses
"${COMPOSE[@]}" up -d --wait --wait-timeout 120 postgres
[ "$(docker volume inspect --format '{{index .Labels "com.docker.compose.project"}}' "$PG_VOLUME")" = porisrom-staging ]
"${COMPOSE[@]}" exec -T postgres sh -lc 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$REL/migration-role-shell-bootstrap.sql"
"${COMPOSE[@]}" --profile migration run --rm -T migrate migrate deploy
"${COMPOSE[@]}" exec -T postgres sh -lc 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < /root/porisrom-bootstrap/backup-admission-role-provision.sql
"${COMPOSE[@]}" --profile migration run --rm -T --env SEED_LAUNCH_DATA=false --entrypoint node migrate dist/seed.js
"${COMPOSE[@]}" exec -T postgres sh -lc 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT (SELECT COUNT(*) FROM \"Category\"), (SELECT COUNT(*) FROM \"Skill\")"'   # expect 9|12
EOS
```

Then, interactively and **without putting passwords on a command line**, set the four runtime role passwords in a `sudo docker compose … exec -it postgres sh -lc 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'` session (`\password porisrom_backend_runtime`, `porisrom_admission_runtime`, `porisrom_dispatcher_runtime`, `porisrom_finalizer_runtime`) and put the same values into the matching URLs in `/etc/porisrom/staging.env`; register the **staging** verifier workload identity and its signing key as described in `PRODUCTION-DEPLOYMENT.md` step 5 (staging-only certificate and key; `check_isolation` already refuses shared ones). Do this before the first workflow deployment, which starts the verifier.

**5. Adopt staging (VPS, interactive, local only).**

```bash
sudo /usr/local/sbin/porisrom-deploy-entrypoint staging adopt-record    # needs a terminal; type the staging database name to confirm
sudo cat /var/lib/porisrom/deployments/staging/identity                 # project, volume, creation time, system identifier, database name (no secrets)
```

It refuses unless project `porisrom-staging` owns `porisrom-staging_production_postgres_18`, exactly one staging postgres container mounts it, and `_prisma_migrations` holds at least one row. From now on every request verifies that volume and cluster before PostgreSQL is started.

**6. Prove isolation, free memory, then let the workflow take over (VPS).**

```bash
sudo bash -euo pipefail <<'EOS'
source /usr/local/sbin/porisrom-deploy-entrypoint; source /root/porisrom-bootstrap/staging-release.env
[ "$(docker ps -q --filter label=com.docker.compose.project=porisrom-production | sort)" = "$(cat /root/porisrom-bootstrap/production-containers.before)" ]
[ "$(docker volume inspect --format '{{.CreatedAt}}' porisrom-production_production_postgres_18)" = "$(cat /root/porisrom-bootstrap/production-volume.before)" ]
docker volume ls --format '{{.Name}}' | grep '^porisrom-staging_'       # only staging volumes
setup_context staging; compose_for "$REL"; "${COMPOSE[@]}" stop postgres  # stop (never down): data and identity stay; frees memory for the 4 GiB gate
EOS
printf 'v1 identify\n' | sudo /usr/local/sbin/porisrom-deploy-entrypoint staging    # initialized=yes
```

Finally dispatch **Deploy** (`environment=staging`, `action=deploy`, `allow_migrations` off) for the same commit from `feature/porisrom-v4`. The release order check passes (no earlier deployment), the schema is already up to date, the workflow starts all services, verifies image identity and smoke tests, and records the `succeeded` history entry that production requires. Then run the manual verification, **Staging sign-off**, publish production (promotion of the staging digests), adopt production (`porisrom-deploy-entrypoint production adopt-record`, section above) and deploy production from `main` or a `release/*` branch.

**If a step fails before `adopt-record`:** nothing is recorded and no request can reach the entrypoint for staging. Fix the cause and repeat; removing staging containers or the staging volume is a manual, separately approved act (no script here deletes data) and must name `porisrom-staging_*` resources only. Never remove or recreate a volume after adoption: the entrypoint refuses to start against a recreated volume.

## Staging procedure

Dispatch `action=staging-start` (checks resources, ports, isolation, then starts and smoke-tests the current staging release); deploy a release with `action=deploy, environment=staging`; verify; `action=staging-stop`. Stop keeps all staging data. To delete staging data, an operator does it by hand on the server; no workflow or script can.

## Manual verification that automation cannot do

- **Google OAuth:** on the target environment sign in with a test Google account through the marketplace; confirm redirect to the correct `AUTH_URL`, session cookie flags (`Secure`, `HttpOnly`), and that the Google console lists only that environment's redirect URIs.
- **Admin authentication:** sign in to the admin site with an admin account, confirm a non-admin is refused, and that admin pages call the intended API origin.
- Realtime (Socket.IO) connect and one upload through Caddy.
- Deployed release identity: confirm the `RESULT` release id and the `history.jsonl` entry; the applications do not expose a version endpoint (adding one would be an application change, listed below).

## Production release checklist

- [ ] CI run green for the exact commit; publishing run green; manifest SHA-256 recorded and backed up.
- [ ] Staging deployment run for the same commit succeeded and the **Staging sign-off** run (Google OAuth, admin authentication, realtime/upload) is green.
- [ ] Production publish was a promotion: the five shared digests equal the staging-tested ones.
- [ ] Migrations reviewed; recovery point verified (integrity and a restore-verified set); database-owner approval recorded if migrating.
- [ ] Memory and disk gates acceptable; staging stopped.
- [ ] Reviewers on the `production` environment approve.
- [ ] After deployment: smoke result, manual OAuth and admin checks, release recorded.

## Remaining blockers and follow-ups

1. Dedicated CI users, restricted keys, sudoers, entrypoint installation, GitHub environment secrets/variables and the pinned host key (all unapplied; follow `SSH-DEPLOY-ACCESS.md`). The first staging deployment needs the manual bring-up above.
2. GHCR first publish (activation strategy, `ghcr-publish` protection), then the VPS registry credential.
3. Read-only VPS inspection: existing project name and volumes, port 3100, Caddy configuration, who owns what under `/opt/porisrom`, and the pending reboot.
4. Trusted proxy: the application setting exists (`TRUSTED_PROXY`, disabled); verify the hop topology on staging and enable an exact peer before production traffic.
5. Staging DNS records and Google OAuth client, Cloudinary account/namespace and database for staging.
6. Backup-coordinator mTLS route design in Caddy.
7. Signed provenance verification is implemented (`gh attestation verify`, default enforce) but unexercised: install `gh` on the VPS and confirm flags and API access on staging first. New backup sets record the database identity; take and restore-verify one before the first production migration. Optional: a release identity endpoint; a Caddy syntax check of the proposal on a machine where the binary may run.
8. Rotate the exposed mTLS proxy token with `MTLS-PROXY-TOKEN-ROTATION.md` (operator action, approval needed). Install `gh` and the registry credential before the first attested deployment; the first run needs a staging check of flags and API access.
9. Frontend container health: collect `docker inspect` health output for the live container (see `SECURITY-REVIEW.md`, Phase 5.2); redeploying an image built from this branch brings the corrected `/api/health` check.
