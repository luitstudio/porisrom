# Feature inventory

This inventory groups related routes into 18 feature areas; it is not a count of individually verified workflows. Unless noted, all are **unverified**, including endpoint behavior and authorization at runtime. Page files and controllers prove implementation exists, not that a feature works.

| Area | Routes or implementation | Status |
|---|---|---|
| Home, about, contact, help, safety, terms | `/`, `/about`, `/contact`, `/help`, `/safety`, `/terms` | Unverified |
| Authentication and recovery | `/auth/login`, `/auth/signup`, `/auth/forgot-password`, Google link result, `auth` controller | Unverified; recovery is explicitly support-assisted |
| Onboarding | `/onboarding` | Unverified |
| Freelancer discovery and details | `/freelancers`, `/freelancers/[id]`, `/categories/[category]`, search and profiles controllers | Unverified |
| Company discovery and details | `/companies`, `/companies/[id]`, search and profiles controllers | Unverified |
| Leaderboards | `/leaderboard/freelancers`, `/leaderboard/companies` | Unverified |
| Client workspace | `/dashboard/client`, settings, payments, messages and message detail | Unverified |
| Freelancer workspace | `/dashboard/freelancer`, settings, earnings, reviews, portfolio, messages and message detail | Unverified |
| Freelancer jobs | `/dashboard/freelancer/jobs` | Redirects to companies in source; job listings unverified |
| Applications | `/dashboard/freelancer/applications` | Placeholder: UI-02 |
| Connections and messaging | connections, conversations and realtime controllers | Unverified |
| Work, delivery and payment claims | work-assignments controller and frontend panel | Unverified |
| Reviews and reputation | reviews and leaderboard controllers | Unverified |
| Notifications and safety | notifications and safety controllers | Unverified |
| Admin operations | overview, users, conversations, assignments, payments, reviews, safety, notifications, action log | Unverified |
| Catalog | categories and skills controllers | Unverified |
| Backups and storage maintenance | internal coordinator/verifier and admin maintenance controllers; worker apps | Unverified |
| Newsletter | `components/layout/newsletter-form.tsx` | Broken subscription behavior in source: UI-01 |

Dependency chain: identity and onboarding → profile visibility and discovery → connection → conversation → assignment/delivery → payment claim and review. Changes in permissions, state transitions or realtime can regress several stages. Admin moderation and private uploads span the same profiles and safety data. No full workflow was verified working during this audit.

Endpoint inventory is the decorated method list in `apps/backend/src/**/*controller.ts`; it includes health, auth, categories, skills, search, profiles, connections, conversations, assignments, reviews, notifications, leaderboard, safety, admin and internal backup endpoints. A method-by-method inventory and runtime access matrix remain outstanding; paths cannot safely be called verified from decorator inspection alone.
