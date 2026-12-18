# Backup and rollback plan

## Status: BLOCKED pending production evidence

The repository contains backup coordinator, verifier, finalizer, and restore-rehearsal tooling. Static tooling contract commands were started, but one verifier script subsequently failed because it invokes the failing backend build.

Required evidence before release:

1. Record current V3 image digests, compose configuration, migration state, volumes, and upload/private-document mount locations.
2. Create a timestamped database backup and separate encrypted public/private upload backup with access-limited storage.
3. Restore into an isolated environment and verify integrity plus user/profile/message/work/payment counts and private-document access boundaries.
4. Preserve V3 images and backup references through the post-release observation period.
5. Define migration-specific rollback: forward corrective migration or restore decision. Never assume container image rollback reverses schema/data migrations.
6. Record owners, timings, stop/go checkpoints, health checks, and explicit restoration triggers.

No production backup, restoration, or volume action was performed in this audit.
