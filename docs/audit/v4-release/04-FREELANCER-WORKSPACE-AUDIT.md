# Freelancer workspace audit

## Status: NOT TESTED

Source and tests indicate V4 changes for phone normalization, custom skills/professions, profile editing, portfolio, dashboard, reviews, and messages. However, no authenticated browser workflow was executed and the backend does not currently type-check.

Required isolated-environment test matrix before release: registration; required-phone rejection/normalization; profile photo/document upload; category and custom-skill deduplication; draft restore; terms; application review; approval status sync; dashboard/messages/work/earnings/portfolio/reviews/settings; empty and populated states; re-login persistence.

High finding: transaction/onboarding regression tests currently fail because fixtures lack `tx.user.findUnique`; the underlying implementation cannot be considered verified until repaired and rerun.
