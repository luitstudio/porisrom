# V3-to-V4 change audit

## Result: FAIL — release baseline is not reviewable

`HEAD` is `ef966a3` on `feature/porisrom-v4`; `origin/main` is `ece61cf`. The worktree has 79 modified tracked files (1,433 additions / 883 deletions in the tracked diff) and numerous untracked files.

Important untracked release inputs include four Prisma migrations dated 2026-12-06 through 2026-12-08, new backend DTO/services/tests, frontend workspace modules, `artifacts/`, `release-artifacts/`, and `frontend-production-release-v3.zip`. This audit did not delete or alter them.

## Required before release

1. Separate generated previews/artifacts from source and confirm `.gitignore` coverage.
2. Review every tracked and untracked V4 file, including migrations, then stage an intentional release candidate commit.
3. Record the exact immutable commit SHA and container image digests used for release.
4. Do not deploy a dirty worktree.

`git ls-files` did not report the local `.env` files checked; `.gitignore` excludes `.env*`, dumps, key material, uploads, and `.next-*` output. This is PASS for ignore rules, not proof that Git history contains no former secret.
