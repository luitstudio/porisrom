# Porisrom — API Design

Companion to [PRD.md](./PRD.md) and [data-model.md](./data-model.md). All endpoints live on `apps/backend` (NestJS). `apps/frontend` and `apps/admin` are the only consumers — no other app touches the database directly.

Conventions: JSON over HTTPS, JWT in an httpOnly cookie (access + refresh), role-gated via a Nest guard reading the JWT's `role` claim. Paths below are prefixed with `/api/v1`.

Roles column: **F** = Freelancer, **C** = Company/Client, **A** = Admin, **Public** = no auth required.

---

## Auth

| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | `/auth/signup` | Public | email + password; name, role and terms are optional here (role requires accepted terms). Without a role the account stays pending |
| POST | `/auth/activate` | Signed in, pending account | name, role (freelancer/client) and accepted terms; works once — role is fixed afterwards, no switching |
| POST | `/auth/google` | Public | verified Google ID token; signs in, or creates a pending account. If the email already has a password account: 409 with a `linkChallenge` (10 min, single use) |
| POST | `/auth/google/connect` | Public | `linkChallenge` + the account password; links the Google identity and signs in |
| POST | `/auth/login` | Public | issues access + refresh cookies |
| POST | `/auth/refresh` | Public (valid refresh cookie) | rotates access token |
| POST | `/auth/logout` | F/C/A | clears cookies |
| GET | `/auth/me` | F/C/A | current session's user + role + profile summary |

## Profiles

| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/freelancers/:id` | Public | public profile view |
| PATCH | `/freelancers/me` | F | update own profile |
| GET | `/companies/:id` | Public | public profile view |
| PATCH | `/companies/me` | C | update own profile |
| POST | `/freelancers/me/portfolio` | F | add portfolio item |
| DELETE | `/freelancers/me/portfolio/:id` | F | remove own portfolio item |

## Categories & skills

| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/categories` | Public | |
| GET | `/skills` | Public | optional `?categoryId=` |
| POST | `/categories` | A | |
| POST | `/skills` | A | |

## Search / discovery

| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/search/freelancers` | Public | query: `categoryId`, `skillId`, `state`, `minRating`, `verifiedOnly`, `experienceLevel`, `page`, `pageSize`; only returns `verificationStatus: "approved"` profiles |
| GET | `/search/companies` | Public | query: `categoryId`, `state`, `minRating`, `verifiedOnly`, `page`, `pageSize`; only returns `verificationStatus: "approved"` profiles |

## Connections

| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | `/connections` | F/C | body: `receiverId`; rejects if receiver same role, blocked, or cooldown active |
| GET | `/connections` | F/C | list mine (sent + received, any status) |
| PATCH | `/connections/:id/accept` | F/C | only the receiver |
| PATCH | `/connections/:id/decline` | F/C | only the receiver |

## Conversations & messages

| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/conversations` | F/C | list mine |
| GET | `/conversations/:id/messages` | F/C | paginated, only a participant |
| POST | `/conversations/:id/messages` | F/C | only a participant of an accepted connection |

## Work assignments

| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | `/conversations/:id/work-assignments` | C | create (status: proposed); body: title, description, budgetAmount, currency?, dueDate? |
| GET | `/conversations/:id/work-assignments` | F/C (participant) | list all assignments ever created on this conversation, each with its event timeline |
| GET | `/work-assignments/:id` | F/C (participant) | includes event timeline |
| PATCH | `/work-assignments/:id/respond` | F | body: `{ action: accept \| reject \| request_modification, note? }`; only valid while status is `proposed` |
| PATCH | `/work-assignments/:id/revise` | C | body: `{ action: revise \| reject, title?, description?, budgetAmount?, dueDate?, note? }`; only valid while status is `modification_requested`; `revise` sends it back to `proposed` |
| PATCH | `/work-assignments/:id/cancel` | F/C | body: `{ note? }`; first call records the requester, status stays put; the other participant's call confirms and sets status to `cancelled`; calling it again as the same person who already requested is rejected |

## Deliverables & delivery review

| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | `/work-assignments/:id/deliverables` | F | body: `{ type, url, note? }`; valid from `accepted`/`in_progress`/`revision_requested`; sets status → `submitted` |
| PATCH | `/work-assignments/:id/delivery/accept` | C | status → `payment_pending`; also creates the `PaymentVerification` row |
| PATCH | `/work-assignments/:id/delivery/request-revision` | C | body: `{ note? }`; status → `revision_requested`; Freelancer resubmitting via the deliverables endpoint sends it back to `submitted` |

## Payment verification

| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | `/work-assignments/:id/payment/claim-paid` | C | body: `{ utr }`; only valid while status is `payment_pending` |
| POST | `/work-assignments/:id/payment/claim-received` | F | body: `{ utr }`; auto-compares against the other side's claim once both are present → `verified` (assignment → `completed`) or `mismatch` (both UTRs cleared so the next attempt is a genuinely fresh comparison; after 3 mismatches, assignment → `disputed` and further claims are rejected until admin resolves it) |
| GET | `/work-assignments/:id/payment` | F/C (participant) | current verification state |
| GET | `/admin/payments` | A | oversight list of every `PaymentVerification`, each with its work assignment/parties, for spotting `mismatch`/`disputed` items |

## Reviews

| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | `/work-assignments/:id/reviews` | F/C (participant) | body: `{ rating, comment? }`; only after status = `completed`; one per direction, rejects a duplicate |
| GET | `/freelancers/:id/reviews` | Public | includes `author: { id, name }` |
| GET | `/companies/:id/reviews` | Public | includes `author: { id, name }` |

## Leaderboard

| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/leaderboard/freelancers` | Public | query: `minRatingCount` (default 3); sorted by ratingAvg desc then ratingCount desc; only `verificationStatus: "approved"` profiles |
| GET | `/leaderboard/companies` | Public | same |

## Notifications

| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/notifications` | F/C/A | mine |
| PATCH | `/notifications/:id/read` | F/C/A | |

## Moderation (user-level)

| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | `/blocks` | F/C | body: `blockedUserId` |
| DELETE | `/blocks/:id` | F/C | unblock |

## Admin

| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/admin/users` | A | filter by role/status |
| PATCH | `/admin/users/:id/approve` | A | approve profile |
| PATCH | `/admin/users/:id/reject` | A | reject profile |
| PATCH | `/admin/users/:id/badge` | A | issue or revoke verification badge |
| PATCH | `/admin/users/:id/block` | A | |
| DELETE | `/admin/users/:id` | A | soft-delete |
| GET | `/admin/conversations` | A | oversight, read-only |
| GET | `/admin/work-assignments` | A | oversight, read-only |
| GET | `/admin/payments` | A | oversight, includes mismatch/disputed flagged items |
| GET | `/admin/analytics` | A | signups/day (last 30d), active/total work assignment counts, payment verification rate, users-by-role breakdown |
| POST | `/admin/notifications/broadcast` | A | body: `{ type, message }`; to all users |
| POST | `/admin/messages/direct` | A | body: `{ userId, message }`; direct message to any user, delivered as a targeted `Notification` |
| GET | `/admin/action-log` | A | audit trail of admin actions, `metadata` captures the request body |

---

## Permission notes

- Every endpoint under `/work-assignments/:id/*` and `/conversations/:id/*` must verify the caller is a participant of that resource (via the underlying Connection), not just any authenticated Freelancer/Company — this is a per-resource ownership check, not just a role check.
- Same-role messaging (F→F, C→C) is rejected at the `/connections` POST level, not just hidden in the UI.
- All `A`-only admin mutations write to `AdminActionLog` automatically (cross-cutting concern, e.g. a Nest interceptor), not something each handler does manually.
