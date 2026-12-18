# Database migration audit

## Status: BLOCKED

`prisma validate` passed. The migration chain contains V4 additions:

- `20261206000000_user_phone`: nullable `User.phone`, preserving existing accounts.
- `20261206120000_freelancer_custom_skills`: custom-skill table plus curated skill catalogue.
- `20261206130000_freelancer_professions`: custom-profession table, category group column, profession seed updates.
- `20261208000000_client_profile_types`: nullable company/individual classification and related client fields; legacy clients are intentionally not classified.

No migration was applied. Prisma generation/build failed with `EPERM` while removing `packages/database/src/generated/prisma/models`, so the generated client is stale versus the schema and backend cannot type-check.

Before production: release the file lock; generate/build in a clean checkout; create an authorized isolated restore rehearsal from a production-like backup; run the ordered migration chain; compare counts/relationships/statuses/history; measure locks/duration; validate application compatibility; document a database-aware rollback strategy. Do not use `db push`, `migrate reset`, or production `migrate deploy` during this audit.
