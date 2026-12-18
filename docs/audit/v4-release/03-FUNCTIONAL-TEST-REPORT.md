# Functional test report

## Status: FAIL / NOT TESTED

| Area | Status | Evidence |
| --- | --- | --- |
| Backend unit suite | FAIL | 426 passed, 8 failed, 95 skipped of 529 tests |
| Admin suite | PASS | 25/25 tests passed |
| Frontend TypeScript | PASS | Passed in prior V4 validation run |
| Browser/public flows | BLOCKED | Local Next dev server cannot write locked `next-env.d.ts`; no browser session/service credentials |
| Auth, OAuth, account lifecycle | NOT TESTED | Requires isolated running stack and synthetic identities |
| Marketplace E2E, payment/UTR | NOT TESTED | Requires isolated running stack and synthetic accounts; no real payment attempted |

Failed backend tests include malformed category/skill input regression expectations, transaction onboarding fixtures, client first-completion phone enforcement, and admin profile moderation PII expectations. Failures must be resolved or deliberately corrected with reviewed tests before release.

The 95 skipped tests include PostgreSQL-backed suites, so no database-backed workflow or legacy-data compatibility claim is supportable.
