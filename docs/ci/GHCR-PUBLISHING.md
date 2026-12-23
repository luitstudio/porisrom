# GHCR image publishing

This document covers `.github/workflows/publish-images.yml`. Publishing produces a **release candidate**:
seven images in GitHub Container Registry plus a verified release manifest. It never deploys anything.

## Images

| Image | Dockerfile target | Environment-specific build |
|---|---|---|
| `ghcr.io/luitstudio/porisrom-backend` | `backend` | no |
| `ghcr.io/luitstudio/porisrom-frontend` | `frontend` | **yes** |
| `ghcr.io/luitstudio/porisrom-admin` | `admin` | **yes** |
| `ghcr.io/luitstudio/porisrom-migrate` | `migrate` | no |
| `ghcr.io/luitstudio/porisrom-admission` | `admission` | no |
| `ghcr.io/luitstudio/porisrom-verifier` | `verifier` | no |
| `ghcr.io/luitstudio/porisrom-finalizer` | `finalizer` | no |

## Pipeline

```
workflow_dispatch ─▶ gate ─▶ publish ×7 (environment: ghcr-publish, approval) ─▶ tag ─▶ release-status
```

1. **gate** (`contents: read`, `actions: read`): validates the inputs and trust context, runs a repository
   hygiene check, and requires a fully successful CI run for the exact commit.
2. **publish** (`packages: write`): builds each image and pushes it **by digest only, untagged**, with an SBOM and
   max-mode provenance attached. It then pulls and verifies the pushed bytes.
3. **tag** (`packages: write`): runs only if all seven succeeded. It assembles the release manifest (which cannot
   be produced for fewer than seven images), applies the immutable tags, re-resolves each tag to its digest and
   uploads the manifest and a Compose env file.
4. **release-status**: always runs and fails unless every stage succeeded, writing `COMPLETE` or
   `INCOMPLETE — DO NOT USE` to the run summary.

### Trust boundary (CI to publishing)

- Manual dispatch only. No push, pull-request, schedule, `workflow_run` or tag trigger; the policy check
  (`scripts/ci/check-workflow-policy.mjs`) enforces this.
- The run must be on a branch of this repository, never a fork, tag or pull-request ref.
- `source_sha` must be the tip of the dispatched branch and the operator must type `publish <first 12 chars>`.
- `verify.yml` must have a completed, successful run for that exact SHA from this repository in which **every one of
  13 required jobs** concluded `success`: CI plan, verify, both integration suites, dependency security, CI result
  and all seven image builds. A skipped, deferred or missing job fails the gate.
- The `publish` job runs in the `ghcr-publish` environment. **Configure required reviewers on that environment**
  (Settings → Environments); without them the job starts without human approval.
- Authentication is the built-in `GITHUB_TOKEN`. `packages: write` appears only on the `publish` and `tag` jobs.
  There are no personal access tokens and no registry secrets.

## Tags and digests

- Every image gets `sha-<full-commit-sha>`. Frontend and admin images get `sha-<sha>-<environment>` because their
  content differs per environment, so staging and production builds of one commit can never share a tag.
- Optional `semver` input adds `X.Y.Z` (or `X.Y.Z-<environment>`); only from `main` or `release/**`. The Git tag
  `v4.0.0` is never read or modified; image tags are independent of Git tags.
- `latest` is never published, and an existing tag is never moved: if a tag already points at a different digest the
  run fails. Re-running the same dispatch fails if the rebuilt image differs, by design.
- Deployment references **digests** (`image@sha256:…`), not tags. Tags are for humans.

## Release manifest (`release-manifest.json`)

```json
{
  "schemaVersion": 1,
  "status": "complete",
  "source": { "repository": "luitstudio/porisrom", "sha": "<40 hex>", "ref": "refs/heads/..." },
  "build": { "environment": "staging", "backendUrl": "https://…", "publicBackendUrl": "https://…" },
  "semver": null,
  "workflow": { "runId": "…", "runAttempt": "1", "url": "https://github.com/…/actions/runs/…" },
  "generatedAt": "2026-…Z",
  "images": [
    { "target": "backend", "name": "ghcr.io/luitstudio/porisrom-backend", "digest": "sha256:…",
      "reference": "ghcr.io/luitstudio/porisrom-backend@sha256:…", "tags": ["sha-<sha>"] }
  ]
}
```

It exists only when all seven digests are present and valid. `release.images.env` is rendered from it. The artifact
is kept 90 days; copy it somewhere durable (for example a GitHub Release) before relying on it for rollback.

**Incomplete publishes:** if any image fails, no manifest and no tags exist. Already-pushed images remain as
untagged digests that nothing refers to. Delete them in the package settings if desired.

## Build-time versus runtime configuration

| Value | Frontend | Admin | Other images |
|---|---|---|---|
| `NEXT_PUBLIC_BACKEND_URL` | **Baked** into the browser bundle at build time | n/a | n/a |
| `BACKEND_URL` | Required at build; also read at runtime | Required at build; also read at runtime | n/a |
| `AUTH_SECRET`, `AUTH_GOOGLE_*`, `AUTH_URL` | runtime only | n/a | n/a |
| Database URLs, JWT secrets, Cloudinary, mTLS and signing keys | runtime only | runtime only | runtime only |

Consequences:

- Frontend and admin images are **per environment**. The workflow takes `backend_url` and `public_backend_url`
  inputs and refuses anything that is not a bare public HTTPS origin: no credentials, path, query, IP literal,
  `localhost`, or placeholder host (`*.test`, `*.example`, `example.com`, …). The CI builds that use
  `https://api.example.test` are verification builds and can never be published.
- The runtime `BACKEND_URL` / `NEXT_PUBLIC_BACKEND_URL` in `production.env` must match the origins recorded in the
  manifest (`release.images.env` repeats them in comments).
- `staging.env` follows the same rule, but `compose.vps-staging.yml` overrides the frontend and admin containers'
  `BACKEND_URL` with the private `http://backend:4000`: the staging Caddy allowlist refuses container addresses.
- Only those two public origins are ever passed as build arguments. Secrets are never build arguments, so none can
  be baked into a layer or appear in provenance.

## Container security

- All seven images keep their existing hardening: `USER node`, the Dockerfile health checks, and the Compose
  limits, `cap_drop: [ALL]`, `no-new-privileges`, read-only roots and tmpfs, which the override does not touch.
- Each pushed image is verified before it can be tagged: configured user is `node`, runtime uid is not 0, the
  revision label equals the source commit, no credential-like variable names in the image `Env`, no `.env*`, key
  or certificate files under `/app` outside `node_modules`, and an SBOM/provenance attestation is attached.
- The build context excludes `.env*`, key/certificate files, `.git`, `.github`, `docs`, `tmp`, `artifacts/` and
  `release-artifacts/` (`.dockerignore`). The gate additionally fails if any tracked file is a key, certificate or
  environment file other than a `.env.example` placeholder.
- OCI labels: title, description, source (links the package to this repository), revision, created, vendor, and
  `org.porisrom.environment`.

### Vulnerability scanning (Trivy, report-only)

Every published digest is scanned by the `Scan (<target>)` jobs before any tag is applied.

- Scanner: Trivy CLI 0.77.0 downloaded from the official release and verified against a SHA-256 pinned in the
  workflow (`sha256sum --check --strict`). No third-party action is used.
- Scope: vulnerabilities of severity CRITICAL and HIGH, scanned by digest, for all seven images.
- **Findings do not fail the run (report-only).** They produce a warning annotation, a step-summary table and a
  `trivy-<target>` artifact (JSON, 30 days). Nothing is suppressed: no ignore files and no `--ignore-unfixed`.
- **Scanner failures are different from findings.** If Trivy cannot run, cannot pull the image, or writes a missing,
  empty or malformed report, the job fails with `Scanner execution failure`, and the manifest and tag jobs do not run.
  A clean result therefore always means that a valid report was produced.
- Gating later is a one-line change (`--exit-code 1` for the chosen policy) once a policy for unfixable base-image
  findings is agreed. Dependencies are never upgraded automatically; findings go through normal review.

The existing `Dependency security` job still gates critical production dependency advisories.

## GHCR package visibility and access

- Packages published with `GITHUB_TOKEN` are created **private** by default and linked to this repository through the
  `org.opencontainers.image.source` label, which grants the repository's Actions write access on later runs.
- Keep them private. The VPS pulls with a **read-only** token limited to `read:packages`, stored on the VPS and not
  in the repository. Do not reuse a developer's personal token.
- Package settings → "Manage Actions access" should list this repository with Write role; remove stale access.
- Make an image public only deliberately: frontend and admin images embed environment origins and the backend image
  contains application code.

## Deploying from published images (preparation only)

`deploy/compose.production.images.yml` is an override for `deploy/compose.production.yml`. It changes only where
the eight build-based services get their image (the same migrate image serves `migrate` and
`production-config-check`) and resets their `build:`. Networks, volumes, secrets, role boundaries, limits, security
options, profiles, PostgreSQL and the backup-verification services are inherited unchanged; a CI test and a local
`docker compose config` comparison confirm no other field differs.

```
docker compose --env-file /etc/porisrom/production.env --env-file release.images.env \
  --project-directory /opt/porisrom/app \
  --file deploy/compose.production.yml --file deploy/compose.production.images.yml config
```

Migrations remain explicit and opt-in (`--profile migration`). Nothing here deploys.
