# Checkpoint 2026-12-23: permanent deployment reliability fix (staging)

**Update, 2026-12-23 12:21 IST: the core integration verification passed (section 5). The next step is section 8.** Sections 1 and 6 describe the state before that run; the working tree listed in section 1 is committed together with this file.

Nothing has been pushed, published or deployed. Neither the live VPS nor production was touched, and no volume was deleted. Resume from here without repeating the completed items.

## 1. Repository state

- Checkout: `d:\porishrom\porisrom`, branch `fix/deploy-lifecycle-reliability`, from `origin/main` `c6327e0` (the failed staging release `20261222T192522Z-c6327e0c21ee`). Not pushed.
- Local commits:
  - `a7d93d0` fix(deploy): deterministic secret delivery, container reconciliation and real readiness.
  - `5003f5a` chore(deploy): ShellCheck-clean new code; race-free harness assertions. **The candidate images were built from this commit.**
  - `a0448ea` ci: lifecycle integration test as a required CI job. **This is superseded by the reduced scope;** the working tree reverts its CI part (see below).
- Uncommitted working-tree changes (all intended to be committed together on resume):
  - `.github/workflows/verify.yml`, `scripts/ci/publish-lib.mjs`, `scripts/ci/publish.test.mjs` are staged, restored to `5003f5a`. This removes the 90-minute "Deployment lifecycle integration" job and its `REQUIRED_CI_JOBS` entry, so CI does not build seven images on every run. The harness stays in the repo as a manual pre-release check.
  - `docs/deploy/RUNBOOK.md`:
    - New section "Secret delivery, container reconciliation and readiness" (root cause, delivery, rotation, `recover-blocked`).
    - Updated "What a deployment does" paragraph.
    - Reviewed-hash table: entrypoint `a7d1a2e9f5aa747f83b073c03846102e5fceef9af65296d563cb2480bf4966f4`; the old `27caf7fc…` is kept as history.
    - One stray Windows-1252 byte (0x85, line ~184 originally) converted to UTF-8 `…`.
  - `scripts/run-deploy-lifecycle-it.mjs`: installs `bash` in the DinD host (the `docker:29-dind` image has none; this broke the first run). It now stops after a failed `prepare`, and has a new `--scope core` (host A only).
  - `scripts/it/deploy-lifecycle/scenarios.sh`: new verb `core` = phase A (baseline reproduction) + phase B up to B4 + a production-untouched check.
  - This file.
- `deploy/server/*` is unchanged since `5003f5a`. LF SHA-256 of the committed files:

| File | SHA-256 |
|---|---|
| `porisrom-deploy-entrypoint` | `a7d1a2e9f5aa747f83b073c03846102e5fceef9af65296d563cb2480bf4966f4` |
| `porisrom-smoke.sh` (unchanged) | `9e5ad6b72888d647f433488cae3c1c304859fab6338d9bbc891a77d966bf066c` |
| `bootstrap-ci-access.sh` (unchanged) | `acc6cd40861ad479ca968d06fe30d61c5f8c6200c2c22e5940bc84103df3356c` |
| `verify-ci-ssh.sh` (unchanged) | `38482271e54ca7b817866accc16f07a4acfe0cc2e3ae8c4156898395d5bd80bf` |
| `configure-staging-env.sh` | `686d1cf06e3ac4214521b05e266e135cb11ed87d6f8b4e5bc605ed11bec544af` |

## 2. Root cause of the latest admission crash

**Status: reproduced locally with the actual release c6327e0 images (section 5, A1-A3). Not yet confirmed from VPS logs** (no VPS access from this workstation; GitHub job logs need authentication).

Mechanism, reproduced in a disposable DinD host (Docker 29 / Compose v5):

1. Standalone Compose bind-mounts file secrets with the host file's owner and mode and ignores `uid`/`gid`/`mode` (Swarm only). The canonical key is root `0600`, so the `node` user (1000) gets `EACCES` and admission exits 1. That was the first failure.
2. The manual workaround copied the keys to `staging-pki/compose-secrets/` (root:1000 0440) and repointed `*_FILE` in `staging.env`. Compose's `com.docker.compose.config-hash` does **not** include a secret's source path or content. The next `compose up` therefore printed `Starting` (not `Recreate`) and reused the exited admission container. That container still mounted the original root-only key, so it hit `EACCES` and exit 1 again.
3. The isolated `compose run` probes passed because `run` always creates a fresh container with the new mounts.

Read-only evidence to collect on the VPS (operator, no changes):

```bash
sudo docker inspect porisrom-staging-admission-1 --format 'created={{.Created}} exit={{.State.ExitCode}} hash={{index .Config.Labels "com.docker.compose.config-hash"}}{{range .Mounts}}{{"\n"}}{{.Destination}} <- {{.Source}}{{end}}'
sudo docker logs --tail 30 porisrom-staging-admission-1 2>&1 | grep -m3 -E 'EACCES|Error'
sudo grep -hE 'admission-1 +(Starting|Recreate|Created)' /var/lib/porisrom/deployments/staging/logs/*-deploy.log | tail -n 4
```

Confirmed if: `/run/secrets/admission_tls_key <- /etc/porisrom/staging-pki/runtime/admission.key` (not `compose-secrets`), a `created` time from the **first** failed attempt, an `EACCES … /run/secrets/admission_tls_key` log line, and `Starting` (not `Recreate`) in the latest deploy log.

## 3. The fix (commits `a7d93d0`, `5003f5a`)

- **Secret delivery** (`porisrom-deploy-entrypoint`, `prepare_secret_delivery`):
  - All seven `*_FILE` sources are validated: under `/etc/porisrom`, no symlinks or `..`, root-owned, 1 B–64 KiB; keys `0600` with one link; certificates not group or world writable.
  - Refuses userns-remap or rootless Docker.
  - Copies each file atomically to `/var/lib/porisrom/deployments/<env>/compose-secrets/` (dir root 0700, files `0:1000 0440`) and points Compose at the copies via process environment.
  - Canonical keys stay root `0600`. Nothing is written into the attested release directory.
- **Reconciliation:**
  - Every deploy, rollback and `staging-start` recreates the app and worker containers (`--force-recreate`); PostgreSQL is never recreated.
  - `verify_runtime_state` checks per service: one container, created this run, config-hash equal to `compose config --hash`, running mounts equal to declared mounts, and delivered files byte-identical to canonical.
  - On failure, diagnostics (state, exit code, OOM, restarts, health, mounts; last 200 log lines) are written root-only under `logs/<ts>-diagnostics/` and never streamed to GitHub.
  - Images must run as `node`.
- **Verifier mountpoint:** the inbox is mounted at `/artifacts/backup-candidates`, beside the read-only `/artifacts/private` volume instead of nested inside it. No mountpoint has to exist in any volume, new or existing, and no volume is modified.
- **Compose file:** Swarm-only `uid`/`gid`/`mode` removed. Verifier and finalizer health checks test a ready file written only after their real startup checks.
- **Real startup readiness:**
  - Admission: DB `SELECT 1` before listening, plus `GET /health/mtls`.
  - Verifier: signing key, inbox, output dirs, DB, and an mTLS round trip to admission.
  - Finalizer: first processing pass.
- **Recovery without host workarounds:**
  - `sudo porisrom-deploy-entrypoint staging recover-blocked` is interactive and staging-only. It requires `failed_blocked` with zero migrations, the database identity and an up-to-date schema, and a typed release id. It archives `BLOCKED` and records `cleared`. It is not reachable through the CI sudoers rule.
  - `sudo configure-staging-env.sh normalize-secret-paths` rewrites `*_FILE` back to the canonical paths, only when content is byte-identical.
  - `configure-staging-env.sh check` rejects non-canonical paths.
- **Unchanged gates:** attestations, digest pinning, revision-label check, migration classification, recovery point and rollback rules, replay protection, the IN_PROGRESS/BLOCKED markers, and non-root, read-only containers.

## 4. Verification completed (do not repeat)

| Check | Result | Log |
|---|---|---|
| CI unit suites `node --test scripts/ci/*.test.mjs`, Linux (node:22-bookworm), non-root user `node`, with curl and jq | **88 / 88 pass, 0 fail, 0 skipped** | `D:\porishrom\it-build\logs-core\linux-unit-suites.log` |
| `node scripts/test-production-deployment-config.mjs` (same container) | **passed** ("production deployment credential and role configuration passed") | `D:\porishrom\it-build\logs-core\production-config-test.log` |
| `scripts/ci/publish.test.mjs` after removing the CI job (Windows) | 16 / 16 pass | — |
| `scripts/ci/deploy-bootstrap.test.mjs` with the updated hash table (Windows) | 10 / 10 pass | — |
| Minimal DinD reproduction of the root cause (container reuse, unchanged config-hash, old mount, EACCES) and of `--force-recreate` fixing it | reproduced | earlier session (not stored in the repo) |

The 88 include the new regression tests:
- secret source validation;
- delivery modes, ownership, rotation and userns refusal (Linux-only);
- declared-vs-running mount comparison;
- the static lifecycle contract (force-recreate, verify_runtime_state, diagnostics);
- `recover-blocked` refusals;
- `normalize-secret-paths`;
- the compose assertions: no Swarm-only options, no nested verifier mount, health checks, `/health/mtls`, `SELECT 1`.

## 5. Integration verification (core scope): passed 2026-12-23

Run in the preserved host `porisrom-it-host-a` with the images it already held, by calling the harness phases directly instead of the driver (which recreates the host and reloads the images). No image was rebuilt. Every core assertion passed, over three consecutive segments on the same host rather than one uninterrupted run, because two harness bugs had to be fixed on the way:

| Segment | Result | Log in `D:\porishrom\it-build\logs-core-2\` |
|---|---|---|
| A0-A3 baseline and root cause | 8 passed, 2 failed (harness bug 1); both passed when repeated in the next segment | `core.log` |
| A2/A3 repeats, B1, first check of B2 | 6 passed; stopped by hand at the B2 prompt (harness bug 2) | `core-b1.log` |
| B2-B4 recovery, deploy, redeploy, replay | **24 passed, 0 failed, exit 0** | `core-b2.log`, step logs in `porisrom-it-host-a\` |

Harness bugs (`scripts/it/deploy-lifecycle/`; the product files are unchanged):
1. `stg` used `readlink -f`, which succeeds for a missing `current` link, so the fallback to the initialized release never applied. Now `readlink -e`.
2. `interactive` sent its answer before the prompt; the checks that run before the prompt consumed it. It now waits for the prompt. An operator at a terminal types after the prompt and is not affected.

The corrected harness has not been run from start to finish through the driver. What the scenarios cover:

- **A0–A3:** release c6327e0 images reproduce the EACCES crash. The second deploy reuses the same admission container with the old mount and an unchanged config-hash. This is the root-cause confirmation with the actual release images.
- **B1:** `check` rejects the manual copies; `normalize-secret-paths` fixes them and is idempotent.
- **B2:** deploy refused while BLOCKED (exit 75); `recover-blocked` refuses a wrong answer and then clears.
- **B3:** candidate deploy succeeds on the populated installation:
  - stale container replaced, runtime state verified, all services healthy through their real startup paths;
  - delivered copy mounted, verifier inbox at the sibling path (read-only);
  - ready lines from admission, verifier and finalizer;
  - smoke passed locally and through Caddy;
  - PostgreSQL kept, data intact, no secrets in the log.
- **B4:** repeat deploy succeeds with containers recreated and PostgreSQL kept; replay refused (exit 65); production stand-in untouched.

Deferred by decision (not needed for this release): B5–B10 (stale-container staging-start, TLS rotation, path and permission changes, failure injection, restarts, daemon restart) and host B (fresh install on empty volumes). The code for them remains in `scenarios.sh` (`baseline-and-upgrade`, `after-reboot`, `fresh`).

## 6. Preserved artifacts

- Local images, built from source with staging build args and the revision label:
  - `porisrom-it/{backend,frontend,admin,migrate,admission,verifier,finalizer}:candidate` (commit `5003f5a13e5f0c48c50f43ca10e1f773eda086d8`). IDs: admission `01d286bb5f4a`, verifier `7b74bbe8cc7a`, finalizer `e657cf12aa89`, backend `5910a5809b16`, frontend `dfc02c089315`, admin `fba1be54a735`, migrate `93c7a69521cb`.
  - `porisrom-it/*:c6327e0` (commit `c6327e0c21ee0ccfee4bfbd1b6869094310f83b9`).
- Exported trees: `D:\porishrom\it-build\c6327e0` (baseline), `D:\porishrom\it-build\new` (candidate image build context, `5003f5a`), and `D:\porishrom\it-build\new2`. `new2` is `a0448ea` plus today's uncommitted harness, driver, CI and runbook files; it is the harness tree used for the run.
- Logs: `D:\porishrom\it-build\logs-core\` (driver log, unit-suite log, config-test log). `D:\porishrom\it-build\logs-run1` and `logs-run2` are from the two aborted runs (driver bug, no scenarios ran).
- DinD test host `porisrom-it-host-a` is **stopped, not removed**; its volume `porisrom-it-host-a-docker` is kept. It holds both image sets. The driver recreates the host on start, so the next run reloads the images. Remove both with `docker rm porisrom-it-host-a && docker volume rm porisrom-it-host-a-docker` once they are no longer needed; they are test-only.

## 7. Resume commands (Git Bash, from `d:\porishrom\porisrom`)

```bash
# 0. Confirm nothing drifted (images present, deploy/server unchanged since the image build)
docker images --format '{{.Repository}}:{{.Tag}}' | grep -c '^porisrom-it/.*:\(candidate\|c6327e0\)$'   # expect 14
git diff --quiet 5003f5a -- apps packages Dockerfile deploy && echo images-still-match-source

# 1. Refresh the harness tree with the working-tree versions (new2 already has them; repeat only after further edits)
for f in scripts/run-deploy-lifecycle-it.mjs scripts/it/deploy-lifecycle/scenarios.sh scripts/it/deploy-lifecycle/lib.sh; do cp "$f" "/d/porishrom/it-build/new2/$f"; done

# 2. Core integration run (one host). About 25 min image load + 5 min prepare + 10-15 min scenarios.
#    Close other heavy Docker work first (an earlier copy failed with ENOMEM while builds ran).
MSYS_NO_PATHCONV=1 node scripts/run-deploy-lifecycle-it.mjs --scope core \
  --new-tag candidate --new-sha 5003f5a13e5f0c48c50f43ca10e1f773eda086d8 --new-tree D:/porishrom/it-build/new2 \
  --old-tag c6327e0 --old-sha c6327e0c21ee0ccfee4bfbd1b6869094310f83b9 --old-tree D:/porishrom/it-build/c6327e0 \
  --out D:/porishrom/it-build/logs-core-2 --keep
# Pass = "ok  porisrom-it-host-a core: N passed, 0 failed" and exit 0. Per-step logs: D:/porishrom/it-build/logs-core-2/porisrom-it-host-a/
# If a harness (not product) bug shows up: fix it, copy it to new2 as in step 1, rerun. With --keep the host stays
# for inspection (docker exec porisrom-it-host-a ...).
```

There is no shorter variant without the baseline: `--scope core` requires the `--old-*` arguments. Leaving them out falls back to the full `ci-upgrade` + `fresh` flow, which is longer, so use step 2.

## 8. Release and staging deployment (after step 2 passes; each outward step needs approval)

1. **Commit** the working tree on `fix/deploy-lifecycle-reliability` (removal of the required CI job, runbook, driver and harness scope, this checkpoint). Push the branch and open a PR to `main`. `verify.yml` runs on the PR (`pull_request`); it does not run on push for `fix/**` branches. Wait until "CI result" is green for the branch tip.
2. **Publish images** (`publish-images.yml`), dispatched on `fix/deploy-lifecycle-reliability`:
   - `environment=staging`, `source_sha=<tip>`, `confirm=publish <first 12 of tip>`;
   - `backend_url=https://api-staging.porisrom.com`, `public_backend_url=https://api-staging.porisrom.com`.
   - Record the run id and the printed `release-manifest.json` SHA-256.
3. **VPS operator, install the reviewed server scripts** (SSH-DEPLOY-ACCESS.md steps 1–2, `bootstrap-ci-access.sh install-entrypoint`).
   - Hashes: entrypoint `a7d1a2e9…66f4`, smoke `9e5ad6b7…066c`, bootstrap `acc6cd40…356c`.
   - Also install `configure-staging-env.sh` (`686d1cf0…44af`) root-owned, `0700`, at the location used for the c6327e0 copy.
   - Check: `printf 'v1 identify\n' | sudo /usr/local/sbin/porisrom-deploy-entrypoint staging` shows `entrypoint_sha256=a7d1a2e9…`.
4. **VPS operator, normalize and recover:**
   - `sudo configure-staging-env.sh normalize-secret-paths`, then `sudo configure-staging-env.sh check`.
   - `sudo porisrom-deploy-entrypoint staging recover-blocked`: read the summary, type the release id `20261222T192522Z-c6327e0c21ee` when asked.
   - If `recover-blocked` refuses (for example, the last history record is not `failed_blocked` with zero migrations), stop and report its message. Do not clear the marker by hand.
5. **Deploy** (`deploy.yml`):
   - `environment=staging`, `action=deploy`, `source_sha=<tip>`, `publish_run_id=<step 2>`, `manifest_sha256=<step 2>`;
   - `allow_migrations` off, `confirm=deploy staging <first 12 of tip>`.
   - Expect exit 0, "runtime state verified" lines, both smoke passes, and `succeeded` in history.
   - On failure, read `/var/lib/porisrom/deployments/staging/logs/<ts>-diagnostics/` on the VPS (root only).
6. After success:
   - Remove the old manual copies `/etc/porisrom/staging-pki/compose-secrets/` (no longer referenced; `normalize-secret-paths` lists them).
   - Run the manual checks and **Staging sign-off** as in RUNBOOK.md.
   - `action=staging-stop` when done.
7. **Before any later production promotion (read-only):** check that the seven production `*_FILE` sources under `/etc/porisrom` meet the new rules: root-owned, keys `0600` with one link, certificates not group or world writable, no symlinks. Otherwise the production deploy stops at preflight (exit 78) before touching anything. Production itself is not part of this release.
