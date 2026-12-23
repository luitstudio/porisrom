#!/usr/bin/env bash
# Deployment lifecycle integration harness: helpers that run INSIDE a disposable Docker-in-Docker "VPS" container
# (started by scripts/run-deploy-lifecycle-it.mjs). Everything here acts on that container's own Docker daemon and
# filesystem: the real server entrypoint, smoke script, staging configuration script, Compose files and Caddy site file
# are installed at their real paths. Nothing here can reach a real server; secrets are generated per run.
#
# Deliberate differences from the VPS (and why):
#   * images come from a local registry presented as ghcr.io through Caddy (tls internal), so digest references,
#     `docker pull <ref>@sha256:...` and revision labels work exactly as in production;
#   * the GitHub attestation API is unavailable, so the documented, expiring STAGING audit exception is used
#     (/etc/porisrom/attestation.mode). Attestation enforcement itself is covered by the unit tests and the real deploy;
#   * "production" is a stand-in project (PostgreSQL + volume + env file) whose identity must never change.
set -Eeuo pipefail

IT=/it                          # files copied in by the driver: old/ (baseline tree), new/ (candidate tree), images.env.*
L=$IT/logs; mkdir -p "$L"
ENTRY=/usr/local/sbin/porisrom-deploy-entrypoint
SMOKE=/usr/local/lib/porisrom/porisrom-smoke.sh
CONF=/root/porisrom-bootstrap/configure-staging-env.sh
STATE=/var/lib/porisrom/deployments/staging
PKI=/etc/porisrom/staging-pki
PASSED=0; FAILED=0; STEP=0

say() { printf '\n=== %s\n' "$*"; }
ok() { PASSED=$((PASSED + 1)); printf 'PASS %s\n' "$*"; }
bad() { FAILED=$((FAILED + 1)); printf 'FAIL %s\n' "$*"; }
check() { local d=$1; shift; if "$@" >/dev/null 2>&1; then ok "$d"; else bad "$d"; fi; }
show() { sed 's/^/    | /' "$@"; }

# ---------------------------------------------------------------- host preparation

prepare_host() {
  apk add --no-cache bash coreutils jq util-linux iproute2 openssl tar findutils grep sed gawk curl diffutils ca-certificates >/dev/null
  ln -sf /usr/local/bin/docker /usr/bin/docker
  install -d -m 0755 /etc/porisrom /opt/porisrom/releases /var/lib/porisrom/deployments /usr/local/lib/porisrom /root/porisrom-bootstrap
  chmod 0700 /root/porisrom-bootstrap
  docker pull -q registry:2 >/dev/null; docker pull -q caddy:2 >/dev/null; docker pull -q postgres:18.2-bookworm >/dev/null; docker pull -q alpine:3.20 >/dev/null
  docker run -d --name it-registry --restart unless-stopped -p 127.0.0.1:5000:5000 registry:2 >/dev/null
  install -d /etc/caddy/conf.d
  printf '{\n\tlocal_certs\n}\nghcr.io {\n\treverse_proxy 127.0.0.1:5000\n}\nimport /etc/caddy/conf.d/*.caddy\n' > /etc/caddy/Caddyfile
  sed 's/__OPERATOR_IPS__/192.0.2.10/' "$IT/new/deploy/caddy/porisrom-staging-sites.caddy" > /etc/caddy/conf.d/porisrom-staging-sites.caddy
  docker run -d --name it-caddy --restart unless-stopped --network host -v /etc/caddy:/etc/caddy:ro -v it_caddy_data:/data caddy:2 >/dev/null
  local i; for i in $(seq 1 60); do docker exec it-caddy test -f /data/caddy/pki/authorities/local/root.crt && break; sleep 1; done
  docker exec it-caddy cat /data/caddy/pki/authorities/local/root.crt > /usr/local/share/ca-certificates/it-caddy-root.crt
  update-ca-certificates >/dev/null 2>&1
  install -d /etc/docker/certs.d/ghcr.io; cp /usr/local/share/ca-certificates/it-caddy-root.crt /etc/docker/certs.d/ghcr.io/ca.crt
  install -d -m 0700 /root/.docker
  printf '{"auths":{"ghcr.io":{"auth":"%s"}}}\n' "$(printf 'it:it' | base64)" > /root/.docker/config.json; chmod 0600 /root/.docker/config.json
  printf 'audit until=%s\n' "$(date -u -d '+3 days' +%F)" > /etc/porisrom/attestation.mode
}

# publish_images <tag> <out env file>: pushes the loaded porisrom-it/<target>:<tag> images to the ghcr.io stand-in and
# writes the digest-pinned release.images.env exactly as the publishing workflow does.
publish_images() {
  local tag=$1 out=$2 t ref digest
  : > "$out"
  for t in backend frontend admin migrate admission verifier finalizer; do
    ref="ghcr.io/luitstudio/porisrom-$t"
    docker tag "porisrom-it/$t:$tag" "$ref:$tag"; docker push -q "$ref:$tag" >/dev/null
    digest=$(grep -m1 "^$ref@sha256:" <<<"$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$ref:$tag")")
    printf 'PORISROM_%s_IMAGE=%s\n' "${t^^}" "$digest" >> "$out"
  done
}

# install_tooling <tree>: the operator's install step for the reviewed server files of one source tree.
install_tooling() {
  install -o root -g root -m 0755 "$1/deploy/server/porisrom-deploy-entrypoint" "$ENTRY"
  install -o root -g root -m 0755 "$1/deploy/server/porisrom-smoke.sh" "$SMOKE"
  install -o root -g root -m 0700 "$1/deploy/server/configure-staging-env.sh" "$CONF"
}

# make_bundle <tree> <sha> <publish run> <images env> <out dir>: the deploy job's bundle (allowlisted members only).
make_bundle() {
  local tree=$1 sha=$2 run=$3 images=$4 out=$5 f
  rm -rf "$out"; mkdir -p "$out/files"
  for f in compose.production.yml compose.production.images.yml compose.vps-staging.yml migration-role-shell-bootstrap.sql; do cp "$tree/deploy/$f" "$out/files/$f"; done
  { echo "# Generated from the release manifest. Digest references are immutable; do not edit by hand."; cat "$images"; } > "$out/files/release.images.env"
  printf 'source_sha=%s\nenvironment=staging\npublish_run=%s\nbackend_url=https://api-staging.porisrom.com\npublic_backend_url=https://api-staging.porisrom.com\n' "$sha" "$run" > "$out/files/release.meta"
  jq -n --arg sha "$sha" --arg run "$run" --rawfile images "$images" '{sha: $sha, environment: "staging", status: "complete", publishRunId: $run,
    backendUrl: "https://api-staging.porisrom.com", publicBackendUrl: "https://api-staging.porisrom.com",
    images: [$images | split("\n")[] | select(length > 0) | capture("^PORISROM_(?<t>[A-Z]+)_IMAGE=(?<reference>.*)$") | {target: (.t | ascii_downcase), reference}]}' > "$out/files/release-manifest.json"
  (cd "$out/files" && tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='2000-01-01 00:00Z' -cf ../bundle.tar \
    release-manifest.json release.images.env release.meta compose.production.yml compose.production.images.yml compose.vps-staging.yml migration-role-shell-bootstrap.sql)
  BUNDLE_SHA=$(sha256sum "$out/bundle.tar" | cut -d' ' -f1); MANIFEST_SHA=$(sha256sum "$out/files/release-manifest.json" | cut -d' ' -f1)
  printf 'v1 deploy sha=%s manifest=%s bundle=%s run=%s migrations=0 recovery=- staging=-\n' "$sha" "$MANIFEST_SHA" "$BUNDLE_SHA" "$run" > "$out/header"
}

# ep <request line|bundle dir>: one request exactly as the CI forced command sends it. Output kept in $LAST_LOG.
ep() {
  local arg=$1 rc=0; STEP=$((STEP + 1)); LAST_LOG="$L/$(printf '%02d' "$STEP")-${2:-request}.log"
  if [[ -d $arg ]]; then { cat "$arg/header"; cat "$arg/bundle.tar"; } | /usr/bin/env -i "$ENTRY" staging >"$LAST_LOG" 2>&1 || rc=$?
  else printf '%s\n' "$arg" | /usr/bin/env -i "$ENTRY" staging >"$LAST_LOG" 2>&1 || rc=$?; fi
  LAST_RC=$rc; LAST_RESULT=$(sed -n 's/^RESULT .*"status":"\([^"]*\)".*/\1/p' "$LAST_LOG" | tail -n1)
  printf '    request %s -> exit %s, result %s (log %s)\n' "${2:-request}" "$rc" "${LAST_RESULT:-none}" "$LAST_LOG"
  return 0
}
# interactive <answer> <command...>: commands that insist on a terminal (adopt-record, recover-blocked). Like an operator,
# it types only once the "Type the ..." prompt is shown: earlier input can be consumed by the checks that run before it.
interactive() {
  local a=$1 t; shift; t=$(mktemp)
  { trap '' PIPE
    for _ in $(seq 1 240); do
      if grep -q 'Type the ' "$t"; then printf '%s\n' "$a" 2>/dev/null || true; break; fi
      [[ ! -e $t.done ]] || break; sleep 0.5
    done; } | { r=0; script -qefc "$(printf '%q ' "$@")" /dev/null || r=$?; touch "$t.done"; exit "$r"; } | tee "$t"
}

# ---------------------------------------------------------------- environment files

write_production_env() {
  local k f=/etc/porisrom/production.env
  : > "$f"; chmod 0600 "$f"
  for k in POSTGRES_PASSWORD POSTGRES_DB POSTGRES_USER JWT_ACCESS_SECRET JWT_REFRESH_SECRET AUTH_SECRET AUTH_GOOGLE_ID AUTH_GOOGLE_SECRET GOOGLE_CLIENT_ID \
    CLOUDINARY_CLOUD_NAME CLOUDINARY_API_KEY CLOUDINARY_API_SECRET SOCKET_CHANNEL_PREFIX VERIFIER_WORKER_ID FINALIZER_WORKER_ID VERIFIER_PRINCIPAL_ID \
    VERIFIER_CERTIFICATE_FINGERPRINT BACKUP_COORDINATOR_MTLS_PROXY_TOKEN DATABASE_URL MIGRATION_DATABASE_URL ADMISSION_DATABASE_URL VERIFIER_DISPATCH_DATABASE_URL FINALIZER_DATABASE_URL; do
    printf '%s=prod-%s-%s\n' "$k" "$k" "$(openssl rand -hex 8)" >> "$f"
  done
  for k in ADMISSION_TLS_KEY_FILE ADMISSION_TLS_CERT_FILE ADMISSION_TLS_CLIENT_CA_FILE VERIFIER_TLS_KEY_FILE VERIFIER_TLS_CERT_FILE VERIFIER_TLS_CA_FILE VERIFIER_SIGNING_KEY_FILE; do
    printf '%s=/etc/porisrom/production-pki/%s\n' "$k" "${k,,}" >> "$f"
  done
  printf 'PORISROM_BACKUP_CANDIDATE_ROOT=/opt/porisrom/backups/candidates\nFRONTEND_ORIGIN=https://app.porisrom.com,https://admin.porisrom.com\n' >> "$f"
}

write_staging_operator_env() { # the six operator-supplied values (dummy, staging-only)
  local f=/etc/porisrom/staging.env
  printf 'AUTH_GOOGLE_ID=it-staging-client.apps.googleusercontent.example\nAUTH_GOOGLE_SECRET=it-staging-google-secret-%s\nGOOGLE_CLIENT_ID=it-staging-client.apps.googleusercontent.example\nCLOUDINARY_CLOUD_NAME=it-staging-cloud\nCLOUDINARY_API_KEY=%s\nCLOUDINARY_API_SECRET=it-staging-cloudinary-%s\n' \
    "$(openssl rand -hex 8)" "$(openssl rand -hex 6)" "$(openssl rand -hex 8)" > "$f"
  chmod 0600 "$f"
}

# production_standin: a production project that must stay untouched (container identity, volume, data, env file).
production_standin() {
  docker volume create --label com.docker.compose.project=porisrom-production --label com.docker.compose.volume=production_postgres_18 porisrom-production_production_postgres_18 >/dev/null
  docker run -d --name porisrom-production-postgres-1 --restart unless-stopped --label com.docker.compose.project=porisrom-production --label com.docker.compose.service=postgres \
    -e POSTGRES_PASSWORD=it-prod -e POSTGRES_DB=porisrom -v porisrom-production_production_postgres_18:/var/lib/postgresql postgres:18.2-bookworm >/dev/null
  local i; for i in $(seq 1 60); do docker exec porisrom-production-postgres-1 pg_isready -U postgres -d porisrom >/dev/null 2>&1 && break; sleep 1; done
  sleep 2
  docker exec porisrom-production-postgres-1 psql -U postgres -d porisrom -qc "CREATE TABLE it_marker(v text); INSERT INTO it_marker VALUES ('production-data-must-survive');"
}
production_fingerprint() {
  printf '%s|%s|%s|%s\n' "$(docker ps -q --filter label=com.docker.compose.project=porisrom-production | sort | tr '\n' ' ')" \
    "$(docker volume inspect --format '{{.CreatedAt}}' porisrom-production_production_postgres_18)" \
    "$(docker exec porisrom-production-postgres-1 psql -U postgres -d porisrom -Atc 'SELECT v FROM it_marker')" "$(sha256sum /etc/porisrom/production.env | cut -d' ' -f1)"
}

# ---------------------------------------------------------------- staging initialization (RUNBOOK "First staging deployment")

# extract_release <bundle dir> <tag>: the operator's verified extraction of a release for initialization.
extract_release() {
  REL="/opt/porisrom/releases/staging/$(date -u +%Y%m%dT%H%M%SZ)-init$2"
  install -d -m 0750 "$REL"; tar -xf "$1/bundle.tar" --no-same-owner --no-same-permissions -C "$REL"; chmod 0640 "$REL"/*
}

init_staging() { # <tree> <bundle dir>
  local tree=$1 bundle=$2
  extract_release "$bundle" "$(date +%s)"
  bash "$CONF" configure >"$L/configure.log" 2>&1 || { show "$L/configure.log"; return 1; }
  ( set -euo pipefail
    source "$ENTRY"; setup_context staging; compose_for "$REL"
    "${COMPOSE[@]}" up -d --wait --wait-timeout 120 postgres
    psql=(exec -T postgres sh -c 'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"')
    "${COMPOSE[@]}" "${psql[@]}" < "$REL/migration-role-shell-bootstrap.sql"
    "${COMPOSE[@]}" --profile migration run --rm -T --interactive=false --no-deps --pull never migrate migrate deploy </dev/null
    "${COMPOSE[@]}" "${psql[@]}" < "$tree/deploy/backup-admission-role-provision.sql"
    "${COMPOSE[@]}" --profile migration run --rm -T --interactive=false --no-deps --pull never --env SEED_LAUNCH_DATA=false --entrypoint node migrate dist/seed.js </dev/null
    bash "$CONF" db-apply --release-dir "$REL" </dev/null
  ) >"$L/init.log" 2>&1 || { tail -n 40 "$L/init.log" | show; return 1; }
  interactive porisrom_staging "$ENTRY" staging adopt-record >"$L/adopt.log" 2>&1 || { show "$L/adopt.log"; return 1; }
  ( source "$ENTRY"; setup_context staging; compose_for "$REL"; "${COMPOSE[@]}" stop postgres ) >/dev/null 2>&1
}

# ---------------------------------------------------------------- inspection helpers

stg() { (source "$ENTRY" >/dev/null 2>&1; setup_context staging; compose_for "$(readlink -e "$STATE/current" 2>/dev/null || echo "${REL:?}")"; "${COMPOSE[@]}" --profile verifier --profile finalizer "$@"); }
cid_of() { docker ps -aq --filter label=com.docker.compose.project=porisrom-staging --filter "label=com.docker.compose.service=$1" --filter label=com.docker.compose.oneoff=False | head -n1; }
mounts_of() { docker inspect --format '{{range .Mounts}}{{printf "%s <- %s rw=%t\n" .Destination (or .Name .Source) .RW}}{{end}}' "$1"; }
health_of() { docker inspect --format '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$1"; }
pg() { docker exec "$(cid_of postgres)" sh -c 'psql -X -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "$0"' "$1"; }
history_last() { tail -n1 "$STATE/history.jsonl" | jq -r "$1"; }
all_healthy() { local s; for s in admission backend frontend admin verifier finalizer; do [[ $(health_of "$(cid_of "$s")") == running/healthy ]] || return 1; done; }
