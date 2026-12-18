# Admin panel audit

## Status: PARTIAL

PASS: `pnpm.cmd --filter @porisrom/admin type-check` passed. `pnpm.cmd --filter @porisrom/admin test` passed 25/25 tests.

FAIL: backend tests `admin-profile-moderation.spec.ts` fail two assertions because moderation detail/select output includes `email` where tests require its omission. This is a High privacy-review blocker until the approved admin data-minimisation policy and tests agree.

NOT TESTED: live admin login/logout, user review, document streaming, payment/support workflows, profile-photo sync, and cross-role access control. Source inspection shows admin document routes set `Cache-Control: private, no-store`, but no live authorization test was run against deployment.
