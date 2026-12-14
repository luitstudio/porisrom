# GHCR publishing: activation, safety review and registry setup

Status: **not activated.** The publishing workflow exists only on `feature/porisrom-v4`. Nothing has been published,
no tag or GitHub Release has been created, and nothing has been deployed.

Repository facts: `luitstudio/porisrom`, public, owned by an organization, default branch `main`.

## 1. Activation strategy

GitHub's documentation states that to trigger `workflow_dispatch` the workflow file must be on the default branch.
The "Run workflow" button appears only for files on the default branch. Once the workflow has run at least once, the
API and CLI can dispatch it against any branch or tag (`ref`).

Do **not** cherry-pick `publish-images.yml` into `main` on its own. It depends on `scripts/ci/*`, `.dockerignore`,
`deploy/compose.production.images.yml` and the policy checker, so a partial copy would be unverified code that can
write packages.

| Option | What reaches `main` | Use when |
|---|---|---|
| A. Merge V4 after the full release review (recommended end state) | Everything, verified by the normal CI run | V4 is ready to be the default branch. Dispatch is then an ordinary run from `main`. |
| B. Registration stub, only if publishing must be rehearsed first | A minimal `publish-images.yml` with the same name, `workflow_dispatch` only and a single job that fails with a message. No secrets, no `packages: write`. | A candidate must be published before V4 is released. Then dispatch with `ref = feature/porisrom-v4` so the **feature branch's** real workflow runs. |

Option B needs a separate approval because it touches `main`. After the stub exists, confirm empirically that the
run uses the feature branch version (the run's `head_sha` and the `Trust gate` output show the source), and remove or
replace the stub through the V4 merge. Option B is not a cherry-pick: the stub contains no publishing logic.

Neither option releases V4 early: publishing creates candidate images only. Production use requires the deployment
rule in section 3.

## 2. Publishing safety review

| Concern | Control in the workflow | Residual risk |
|---|---|---|
| Exact source SHA | `source_sha` input must be a full 40-hex SHA equal to the branch tip at dispatch; every job checks out that SHA; images carry it as `org.opencontainers.image.revision`, which is verified after push. | A new push between dispatch and checkout fails the trust gate; re-dispatch. |
| Branch and repo trust | Only `workflow_dispatch`, same repository, `refs/heads/*` (no forks, tags or PR refs). `verify.yml` has no write permissions and cannot publish. | Anyone who can dispatch and approve the environment can publish; control via environment reviewers. |
| Verified CI | `ci-gate` requires all 14 jobs of a successful `Release verification` run for the exact SHA. | None for the SHA; later changes need a new run. |
| Partial image publishing | Images are pushed by digest without tags. A failed matrix leg means the `tag` job never runs and no manifest is produced. Orphan digests stay untagged, so no consumer can reach them by name. | Untagged package versions accumulate; prune them manually. |
| Partial tag application | The manifest is validated first (`verify-manifest`), then a read-only preflight checks all tags, then tags are applied. A crash mid-apply leaves some tags set; re-running only the failed jobs is idempotent. | A mix of tags exists until the retry. Deployment never uses tags, so a partial set cannot be deployed. |
| Existing tag collisions | Preflight aborts before any write if a tag already points to a different digest. Tags are `sha-<commit>[-<environment>]` (plus an optional semantic version), so a collision means the same commit was already published and rebuilt to a different digest. Deliberately re-publishing requires a human decision; the workflow never overwrites. | Needs a human decision. |
| Concurrent publishing | One concurrency group, `cancel-in-progress: false`: runs queue instead of cancelling a publish in flight. GitHub keeps only one pending run, so a newer queued run replaces an older queued one. | Dispatch one release at a time and check the queue. |
| Cancellation and retry | Cancelling during a push leaves untagged digests only. "Re-run failed jobs" reuses the digest artifacts (kept 7 days); after that, run again from the start. | None beyond orphan digests. |
| Package ownership | Packages are created by `GITHUB_TOKEN` and linked by the `org.opencontainers.image.source` label. | Verify linkage after the first publish (section 4). |
| Environment approval | The `publish` job uses environment `ghcr-publish`. **YAML only references the environment; reviewers are configured in repository settings** (section 4). If the environment has no protection rules, jobs run without approval. | Blocker until configured. |
| Build-arg isolation | `BACKEND_URL` and `NEXT_PUBLIC_BACKEND_URL` are declared only in the `frontend-build` and `admin-build` stages; a test asserts this. Other targets receive no environment build arguments, so those arguments cannot change their layers. | Backend, admission, verifier, finalizer and migrate images are environment-independent. |

## 3. Deployment authorization and manifest durability

Tags never authorize deployment. A deployment may proceed only when **both** hold:

1. A `publish-images.yml` run completed successfully for the manifest's source SHA, with every `Trust gate`,
   `Publish`, `Scan`, `Manifest and immutable tags` and `Release status` job successful.
2. The seven-image `release-manifest.json` validates (status `complete`, exactly seven images, digest references
   matching the repository owner, no `latest`) and matches the SHA-256 recorded for the release.

```
node scripts/ci/publish-cli.mjs verify-manifest \
  --manifest release-manifest.json --sha256 <recorded sha256> --check-run   # --check-run needs GITHUB_TOKEN
node scripts/ci/publish-cli.mjs env-file --manifest release-manifest.json --out release.images.env
```

`env-file` refuses to render an invalid or incomplete manifest. The Compose override then takes only
`name@sha256:digest` references.

Durability:

- Candidate manifests (and `release-manifest.json.sha256`) live as workflow artifacts for 90 days. That is enough for
  testing, not for recovery.
- A manifest for a release actually deployed to production must be retained with that release and **backed up
  independently** of GitHub (for example with the release records in the operations backup), together with its SHA-256.
  Without it, rollback relies on package versions that may be pruned.
- No GitHub Release and no Git tag is created by this work. Creating either is a separate decision. The existing
  `v4.0.0` tag is not touched.

## 4. Required GitHub and registry settings

Configure these in the GitHub UI before the first publish. None of them is set by YAML.

**Environment `ghcr-publish`** (Repository → Settings → Environments → New environment)
- Required reviewers: at least two named people or a team; enable **Prevent self-review** so the dispatcher cannot
  approve their own publish. Environments with required reviewers are available for public repositories.
- Deployment branches and tags: "Selected branches and tags": `main` and `feature/porisrom-v4` (remove the feature
  branch after V4 merges). Tags and other branches excluded.
- Environment secrets: none. The workflow uses `GITHUB_TOKEN` only.
- Optional: "Allow administrators to bypass" off.

**Repository** (Settings → Actions → General)
- Workflow permissions: read repository contents by default. The workflow requests `packages: write` itself, only on
  the publish and tag jobs.
- Fork pull request workflows: require approval.

**Packages** (organization and each package)
- Organization → Settings → Packages: restrict public package creation so packages stay private.
- After the first publish, each of the seven packages: visibility **Private**; "Manage Actions access" lists
  `luitstudio/porisrom` with **Write**; the source repository link shows `luitstudio/porisrom`. Packages already
  linked this way inherit that access.

**VPS pull credential (read-only)**
- Use a dedicated machine user that is a member of the organization with read access to the seven packages only.
- Create a **classic** personal access token with the single scope `read:packages`. Fine-grained tokens do not
  support the container registry. Set an expiry and record the rotation date.
- Store it root-owned (`0600`) outside the repository and log in with
  `docker login ghcr.io -u <machine-user> --password-stdin < /etc/porisrom/ghcr.token`.
- Never use a developer's personal token. SSO authorization is required if the organization enforces SAML.

## 5. Remaining blockers before the first publish

1. Activation strategy approved (merge V4, or register through the stub in Option B).
2. `ghcr-publish` environment configured as in section 4 and checked in the UI.
3. Production build origins (`backend_url`, `public_backend_url`) confirmed; the workflow rejects placeholders.
4. Read-only VPS credential created and tested against a private test package after the first publish.
5. Decision on the scan policy (stay report-only or gate on fixable CRITICAL).
6. Where production manifests are retained and backed up.

## 6. Production publishing is a promotion (Phase 4.1)

A publish with `environment=production` additionally requires `staging_deploy_run_id` (a successful staging **Deploy** run) and `staging_signoff_run_id` (a **Staging sign-off** run). The gate verifies both and the `publish` jobs for backend, migrate, admission, verifier and finalizer **reuse the staging-tested digests instead of building**; they still pass the full image verification, attestation check and Trivy scan. Frontend and admin are built for production and their baked configuration is verified afterwards. A staging publish takes no promotion inputs. The required order is therefore: publish staging, deploy staging, sign off, publish production, deploy production.
