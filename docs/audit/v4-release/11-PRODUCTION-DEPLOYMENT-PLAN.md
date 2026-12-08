# Production deployment plan (not authorized for execution)

1. Obtain an approved clean release commit and immutable image tags/digests.
2. On the Hostinger VPS, perform read-only preflight: current image IDs, compose revision, migration status, service health, disk space, persistent mounts, redirects, TLS, and required secret variables.
3. Verify a fresh database backup and separate public/private upload backup; perform an isolated restore verification.
4. Build and test the exact commit in CI, including regenerated Prisma client and Docker targets.
5. Put the application in the documented maintenance/release state, run only the reviewed ordered migration plan using the controlled migration credential, and observe locks/duration.
6. Deploy coordinated versioned backend/frontend/admin images; do not delete V3 images or volumes.
7. Run health checks and smoke tests for public navigation, auth, one approved synthetic role per workflow, private-document access, and rollback triggers.
8. Abort/rollback on failed migration, failed health check, private-data exposure, unexpected error rate, or data-integrity mismatch. Image rollback alone is not a database rollback.

Current status: do not execute. Build, test, migration rehearsal, backup restore, credential rotation, and clean-baseline gates remain unmet.
