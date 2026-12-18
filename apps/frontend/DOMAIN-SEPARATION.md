# Public and application domains

The same frontend serves `https://www.porisrom.com` and `https://app.porisrom.com`. The fixed origins and exact host checks live in `src/lib/site-domains.ts` and `src/proxy.ts`. Public authentication links go to `/auth/login` and `/auth/signup` on the app host. Dashboard, onboarding, safety and authentication routes on www redirect to the app for GET/HEAD; other methods are rejected. The apex redirects to www. App root enters the protected dashboard; backend role and onboarding checks remain authoritative. Localhost retains single-origin development behavior outside production mode. In production mode any Host outside the site allowlist (including loopback) is rejected with 421; container and smoke liveness therefore use `GET /api/health`, which the proxy matcher excludes and which answers exactly `200 {"status":"ok"}` without touching any dependency. Set `PORISROM_SITE_ENV=staging` (done by `deploy/compose.vps-staging.yml`) to serve only `staging.porisrom.com` with no redirects to production origins.

Auth.js runs on the app host, with its existing host-only cookies and CSRF protection. Do not set a parent-domain cookie. Set `AUTH_URL=https://app.porisrom.com` and `AUTH_TRUST_HOST=true` in the frontend runtime, keep `AUTH_SECRET` and Google credentials secret, and register `https://app.porisrom.com/api/auth/callback/google` as an authorized Google OAuth redirect URI. Preserve the existing `BACKEND_URL` and `NEXT_PUBLIC_BACKEND_URL` API configuration. The reverse proxy must accept only the intended hostnames, overwrite forwarded headers, and prevent direct public access to port 3000. Existing www sessions will require a fresh app-host login.

## Release gate and configuration

**Do not deploy until the remaining checks pass:** the proxy now permits the exact `/auth/google-link-result` handler to run, and focused tests cover its redirect and cookie cleanup. A real browser linking test and validation of the deployed proxy boundary and authentication are still required.

Nonsecret expected values: public origin `https://www.porisrom.com` and app origin `https://app.porisrom.com` are fixed in `src/lib/site-domains.ts` (not environment variables); `AUTH_URL=https://app.porisrom.com`, `AUTH_TRUST_HOST=true`, `BACKEND_URL=https://api.porisrom.com`, `NEXT_PUBLIC_BACKEND_URL=https://api.porisrom.com`, and Google authorized redirect URI `https://app.porisrom.com/api/auth/callback/google`. The production URL validator also requires `BACKEND_PUBLIC_URL=https://api.porisrom.com` and `FRONTEND_ORIGIN=https://app.porisrom.com,https://admin.porisrom.com` (order is immaterial); do not add www without reviewing backend CORS needs and updating that contract. The backend `GOOGLE_CLIENT_ID` must match the frontend `AUTH_GOOGLE_ID`; secrets remain in the secret manager.

The repository's production Compose mapping binds `127.0.0.1:3000:3000`; verify the actual listener, firewall and container networking on the target before release. `AUTH_TRUST_HOST=true` is safe only behind the controlled proxy. Auth.js can use forwarded host and protocol when its canonical URL is absent, and Next.js has its own host normalization; the local proxy tests alone do not establish the network boundary. Ensure Caddy's site matchers reject unapproved hosts, it discards untrusted forwarded headers, any upstream trusted-proxy ranges are narrowly configured, and no untrusted peer can directly reach the frontend. The proxy rejects localhost-style hosts in production mode (421; the earlier statement that they are permitted was wrong), and its matcher excludes static assets and `/api/health`: it is not a substitute for network isolation. Verify spoofed Host and X-Forwarded-Host/Proto end to end without exposing secrets.

## Staged execution checklist (for an authorized deployment)

1. Build the exact frontend release locally, run the focused tests and a real browser rehearsal including OAuth and linking. Record the frontend artifact and configuration version; confirm the existing approved rollback artifact is compatible with the current database state. Preserve the verified recovery point as required by the production deployment gate. Do not run migrations, seed, restart databases, or alter unrelated services for this frontend change.
2. Review the existing production Caddy configuration and approved frontend-only deployment procedure. Record a recoverable copy of the active Caddy configuration, previous frontend artifact, environment values and Google callback registration. Confirm DNS and certificates for app and www. Keep the previous OAuth callback registered during the rollback window.
3. Confirm the trusted-proxy and port isolation conditions above. Set the nonsecret configuration listed above through the approved deployment process, without printing secrets. Add or retain an app-host route to the existing frontend as needed for the smoke test while leaving the current public routes unchanged; validate Caddy before any reload. Use the existing approved frontend deployment workflow and avoid triggering unrelated services or schema work.
4. On the app hostname, test real credentials sign-in, signup and onboarding, Google sign-in and signup, account linking and its completion message, both role dashboards, refresh, cookie flags and logout. Confirm the Google authorization request uses the exact app callback. Stop and roll back if any check fails.
5. Apply the site blocks below only after merging them with the complete existing Caddy configuration. Validate the complete configuration, reload using the approved operations procedure, then check apex path/query redirects and www landing and navigation. Preserve all unrelated routes and services.
6. Repeat the app and public browser checks after the switch, including hostile Host/forwarded-header checks. Use a fresh browser profile or a different clean client because previously cached 308 redirects can outlive a server change.
7. If verification fails, restore the recorded Caddy configuration and previous compatible frontend artifact/environment via the approved workflow, validate before reloading, and retest the prior route and OAuth callback. Do not roll back unrelated services or the database. If artifact compatibility with current database state is uncertain, stop and use the production recovery procedure rather than assuming image-only rollback is safe.

Build and test locally, deploy the frontend using the approved process, and smoke-test the app host before changing Caddy. Validate the complete Caddy configuration before reload, preserving all existing API, private admin, admission, verifier and coordinator routes. Proposed additional site blocks:

```caddyfile
porisrom.com {
    redir https://www.porisrom.com{uri} 302
}
www.porisrom.com {
    reverse_proxy 127.0.0.1:3000
}
app.porisrom.com {
    reverse_proxy 127.0.0.1:3000
}
```

Verify landing, credentials, signup, Google sign-in and linking, onboarding, role routing, refresh and logout. Browsers may retain earlier 308 redirects; use a fresh browser profile to distinguish cached behavior. Retain the previous frontend artifact and Caddy configuration; on failure restore both through the existing deployment process, validate Caddy before reload, and verify the previous OAuth callback remains registered during the rollback window.

## Manual Google linking rehearsal

In an authorized nonproduction environment with its own Google OAuth client and test accounts, sign in to an existing account on the app host and open its settings. Start Google linking, complete consent with the intended Google test account, and observe the callback return to that environment's app host at `/api/auth/callback/google`, followed by `/auth/google-link-result` and the correct settings page with the corresponding result message. In browser developer tools confirm the host-only `porisrom_google_link_intent` cookie is removed at path `/` and the original account remains signed in. Test a rejected or expired intent and a repeated link attempt; confirm safe failure and cookie removal. Separately exercise Google sign-in and signup and verify their expected dashboard or onboarding destinations. Do not record authorization codes, cookies, tokens or credentials in evidence. Production uses the same path on `https://app.porisrom.com` but requires separate deployment authorization and production validation.
