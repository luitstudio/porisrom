# Caddy and trusted-proxy plan

Proposed configuration: `deploy/caddy/Caddyfile.proposed` (**not applied**). Syntax is **not yet validated**: no Docker daemon was running, and running the official Caddy 2.11.9 binary (downloaded and verified against its published SHA-512) was not permitted in this session. Run `caddy validate --adapter caddyfile --config <copy>` on any machine where that is allowed before use. The existing server Caddyfile was not read.

| Concern | Proposal |
|---|---|
| Routing | `app.` to 3000, `admin.` to 3001, `api.` to 4000; staging 3300 / 3301 / 4400. Only loopback ports; PostgreSQL, admission and workers are never routed. |
| HTTPS | Caddy automatic certificates for all six names (DNS for the staging names must be created first, separately approved). |
| WebSocket | `reverse_proxy` upgrades Socket.IO transparently; `flush_interval -1` on the API. |
| Uploads | `request_body max_size 10MiB` on the marketplace and API hosts. Derived from the code, not guessed. Browser uploads go to the **marketplace** (Next.js server actions, `serverActions.bodySizeLimit: "8mb"` in `apps/frontend/next.config.ts`) which then forwards them to `BACKEND_URL`, the public API origin, through Caddy again. The effective limits are multer's: company documents 5 files of 1 MiB (5 242 880 bytes), photos 2 MiB; no other uploader exists (searched all multer/`FileInterceptor` uses). 10 MiB is the Next.js ceiling (8 MiB) plus multipart framing, so Caddy never rejects a request the applications would accept. Note `MiB` (binary): `8MB` would be 8 000 000 bytes and could reject an 8 MiB body. Re-derive if an uploader or the Next limit changes. |
| Headers | HSTS `max-age=300` first; `-Server`; applications keep setting nosniff, frame, referrer and permissions policies. CSP stays deferred (Report-Only on staging first). Smoke tests assert all of these. |
| Staging access | Static `remote_ip` allowlist (operator addresses and loopback so the on-server smoke test passes). Basic auth is not used because the apps use `Authorization`. `X-Robots-Tag: noindex`. |
| Forwarded IP | Caddy overwrites `X-Forwarded-For` for untrusted clients (no `trusted_proxies`), and the Caddyfile sets it from `{remote_host}`. |
| Coordinator mTLS | `/internal/*` is blocked at the edge until the separate verified-client-certificate route from `docs/BACKUP-COORDINATOR-MTLS-BOUNDARY.md` is designed and reviewed. |

## Trusted-proxy: blocker, deliberately not enabled

The backend never sets Express `trust proxy` (`docs/SECURITY-HEADERS-AND-TRUSTED-PROXY.md`), so behind Caddy `request.ip` is the Docker bridge gateway and every user shares one rate-limit bucket. The application setting now exists (`TRUSTED_PROXY`, `apps/backend/src/trust-proxy.ts`, tested) and is **disabled in production** until the topology is verified on staging. Do **not** work around it by trusting a private range or `true` (both are rejected at start-up). Until it is enabled, authentication rate limits are global per process; treat enabling it as a go-live requirement for production traffic. `AUTH_TRUST_HOST=true` for the marketplace relies on the same header contract. To confirm the real hop count on the VPS, inspect (read-only) what peer address the backend sees for a request through Caddy on staging.

## Existing VPS Caddy configuration (Phase 5.2)

The live Caddy configuration validates and imports `backup-coordinator.caddy`, `public-domains.caddy` and `staging.caddy`. **`Caddyfile.proposed` must not replace any of them.** It is a reference for headers, upload limits and staging access only, written without seeing the live files, and is still unvalidated. Finalize Caddy changes only after a read-only inspection of the live files. Checklist for that inspection (record answers, never paste secrets):

1. `backup-coordinator.caddy`: which hostname and listener serve the coordinator (the 8443 localhost listener), the client-certificate verification mode (`client_auth` with `require_and_verify` and the trusted CA file), which header carries the verified-client assertion, and that the assertion token is *set* by Caddy (overwriting any client value) and never forwarded from the client. Preserve this boundary unchanged; the proposal's `/internal/*` block must not be merged into that host.
2. `public-domains.caddy`: upstream ports for `app`/`api`/`admin`, any `trusted_proxies` setting, that `Host`/`X-Forwarded-*` reach the upstreams as the apps expect (`AUTH_TRUST_HOST=true`), HSTS value, WebSocket handling for the API, and request body limits (marketplace server actions accept 8 MiB, so `max_size` must be at least 10 MiB there).
3. `staging.caddy`: which names and ports (expected 3300/3301/4400), the access restriction, and that no staging host proxies to a production port.
4. Whether the backend port 4000 and frontend port 3000 are reachable from anything other than loopback and Caddy (firewall plus published address), because trusting proxy headers is safe only if so.
