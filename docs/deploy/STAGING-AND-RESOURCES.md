# Staging isolation and KVM 2 resource assessment

## Isolation (all enforced or checked, none applied yet)

| Requirement | Mechanism |
|---|---|
| Compose project | `porisrom-staging` (`-p` flag and `name:`); production is `porisrom-production`. |
| PostgreSQL, roles | A separate PostgreSQL container and data volume. Its database, owner and the four runtime roles come from `staging.env` and are created by the same manual first-deployment procedure; the entrypoint refuses if any matches production. |
| Volumes / networks | Automatically `porisrom-staging_*` (verified with `docker compose config`: `porisrom-staging_production_postgres_18`, `..._public_assets`, `..._private_documents`). |
| Credentials, OAuth, Cloudinary, channel prefix, worker identities, signing and TLS files | Every credential, identity and path variable listed in `check_isolation` is compared against `production.env`; shared or missing means refusal. Hostname variables must not point at production. |
| Backup destination | `PORISROM_BACKUP_CANDIDATE_ROOT` must be under `/opt/porisrom/staging-backups/`. Production backup timers and coordinator are not wired to staging; staging data is considered rebuildable and has no automated backup. |
| Ports | Loopback 4400 / 3300 / 3301 only (`!override`), none of 3000, 3001, 3100, 4000. Database, admission and workers publish nothing. |
| On demand | `restart: "no"`; `staging-start` / `staging-stop` verbs. `stop` keeps containers and volumes; no verb removes volumes. |

## Resource limits (Compose ceilings, not reservations)

| Service | Production | Staging |
|---|---|---|
| postgres | 1024 MiB / 1.0 CPU | 512 MiB / 0.5 |
| backend | 768 / 1.0 | 512 / 0.75 |
| frontend | 768 / 1.0 | 384 / 0.5 |
| admin | 512 / 0.5 | 256 / 0.25 |
| admission | 256 / 0.5 | 128 / 0.25 |
| verifier | 256 / 0.5 | 192 / 0.25 |
| finalizer | 128 / 0.25 | 96 / 0.25 |
| **Total** | **3712 MiB**, 4.75 CPU | **2080 MiB**, 2.75 CPU |

Host: 7.7 GiB RAM (about 7900 MiB), 2 GiB swap, 2 vCPU. Both stacks at their ceilings use about 5790 MiB, leaving roughly 2100 MiB for the OS, Docker, Caddy and page cache; 5.4 GiB was available at inspection (with whatever currently runs). CPU limits are oversubscribed by design (limits are ceilings); concurrent heavy use would be slow, not unsafe.

Server gates (in the entrypoint): production deploy needs MemAvailable of at least 1.5 GiB; staging needs 3.6 GiB (its ceiling plus 1.5 GiB headroom); both need 10 GiB free under `/var/lib/docker` and swap less than half used. **Policy:** run staging only while verifying a release, stop it before the production deployment, and do not rely on staging limits being sufficient until measured (`docker stats` during the first staging run). The Next.js limits (384 MiB staging) are the least certain and may OOM; raise them rather than disabling the check.
