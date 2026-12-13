# Caddy and trusted-proxy plan

Proposed configuration: `deploy/caddy/Caddyfile.proposed` (**not applied, not syntax-validated** because no Docker daemon or Caddy binary was available locally; run `caddy validate` on a copy first). The existing server Caddyfile was not read.

| Concern | Proposal |
|---|---|
| Routing | `app.` to 3000, `admin.` to 3001, `api.` to 4000; staging 3300 / 3301 / 4400. Only loopback ports; PostgreSQL, admission and workers are never routed. |
| HTTPS | Caddy automatic certificates for all six names (DNS for the staging names must be created first, separately approved). |
| WebSocket | `reverse_proxy` upgrades Socket.IO transparently; `flush_interval -1` on the API. |
| Uploads | `request_body max_size 8MB` on the API (largest backend request is five 1 MiB documents). |
| Headers | HSTS `max-age=300` first; `-Server`; applications keep setting nosniff, frame, referrer and permissions policies. CSP stays deferred (Report-Only on staging first). Smoke tests assert all of these. |
| Staging access | Static `remote_ip` allowlist (operator addresses and loopback so the on-server smoke test passes). Basic auth is not used because the apps use `Authorization`. `X-Robots-Tag: noindex`. |
| Forwarded IP | Caddy overwrites `X-Forwarded-For` for untrusted clients (no `trusted_proxies`), and the Caddyfile sets it from `{remote_host}`. |
| Coordinator mTLS | `/internal/*` is blocked at the edge until the separate verified-client-certificate route from `docs/BACKUP-COORDINATOR-MTLS-BOUNDARY.md` is designed and reviewed. |

## Trusted-proxy: blocker, deliberately not enabled

The backend never sets Express `trust proxy` (`docs/SECURITY-HEADERS-AND-TRUSTED-PROXY.md`), so behind Caddy `request.ip` is the Docker bridge gateway and every user shares one rate-limit bucket. The correct fix is application code (trust exactly one hop, with the four tests listed in that document), which is outside this phase ("no unrelated application changes"). Do **not** work around it by trusting a private range or `true`. Until the change ships, authentication rate limits are global per process; treat this as a go-live blocker for production traffic. `AUTH_TRUST_HOST=true` for the marketplace relies on the same header contract. To confirm the real hop count on the VPS, inspect (read-only) what peer address the backend sees for a request through Caddy on staging.
