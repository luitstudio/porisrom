# V4 development roadmap

Recommendations are provisional until the missing verification is complete.

| Classification | Item | Dependency and acceptance criteria |
|---|---|---|
| FIX | SEC-01: rotate exposed OAuth secret | Immediately; old secret revoked, new secret installed securely, authorized sign-in verified and logs reviewed. |
| FIX | QA-01: restore repeatable lint/build | Isolated environment; generation and clean build succeed, no unexpected tracked changes. |
| FIX | UI-01: newsletter | Decide product intent; verified delivery/consent and error feedback, or control removed. |
| KEEP | Existing domain boundaries, role guards, session model and backup runbooks | Preserve only after integration and recovery tests demonstrate behavior. |
| IMPROVE | API authorization, admin workflows, accessibility, SEO and performance | Establish fixtures and baseline first; test negative access, all five viewport widths, keyboard flows, metadata and measured budgets. |
| REMOVE | Unused Apple icon and placeholder navigation if confirmed obsolete | Verify references and product decision; lint and navigation regression pass. |
| BUILD | Application tracking only if approved | Define product workflow and data model first; test transitions and permissions. |
| DEFER | Cosmetic changes and speculative optimization | Revisit after measured risks and core workflows are validated. |

Phase 0: credential containment and isolated test environment. Phase 1: repeatable build, inventory endpoint permissions, automated regression and backup restore rehearsal. Phase 2: repair confirmed user-facing gaps and verify marketplace/admin flows with fixtures. Phase 3: accessibility, SEO and performance improvements guided by measurements. Phase 4: only then plan V4 features and deployment, with staging approval and rollback rehearsal. Regression coverage must include sign-in/revocation, cross-role denial, discovery, connection, messaging, assignment, payment claims, moderation and private documents. No V4 implementation is authorized by this report.
