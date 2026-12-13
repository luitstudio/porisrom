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
#   public the public https hostnames over the real network
# Exit status: 0 all checks passed, 1 at least one failed, 2 usage error.
# pass() and fail() always succeed, so `[[ test ]] && pass || fail` below is a safe if/else.
# shellcheck disable=SC2015
set -uo pipefail
export PATH="/usr/local/bin:/usr/bin:/bin:$PATH"

env_name=''; mode=''; frontend_url=''; backend_url=''; admin_url=''
while (($#)); do
  case "$1" in
    --env) env_name=${2:-}; shift 2;;
    --mode) mode=${2:-}; shift 2;;
    --frontend-url) frontend_url=${2:-}; shift 2;;
    --backend-url) backend_url=${2:-}; shift 2;;
    --admin-url) admin_url=${2:-}; shift 2;;
    *) echo "usage error: unknown argument '$1'" >&2; exit 2;;
  esac
done

resolve_args=()
case "$mode" in
  local|edge|public)
    case "$env_name" in
      production) fe=app.porisrom.com; be=api.porisrom.com; ad=admin.porisrom.com; lfe=3000; lbe=4000; lad=3001;;
      staging) fe=staging.porisrom.com; be=api-staging.porisrom.com; ad=admin-staging.porisrom.com; lfe=3300; lbe=4400; lad=3301;;
      *) echo 'usage error: --env must be staging or production' >&2; exit 2;;
    esac
    if [[ $mode == local ]]; then
      frontend_url="http://127.0.0.1:$lfe"; backend_url="http://127.0.0.1:$lbe"; admin_url="http://127.0.0.1:$lad"
    else
      frontend_url="https://$fe"; backend_url="https://$be"; admin_url="https://$ad"
      if [[ $mode == edge ]]; then resolve_args=(--resolve "$fe:443:127.0.0.1" --resolve "$be:443:127.0.0.1" --resolve "$ad:443:127.0.0.1"); fi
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
fetch() {
  status=$(curl --silent --show-error --max-time 20 --connect-timeout 5 --proto '=http,https' "${resolve_args[@]}" \
    --dump-header "$tmp/h" --output "$tmp/b" --write-out '%{http_code}' -- "$1" 2>"$tmp/e") || status=000
}
header() { grep -i -m1 "^$1:" "$tmp/h" | cut -d: -f2- | tr -d '\r' | sed 's/^ *//'; }

expect_status() { # name url accepted-regex
  fetch "$2"
  if [[ $status =~ $3 ]]; then pass "$1 (HTTP $status)"; else fail "$1" "HTTP $status from $2"; fi
}

security_headers() { # name  (uses headers of the last fetch)
  local name=$1 v
  v=$(header x-content-type-options); [[ ${v,,} == nosniff ]] && pass "$name X-Content-Type-Options" || fail "$name X-Content-Type-Options" "got '${v:-missing}'"
  v=$(header x-frame-options); [[ ${v^^} == DENY ]] && pass "$name X-Frame-Options" || fail "$name X-Frame-Options" "got '${v:-missing}'"
  v=$(header referrer-policy); [[ -n $v ]] && pass "$name Referrer-Policy" || fail "$name Referrer-Policy" 'missing'
  v=$(header permissions-policy); [[ -n $v ]] && pass "$name Permissions-Policy" || fail "$name Permissions-Policy" 'missing'
  v=$(header x-powered-by); [[ -z $v ]] && pass "$name X-Powered-By absent" || fail "$name X-Powered-By absent" 'header is present'
  if [[ $mode == edge || $mode == public ]]; then
    v=$(header strict-transport-security)
    if [[ $v =~ max-age=([0-9]+) && ${BASH_REMATCH[1]} -ge 300 ]]; then pass "$name Strict-Transport-Security"; else fail "$name Strict-Transport-Security" "got '${v:-missing}' (set by Caddy)"; fi
  fi
}

# Backend: liveness, readiness (proves database connectivity and realtime) and headers.
expect_status 'backend liveness /health' "$backend_url/health" '^200$'
fetch "$backend_url/health/ready"
if [[ $status == 200 && $(tr -d ' \n\r' < "$tmp/b") == *'"status":"ready"'* ]]; then pass 'backend readiness /health/ready (database reachable)'; else fail 'backend readiness /health/ready' "HTTP $status or body is not {status: ready}"; fi
security_headers backend

# Marketplace
expect_status 'marketplace sign-in page' "$frontend_url/auth/login" '^200$'
security_headers marketplace
expect_status 'marketplace home' "$frontend_url/" '^(2|3)[0-9][0-9]$'

# Admin
expect_status 'admin sign-in page' "$admin_url/login" '^200$'
security_headers admin

echo "SMOKE $((checks - failures))/$checks passed"
((failures == 0))
