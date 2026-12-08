# Build and performance report

## Results

| Command | Result |
| --- | --- |
| `pnpm --filter @porisrom/database exec prisma validate` | PASS |
| `pnpm --filter @porisrom/shared-types build` | PASS |
| `pnpm --filter @porisrom/database build` | FAIL: Prisma generate EPERM lock |
| `pnpm --filter @porisrom/backend type-check` | FAIL: 29 errors |
| `pnpm --filter @porisrom/admin type-check` | PASS |
| `pnpm --filter @porisrom/admin test` | PASS: 25 tests |
| `pnpm --filter @porisrom/backend test` | FAIL: 8 failed / 426 passed / 95 skipped |
| Full frontend lint | FAIL (environment) | Scans pre-existing `.next-v4-*` generated output and reports generated-code diagnostics |

Production frontend/admin/backend builds, Docker image builds, image digests, bundle analysis, VPS disk/resource checks, and runtime health checks are BLOCKED by the failed build gates and lack of authorized production access. The hero asset is optimized WebP; no complete performance claim is made.
