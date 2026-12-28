#!/usr/bin/env bash
# Read-only smoke test for a deployed Porisrom environment. Only issues GET requests and never prints bodies,
# cookies or credentials. Used by the root deployment entrypoint on the VPS (modes local/edge) and by the deploy
# workflow against the public production domains (mode public).
#
#   porisrom-smoke.sh --env staging|production --mode local|edge|public
#   porisrom-smoke.sh --mode custom --frontend-url URL --backend-url URL --admin-url URL   (tests / diagnostics)
#
#   local  loopback ports published by Compose (no TLS, no proxy headers)
#   edge   the public https hostnames, resolved to 127.0.0.1 so the request still passes through Caddy on this host
#   public the public https hostnames over the real network. The production admin site is closed to outside addresses,
#          so there it must be refused by the edge; its sign-in page and headers are verified by local and edge.
# Exit status: 0 all checks passed, 1 at least one failed, 2 usage error.
# pass() and fail() always succeed, so `[[ test ]] && pass || fail` below is a safe if/else.
# shellcheck disable=SC2015
set -uo pipefail
export PATH="/usr/local/bin:/usr/bin:/bin:$PATH"

env_name=''; mode=''; frontend_url=''; backend_url=''; admin_url=''; www_url=''; www_host=''; admin_access=open
while (($#)); do
  case "$1" in
    --env) env_name=${2:-}; shift 2;;
    --mode) mode=${2:-}; shift 2;;
    --frontend-url) frontend_url=${2:-}; shift 2;;
    --backend-url) backend_url=${2:-}; shift 2;;
    --admin-url) admin_url=${2:-}; shift 2;;
    --www-url) www_url=${2:-}; shift 2;;
    --admin-access) admin_access=${2:-}; shift 2;;   # custom mode only: open|denied
    *) echo "usage error: unknown argument '$1'" >&2; exit 2;;
  esac
done

[[ $admin_access == open || ( $admin_access == denied && $mode == custom ) ]] || { echo 'usage error: --admin-access takes open or denied, in custom mode only' >&2; exit 2; }
resolve_args=(); host_args=(); root_status='200'; root_location=''
case "$mode" in
  local|edge|public)
    case "$env_name" in
      production) www_host=www.porisrom.com; fe=app.porisrom.com; be=api.porisrom.com; ad=admin.porisrom.com; lfe=3000; lbe=4000; lad=3001;;
      staging) fe=staging.porisrom.com; be=api-staging.porisrom.com; ad=admin-staging.porisrom.com; lfe=3300; lbe=4400; lad=3301;;
      *) echo 'usage error: --env must be staging or production' >&2; exit 2;;
    esac
    if [[ $env_name == production ]]; then root_status='307'; root_location="https://$fe/dashboard"; fi
    if [[ $env_name == production && $mode == public ]]; then admin_access=denied; fi
    if [[ $mode == local ]]; then
      # The frontend rejects (421) any Host outside its site allowlist, so loopback page requests carry the real host.
      host_args=(-H "Host: $fe")
      [[ -z $www_host ]] || www_url="http://127.0.0.1:$lfe"
      frontend_url="http://127.0.0.1:$lfe"; backend_url="http://127.0.0.1:$lbe"; admin_url="http://127.0.0.1:$lad"
    else
      frontend_url="https://$fe"; backend_url="https://$be"; admin_url="https://$ad"
      [[ -z $www_host ]] || www_url="https://$www_host"
      if [[ $mode == edge ]]; then resolve_args=(--resolve "$fe:443:127.0.0.1" --resolve "$be:443:127.0.0.1" --resolve "$ad:443:127.0.0.1"); [[ -z $www_host ]] || resolve_args+=(--resolve "$www_host:443:127.0.0.1"); fi
    fi;;
  custom) [[ -n $frontend_url && -n $backend_url && -n $admin_url ]] || { echo 'usage error: custom mode needs all three URLs' >&2; exit 2; };;
  *) echo 'usage error: --mode must be local, edge, public or custom' >&2; exit 2;;
esac

tmp=$(mktemp -d) || exit 2
trap 'rm -rf -- "$tmp"' EXIT
failures=0; checks=0
pass() { checks=$((checks + 1)); echo "PASS $1"; }
fail() { checks=$((checks + 1)); failures=$((failures + 1)); echo "FAIL $1: $2"; }

# fetch URL -> sets status (HTTP code, 000 on transport failure); headers in $tmp/h, body in $tmp/b
fetch() { # url [extra curl args...]
  local url=$1; shift
  status=$(curl --silent --show-error --max-time 20 --connect-timeout 5 --proto '=http,https' "${resolve_args[@]}" "$@" \
    --dump-header "$tmp/h" --output "$tmp/b" --write-out '%{http_code}' -- "$url" 2>"$tmp/e") || status=000
}
header() { grep -i -m1 "^$1:" "$tmp/h" | cut -d: -f2- | tr -d '\r' | sed 's/^ *//'; }

expect_status() { # name url accepted-regex [extra curl args...]
  local name=$1 url=$2 accepted=$3; shift 3
  fetch "$url" "$@"
  if [[ $status =~ $accepted ]]; then pass "$name (HTTP $status)"; else fail "$name" "HTTP $status from $url"; fi
}

hsts_header() { # name  (uses headers of the last fetch)
  local name=$1 v
  v=$(header strict-transport-security)
  if [[ $v =~ max-age=([0-9]+) && ${BASH_REMATCH[1]} -ge 300 ]]; then pass "$name Strict-Transport-Security"; else fail "$name Strict-Transport-Security" "got '${v:-missing}' (set by Caddy)"; fi
}

security_headers() { # name  (uses headers of the last fetch)
  local name=$1 v
  v=$(header x-content-type-options); [[ ${v,,} == nosniff ]] && pass "$name X-Content-Type-Options" || fail "$name X-Content-Type-Options" "got '${v:-missing}'"
  v=$(header x-frame-options); [[ ${v^^} == DENY ]] && pass "$name X-Frame-Options" || fail "$name X-Frame-Options" "got '${v:-missing}'"
  v=$(header referrer-policy); [[ -n $v ]] && pass "$name Referrer-Policy" || fail "$name Referrer-Policy" 'missing'
  v=$(header permissions-policy); [[ -n $v ]] && pass "$name Permissions-Policy" || fail "$name Permissions-Policy" 'missing'
  v=$(header x-powered-by); [[ -z $v ]] && pass "$name X-Powered-By absent" || fail "$name X-Powered-By absent" 'header is present'
  if [[ $mode == edge || $mode == public ]]; then hsts_header "$name"; fi
}

# The edge itself must refuse: exactly 403, and no Via header, which Caddy adds to every response it proxies. A 403 that
# came from the admin application would mean that outside requests reach it.
expect_denied() { # name url
  local name=$1 url=$2 via
  fetch "$url"; via=$(header via)
  if [[ $status != 403 ]]; then fail "$name" "HTTP $status from $url, expected exactly 403"
  elif [[ -n $via ]]; then fail "$name" "the 403 was proxied from the application (Via: $via), not refused at the edge"
  else pass "$name (HTTP 403 at the edge)"; fi
}

# Backend: liveness, readiness (proves database connectivity and realtime) and headers.
expect_status 'backend liveness /health' "$backend_url/health" '^200$'
fetch "$backend_url/health/ready"
if [[ $status == 200 && $(tr -d ' \n\r' < "$tmp/b") == *'"status":"ready"'* ]]; then pass 'backend readiness /health/ready (database reachable)'; else fail 'backend readiness /health/ready' "HTTP $status or body is not {status: ready}"; fi
security_headers backend

# Marketplace. The dedicated health route is host-independent and must answer exactly 200 with {"status":"ok"}
# (redirects, 421 and 5xx all fail). The page checks then prove the host allowlist and canonical redirect behaviour.
fetch "$frontend_url/api/health"
if [[ $status == 200 && $(tr -d ' \n\r' < "$tmp/b") == *'"status":"ok"'* ]]; then pass 'marketplace liveness /api/health'; else fail 'marketplace liveness /api/health' "HTTP $status or body is not {status: ok}"; fi
expect_status 'marketplace sign-in page' "$frontend_url/auth/login" '^200$' "${host_args[@]}"
security_headers marketplace
fetch "$frontend_url/" "${host_args[@]}"
if [[ $status == "$root_status" ]]; then
  if [[ -z $root_location || $(header location) == "$root_location" ]]; then pass "marketplace home (HTTP $status)"; else fail 'marketplace home' "unexpected redirect target '$(header location)'"; fi
else fail 'marketplace home' "HTTP $status, expected exactly $root_status"; fi

# Public website (production only; staging serves a single host). The www landing page is a separate canonical host
# from the marketplace and must answer exactly 200 for its own Host, including through the loopback listener.
if [[ -n $www_url ]]; then
  www_extra=(); [[ $mode == local ]] && www_extra=(-H "Host: ${www_host:-www.porisrom.com}")
  expect_status 'public website home (www)' "$www_url/" '^200$' "${www_extra[@]}"
  security_headers 'public website'
fi

# Admin
if [[ $admin_access == denied ]]; then
  expect_denied 'admin home closed to outside addresses' "$admin_url/"
  expect_denied 'admin sign-in closed to outside addresses' "$admin_url/login"
  if [[ $mode == public ]]; then hsts_header admin; fi
else
  expect_status 'admin sign-in page' "$admin_url/login" '^200$'
  security_headers admin
fi

echo "SMOKE $((checks - failures))/$checks passed"
((failures == 0))
