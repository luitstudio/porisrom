# Security audit

## Status: BLOCKED / FAIL

Static observations:

- PASS: local `.env` patterns, private uploads, dump formats, keys, and `.next-*` outputs are ignored in `.gitignore`; checked local `.env` paths were not reported by `git ls-files`.
- PASS (static only): private document owner/admin routes and admin proxy routes set `Cache-Control: private, no-store`; source has explicit document service boundaries.
- PASS (unit evidence): auth-rate-limit, private-document HTTP, auth-session, Google-auth, and security-regression tests have passing cases.
- FAIL: admin moderation tests currently show unexpected email selection/return, requiring a PII exposure review.
- BLOCKED: secret Git-history scan, production OAuth client credential revocation/rotation, VPS configuration, cookie/CORS headers in production, dependency vulnerability scan, and actual cross-account/IDOR tests were not verified.

Treat the previously identified OAuth exposure as unresolved until an authorized owner records revocation and replacement without disclosing a secret. Aadhaar collection/retention legality and operational controls require legal/privacy-owner review; this audit makes no compliance claim.
