# Deployment security review (Phase 4.1)

Scope: the SSH forced-command boundary, the root entrypoint, sudoers, bundle handling, environment files, injection, manifest and staging-evidence authenticity, concurrency and interruption, production approval. Reviewed by reading the code and by regression tests (`scripts/ci/deploy.test.mjs`); nothing was exercised on a real server.

## Weaknesses found in the Phase 4 draft, and what changed

| # | Finding | Severity | Fix | Regression test |
|---|---|---|---|---|
| 1 | An SSH disconnect or runner crash could SIGPIPE the entrypoint in the middle of `compose up` or a migration, leaving a half-applied release with no record. | High | Mutating verbs now run in a detached worker that ignores HUP/PIPE and writes only to a log; the session just follows the log. An `IN_PROGRESS` marker is written first and kept if the worker dies during a change; it blocks every further request until an operator reviews it. | "adoption identity, interruption safety..." |
| 2 | If the PostgreSQL data volume were missing or recreated (renamed project, pruned volume), `compose up` would silently start a new, empty database and the migration step would then apply the whole schema to it. | High | One-time local `adopt-record` records project, volume name and creation time, PostgreSQL system identifier and database name. Every deploy, rollback and staging start verifies the volume before PostgreSQL starts and the cluster identity afterwards, and refuses an empty migration history. Without a record nothing runs. | same |
| 3 | The `accept_rebuilt_shared_images` switch let production run different bytes from those tested on staging. | High | Removed. Production publishing reuses the staging-tested digests; the deploy workflow requires exact equality; the server independently requires a successful staging deployment with the same SHA-256 over the five shared references. | "production must reuse EXACTLY...", "promotion hash..." |
| 4 | The runtime `BACKEND_URL`/`NEXT_PUBLIC_BACKEND_URL` in the environment file was not compared with the origins baked into frontend/admin, so staging images could run against production (or the reverse) unnoticed. | Medium | The server compares manifest, `release.meta`, the environment file and the expected origin for the environment. | "baked origins..." |
| 5 | A recovery point was accepted if it merely existed, was fresh and a restore-verified set existed somewhere. | Medium | Must be created after the recorded adoption, same PostgreSQL image, consistent metadata, and the restore-verified set must also postdate adoption. Limitation below. | "a recovery point must belong..." |
| 6 | Rollback relied on `prisma migrate status` only. | Medium | Also requires identical migration directories in the current and previous migrate images and fails closed if either cannot be read. | static assertions |
| 7 | Bundle handling had no real-archive tests. | Low | Added tests with real `tar` archives (absolute and traversal names, directory entries, unlisted names, links where the host allows). | "bundle extraction..." |

## Reviewed and found acceptable

- **Forced command and sudoers.** The key fixes the environment; sudoers lists two exact command lines, no wildcards. `adopt-record` and `--worker` are not reachable through the request grammar and are not in sudoers (a test pins that the grammar contains no adoption verb).
- **Grammar and injection.** One line, anchored regexes, no `eval`, fields are hex, digits or a fixed backup-set pattern; nothing is used as a path. Release directory names are generated server-side. History lines are built only from validated values.
- **Archive and symlink attacks.** Size cap and SHA-256 pin before parsing; listing allows only regular files with seven fixed names; extraction uses `--no-same-owner --no-same-permissions` into a fresh root-owned directory from the file that was validated; the temporary directory is mode 0700 and root-owned.
- **Environment files.** Required to be `root` mode `600`, read only through `env_value`, never printed; isolation comparison prints variable names only.
- **Concurrency.** GitHub: one non-cancelling queue per environment. Server: one `flock` for both environments, taken before anything is written; staging cannot run while production deploys.
- **Production approval.** Enforced by the GitHub environment (required reviewers, prevent self-review) which also gates the SSH secret; the sign-off is a second environment, so a second person attests the manual checks.

## Residual risks (not fixable by this repository alone)

1. **Key compromise.** Whoever holds the production SSH key can call the entrypoint directly with any bundle whose images are in `ghcr.io/luitstudio/porisrom-*@sha256:...`, carry the right revision label and match the server's promotion check (for the five shared images). The server cannot verify GitHub provenance. Mitigations: scoped key in an approval-gated environment, rotation, and verifying signed provenance attestations on the server in a later phase.
2. **Local shell.** A person with an interactive `deploy` shell could invoke either environment's sudo rule. Keep `deploy` shell-less (`restrict` keys only).
3. **Backup metadata has no database identity.** Recovery evidence is bound by time, image and adoption, not by a database identifier inside the backup set. Recording `system_identifier` in set metadata would close this, but changes the backup architecture and was not done.
4. **Data-level compatibility on rollback** (rows written by newer code in an unchanged schema) cannot be proven by tooling; rollback therefore stays an approved, manual image-only action and roll-forward is the default.
5. **Manifest checks use exact JSON text** (`"sha": "..."`), produced by one writer. A format change fails closed, never open.
6. **Stale `deploy-evidence-staging` artifacts expire after 90 days;** production eligibility then requires a fresh staging deployment (intended).
