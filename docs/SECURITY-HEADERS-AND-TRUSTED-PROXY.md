# Security headers and trusted-proxy requirements

Status: baseline implemented in application code; HSTS, CSP and trusted-proxy handling are deliberately deferred until the real HTTPS topology (Caddy on the VPS) is confirmed.

## Implemented now (application level)

| Header | Backend API | Marketplace | Admin | Notes |
| --- | --- | --- | --- | --- |
| `X-Content-Type-Options: nosniff` | yes | yes | yes | PDFs are served with an explicit `application/pdf` type. |
| `X-Frame-Options: DENY` | yes | yes | yes | No page in either app is embedded in a frame. |
| `Referrer-Policy` | `no-referrer` | `strict-origin-when-cross-origin` | `strict-origin-when-cross-origin` | Same as the modern browser default; Google OAuth redirects are unaffected. |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=()` | same | same | Nothing in the code base uses these capabilities. |
| `X-Powered-By` | removed | removed | removed | |

Backend: `apps/backend/src/security-headers.ts` (does not overwrite a header already set by a handler, so there are no duplicates). Next.js apps: `headers()` and `poweredByHeader: false` in each `next.config.ts`.

## Deferred, with reasons

- **Strict-Transport-Security:** must be sent by the TLS-terminating proxy (Caddy) once every hostname is confirmed HTTPS-only. Set it with a short `max-age` first; do not use `preload` until the domains are final.
- **Content-Security-Policy:** an untested CSP can break Auth.js/Google OAuth redirects, Cloudinary media, Next.js inline bootstrap scripts, the Socket.IO connection (`connect-src` for the API origin, `wss:`) and the admin PDF viewer. Roll out as `Content-Security-Policy-Report-Only` on staging first.
- **Cross-Origin-Resource-Policy:** public profile images are loaded cross-origin by the marketplace and admin, so `same-origin` would break them.
- **COOP/COEP:** no requirement identified.

## Trusted-proxy configuration (required before Caddy goes live)

The backend never sets Express `trust proxy`, so `request.ip` is the TCP peer address. This is the secure default (a client cannot spoof `X-Forwarded-For`), but behind a reverse proxy **every client appears to have the proxy's address**. `AuthRateLimitGuard` therefore limits per account or token (`login`/`signup` by email, `google` by Google account, `refresh`/`logout` by refresh token). Only requests without a usable value fall back to `request.ip`, and those share one bucket.

When the Caddy topology is confirmed:

1. Enable `trust proxy` for exactly the proxy hop, never `true`. With Caddy on the host and ports published to `127.0.0.1`, the backend sees the Docker bridge gateway as the peer, so use a hop count of `1` or the specific bridge subnet. Do not trust a broad private range.
2. Caddy must overwrite, not forward, client-supplied `X-Forwarded-For`/`X-Forwarded-Proto`/`X-Forwarded-Host` (Caddy's default when `trusted_proxies` is not configured). If a CDN is added in front, add it to Caddy's `trusted_proxies` and raise the hop count accordingly.
3. Keep the published ports bound to `127.0.0.1` (as in `deploy/compose.production.yml`) so nothing can reach the backend without passing through the proxy.
4. Review `AUTH_TRUST_HOST=true` for the marketplace under the same header contract.
5. The limiter is in-memory and per process. It is correct only while `REALTIME_EXPECTED_INSTANCES=1`; a second backend instance multiplies every limit.

Tests required with that change (the first three already exist in `apps/backend/test/trusted-proxy-default.spec.ts` and must keep passing):

- spoofed `X-Forwarded-For` ignored by default;
- one trusted hop uses the entry the proxy appended, not client-supplied ones;
- headers from an untrusted peer are ignored;
- on staging behind Caddy: two clients from different addresses receive independent `google`-route buckets, and a request with a forged `X-Forwarded-For` does not reset or evade a bucket.
