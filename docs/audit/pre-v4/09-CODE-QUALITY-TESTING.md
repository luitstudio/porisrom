# Code quality and testing

Commands executed from repository root:

| Command | Result |
|---|---|
| `pnpm lint` | PowerShell execution policy blocked `pnpm.ps1` |
| `pnpm.cmd lint` | Failed: Turbo invoked database build; Prisma generation hit EPERM removing generated Prisma models. It also generated build/cache artifacts; generated client is ignored and may have been altered. No migration was run. |
| `pnpm.cmd --filter @porisrom/frontend exec eslint src` | Exit 0; one unused `AppleIcon` warning |
| `pnpm.cmd --filter @porisrom/admin exec eslint src` | Exit 0 |
| `pnpm.cmd --filter @porisrom/frontend exec tsc --noEmit --incremental false` | Exit 0 |
| `pnpm.cmd --filter @porisrom/admin exec tsc --noEmit --incremental false` | Exit 0 |
| `pnpm.cmd --filter @porisrom/admin test` | 4 files, 25 tests passed; mocked unit coverage only |

**QA-01** | Severity: medium | Affected: root lint/build pipeline and generated Prisma client | Evidence: root lint invoked `prisma generate` and failed with EPERM in generated models | Impact: root lint and build readiness cannot be established; generated ignored files may be incomplete | Recommendation: inspect generated client integrity and rerun clean generation in an isolated authorized environment; decouple lint from generation if appropriate | Effort: 0.5–2 days | Priority: P1 | Verification: failure reproduced once; cause of EPERM unconfirmed.

**QA-02** | Severity: low | Affected: `apps/frontend/src/components/auth/social-login-buttons.tsx:55` | Evidence: ESLint reports unused `AppleIcon` | Impact: minor dead code and warning noise | Recommendation: remove if confirmed unused | Effort: under 1 hour | Priority: P3 | Verification: lint verified.

Build, backend tests/typecheck, frontend tests, test coverage, browser tests, dependency scan and live deployment checks were not completed. Build was not retried because the root task generates files. Existing `docs` contain extensive prior runbooks and reports but their operational accuracy was not verified.

Initial Git status: modified backend storage coordinator and backup test; frontend `.env.example`, about page, Google link route, auth, how-it-works, navbar, proxy and auth-proxy test; untracked backend backup scripts/tests/config, frontend domain documentation/library/test, verifier env example, backup commissioning guide, release ZIP and `release-artifacts/`. Before report creation the same tracked/untracked status remained. Generated Prisma files are ignored and their pre-audit contents were not recorded; Turbo also generated ignored artifacts. Final status must be checked after report creation.
