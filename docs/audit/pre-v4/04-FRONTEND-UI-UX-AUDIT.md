# Frontend and UI/UX

**UI-01** | Severity: medium | Affected: `apps/frontend/src/components/layout/newsletter-form.tsx` | Evidence: submit handler prevents default and clears state without a request or persistence | Impact: visitors can believe they subscribed when no subscription is recorded | Recommendation: connect a consent-aware subscription service or remove/disable the control until available | Effort: 0.5–2 days | V4 priority: P1 | Verification: source verified, runtime not exercised.

**UI-02** | Severity: low | Affected: `/dashboard/freelancer/applications` | Evidence: page renders `ComingSoon` | Impact: application tracking is unavailable | Recommendation: label as planned or remove navigation until a product workflow is approved | Effort: 0.5 day to hide; implementation unestimated | Priority: P2 | Verification: source verified.

**UI-03** | Severity: informational | Affected: layouts, forms and responsive routes | Evidence: shared UI components, Tailwind tokens, local Outfit and Onest fonts, and route loading/error boundaries exist; no viewport inspection performed | Impact: responsiveness, keyboard use, contrast, form errors and theme consistency remain unknown | Recommendation: test public and authenticated flows at 360, 390, 768, 1024 and 1440 px, including screenshots and keyboard navigation | Effort: 2–4 days | Priority: P1 | Verification: static inventory only.

Loading and error boundaries exist at root and some route segments; coverage and behavior are not proven. Inspect hardcoded content, reduced-motion behavior, images and every route in the browser before drawing further conclusions.
