#!/usr/bin/env bash
# Scenarios of the deployment lifecycle integration test. Runs inside the disposable Docker-in-Docker "VPS".
#   scenarios.sh baseline-and-upgrade   phase A (release c6327e0 code reproduces the staging failures, including the
#                                       operator's manual workaround) then phase B (candidate code on that same,
#                                       populated installation: recovery, deploys, rotation, permissions, restarts)
#   scenarios.sh ci-upgrade             phase A without baseline images (a genuine blocked failure from the candidate
#                                       code plus the manual-copy state), then phase B
#   scenarios.sh fresh                  phase C: candidate code on an empty host (empty volumes) and a repeat deploy
# Environment: OLD_SHA NEW_SHA (40 hex) and /it/images.env.old /it/images.env.new prepared by publish_images.
set -Eeuo pipefail
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
RUN=50367286362

phase_a() {
  say 'A. Release c6327e0 code: fresh staging initialization and the first deployment'
  install_tooling "$IT/old"
  make_bundle "$IT/old" "$OLD_SHA" "$RUN" "$IT/images.env.old" "$IT/b-old"
  init_staging "$IT/old" "$IT/b-old" && ok 'A0 staging initialized (schema, roles, taxonomy, db-apply, adopt-record)' || { bad 'A0 staging initialization'; return 1; }
  ep "$IT/b-old" deploy-old-1
  check 'A1 first deployment fails and blocks (exit 30, failed_blocked)' test "$LAST_RC" = 30 -a "$(history_last .status)" = failed_blocked
  A1_ADMISSION=$(cid_of admission)
  printf '    admission %s %s; logs: %s\n' "${A1_ADMISSION:0:12}" "$(health_of "$A1_ADMISSION")" "$(docker logs "$A1_ADMISSION" 2>&1 | grep -m1 -o 'EACCES[^,]*, open [^ ]*')"
  check 'A1 admission exits with EACCES on the root-only key (Compose ignores secret uid/gid/mode)' sh -c "docker logs $A1_ADMISSION 2>&1 | grep -q \"EACCES: permission denied, open '/run/secrets/admission_tls_key'\""

  say 'A2 The manual VPS workaround, exactly as performed: delivery copies + staging.env repoint, verifier mountpoint, BLOCKED archived'
  local d=$PKI/compose-secrets item key name src backend_ref
  install -d -o root -g root -m 0700 "$d"
  for item in ADMISSION_TLS_KEY_FILE:admission.key VERIFIER_TLS_KEY_FILE:verifier-client.key VERIFIER_SIGNING_KEY_FILE:verifier-signing.key; do
    key=${item%%:*}; name=${item#*:}; src=$PKI/runtime/$name; install -o root -g 1000 -m 0440 "$src" "$d/$name"
    sed -i "s#^$key=.*#$key=$d/$name#" /etc/porisrom/staging.env
  done
  bash "$CONF" check --release-dir "$REL" >/dev/null 2>&1 && ok 'A2 configure-staging-env.sh check passes after the workaround' || bad 'A2 check after the workaround'
  backend_ref=$(grep '^PORISROM_BACKEND_IMAGE=' "$IT/images.env.old" | cut -d= -f2)
  docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --mount type=volume,source=porisrom-staging_production_private_documents,target=/app/runtime/private,volume-nocopy \
    --entrypoint node "$backend_ref" -e 'require("fs").mkdirSync("/app/runtime/private/backup-candidates",{mode:0o700})'
  stg run --rm -T --interactive=false --no-deps --pull never --entrypoint node admission -e 'require("fs").readFileSync(process.env.ADMISSION_TLS_KEY_FILE); console.log("probe ok")' </dev/null >"$L/a2-probe.log" 2>&1 \
    && ok 'A2 the isolated `compose run` probe reads the admission key (fresh one-off container)' || { bad 'A2 isolated probe'; show "$L/a2-probe.log"; }
  install -d -m 0700 "$STATE/recovery"; mv -T "$STATE/BLOCKED" "$STATE/recovery/manual.BLOCKED"

  say 'A3 Second deployment with the release code (the latest failure on the VPS)'
  ep "$IT/b-old" deploy-old-2
  local a3 line
  a3=$(cid_of admission)
  line=$(grep -E 'Container porisrom-staging-admission-1 +(Starting|Recreate)' "$LAST_LOG" | head -n1 | sed 's/^ *//')
  printf '    compose: %s\n    admission container %s (first attempt %s), state %s\n' "$line" "${a3:0:12}" "${A1_ADMISSION:0:12}" "$(health_of "$a3")"
  mounts_of "$a3" | show
  check 'A3 second deployment fails again (exit 30)' test "$LAST_RC" = 30
  check 'A3 ROOT CAUSE: Compose did not recreate admission (same container as the first attempt)' test "$a3" = "$A1_ADMISSION"
  check 'A3 ROOT CAUSE: the reused container still mounts the root-only original key' sh -c "docker inspect --format '{{range .Mounts}}{{.Destination}}={{.Source}} {{end}}' $a3 | grep -q '/run/secrets/admission_tls_key=$PKI/runtime/admission.key'"
  check 'A3 ROOT CAUSE: admission exits 1 with the same EACCES' sh -c "test \"\$(docker inspect --format '{{.State.ExitCode}}' $a3)\" = 1 && docker logs --tail 20 $a3 2>&1 | grep -q 'EACCES: permission denied'"
  check 'A3 the config hash is unchanged although the secret file path changed' test "$(docker inspect --format '{{index .Config.Labels "com.docker.compose.config-hash"}}' "$a3")" = "$(stg config --hash admission | awk '{print $2}')"
}

# CI variant of phase A (no baseline images): a GENUINE blocked failure produced by the candidate code (wrong admission
# database credential, so admission exits at its startup database check), then the operator's manual-copy workaround.
phase_a_ci() {
  say 'A (CI). Candidate code: fresh initialization, a blocked failed deployment and the manual-copy workaround state'
  install_tooling "$IT/new"
  make_bundle "$IT/new" "$NEW_SHA" "$RUN" "$IT/images.env.new" "$IT/b-ci0"
  init_staging "$IT/new" "$IT/b-ci0" && ok 'A0 staging initialized (schema, roles, taxonomy, db-apply, adopt-record)' || { bad 'A0 staging initialization'; return 1; }
  cp -p /etc/porisrom/staging.env "$IT/staging.env.good"
  sed -i -E 's#^(ADMISSION_DATABASE_URL=postgresql://porisrom_admission_runtime:)[A-Za-z0-9]+@#\1wrongwrongwrongwrongwrongwrongwrong1@#' /etc/porisrom/staging.env
  ep "$IT/b-ci0" deploy-ci-blocked
  check 'A1 a failed first deployment blocks (exit 30, failed_blocked, zero migrations)' test "$LAST_RC/$(history_last .status)/$(history_last .migrations_applied)" = 30/failed_blocked/0
  cp -p "$IT/staging.env.good" /etc/porisrom/staging.env
  local d=$PKI/compose-secrets item key name
  install -d -o root -g root -m 0700 "$d"
  for item in ADMISSION_TLS_KEY_FILE:admission.key VERIFIER_TLS_KEY_FILE:verifier-client.key VERIFIER_SIGNING_KEY_FILE:verifier-signing.key; do
    key=${item%%:*}; name=${item#*:}; install -o root -g 1000 -m 0440 "$PKI/runtime/$name" "$d/$name"
    sed -i "s#^$key=.*#$key=$d/$name#" /etc/porisrom/staging.env
  done
  ep "$IT/b-ci0" deploy-with-copies
  check 'A2 while BLOCKED nothing runs (exit 75)' test "$LAST_RC" = 75
}

phase_b() {
  say 'B. Candidate code on the same, populated installation'
  stg up -d --wait postgres >/dev/null 2>&1
  pg "CREATE TABLE IF NOT EXISTS it_marker(v text); INSERT INTO it_marker VALUES ('staging-data-must-survive')" >/dev/null
  docker run --rm -v porisrom-staging_production_public_assets:/v alpine:3.20 sh -c 'echo public-asset > /v/it-marker.txt'
  docker run --rm -v porisrom-staging_production_private_documents:/v alpine:3.20 sh -c 'echo private-doc > /v/it-marker.txt'
  local pg_cid; pg_cid=$(cid_of postgres)
  PROD_BEFORE=$(production_fingerprint)
  install_tooling "$IT/new"

  say 'B1 Staging configuration: the manual copies are rejected, then normalized (byte-identical only)'
  bash "$CONF" check >"$L/b1-check.log" 2>&1 && bad 'B1 check must reject *_FILE settings that name copies' || { grep -q 'must name the canonical' "$L/b1-check.log" && ok 'B1 check rejects the manual delivery paths'; }
  bash "$CONF" normalize-secret-paths >"$L/b1-normalize.log" 2>&1 && ok 'B1 normalize-secret-paths restores the canonical paths (content identical)' || { bad 'B1 normalize-secret-paths'; show "$L/b1-normalize.log"; }
  bash "$CONF" normalize-secret-paths >/dev/null 2>&1 && ok 'B1 normalize-secret-paths is idempotent' || bad 'B1 idempotent normalize'

  say 'B2 Deployment refused while BLOCKED; repeatable recovery with recover-blocked'
  make_bundle "$IT/new" "$NEW_SHA" "$((RUN + 1))" "$IT/images.env.new" "$IT/b-new1"
  ep "$IT/b-new1" deploy-while-blocked
  check 'B2 deploy is refused while BLOCKED (exit 75, nothing started)' test "$LAST_RC" = 75
  interactive wrong "$ENTRY" staging recover-blocked >"$L/b2-recover-wrong.log" 2>&1 || true
  check 'B2 recover-blocked changes nothing on a wrong confirmation' test -f "$STATE/BLOCKED"
  interactive "$(history_last .release_id)" "$ENTRY" staging recover-blocked >"$L/b2-recover.log" 2>&1 && ok 'B2 recover-blocked clears BLOCKED after proving identity and schema' || { bad 'B2 recover-blocked'; show "$L/b2-recover.log"; }
  check 'B2 recovery recorded in history (cleared, not succeeded)' test "$(history_last .action)/$(history_last .status)" = recover_blocked/cleared
  check 'B2 BLOCKED archived, IN_PROGRESS absent' sh -c "test ! -e $STATE/BLOCKED -a ! -e $STATE/IN_PROGRESS && ls $STATE/recovery/*.BLOCKED"

  say 'B3 Deployment of the candidate release on the existing installation (stale containers from the failed attempts exist)'
  local stale; stale=$(cid_of admission)
  ep "$IT/b-new1" deploy-new-1
  check 'B3 deploy succeeded' test "$LAST_RC/$LAST_RESULT" = 0/succeeded
  check 'B3 stale admission container from the failed attempt was replaced' test "$(cid_of admission)" != "$stale"
  check 'B3 runtime state verified by the entrypoint (mounts, config hash, fresh containers, current secrets)' grep -q 'runtime state verified' "$LAST_LOG"
  check 'B3 all six services healthy through their real startup paths' all_healthy
  check 'B3 admission mounts the delivered copy, not the root-only original' sh -c "docker inspect --format '{{range .Mounts}}{{.Destination}}={{.Source}} {{end}}' $(cid_of admission) | grep -q '/run/secrets/admission_tls_key=$STATE/compose-secrets/admission_tls_key'"
  check 'B3 verifier inbox mounted read-only at the sibling path' sh -c "docker inspect --format '{{range .Mounts}}{{.Destination}}={{.Source}}:{{.RW}} {{end}}' $(cid_of verifier) | grep -q '/artifacts/backup-candidates=/opt/porisrom/staging-backups/candidates:false'"
  check 'B3 verifier reported ready (mTLS handshake with admission authorized)' sh -c "docker logs $(cid_of verifier) 2>&1 | grep -qx 'porisrom-verifier: ready'"
  check 'B3 finalizer reported ready (claim through its restricted role)' sh -c "docker logs $(cid_of finalizer) 2>&1 | grep -qx 'porisrom-finalizer: ready'"
  check 'B3 admission reported ready after its database check' sh -c "docker logs $(cid_of admission) 2>&1 | grep -q '^porisrom-admission: ready'"
  check 'B3 no Swarm-only secret option warnings remain' sh -c "! grep -q 'not supported outside Swarm' $LAST_LOG"
  check 'B3 delivered copies: root:1000 0440 in a root-only 0700 directory; originals still root 0600' sh -c "test \"\$(stat -c '%u:%g %a' $STATE/compose-secrets)\" = '0:0 700' && test \"\$(stat -c '%u:%g %a' $STATE/compose-secrets/admission_tls_key)\" = '0:1000 440' && test \"\$(stat -c '%u:%g %a' $PKI/runtime/admission.key)\" = '0:0 600'"
  check 'B3 smoke passed locally and through Caddy' sh -c "grep -c '^SMOKE .* passed' $LAST_LOG | grep -qx 2"
  check 'B3 PostgreSQL container was not recreated' test "$(cid_of postgres)" = "$pg_cid"
  check 'B3 staging data preserved (database row, public asset, private document)' staging_data_intact
  check 'B3 the deployment log streams no container output' sh -c "! grep -qiE 'EACCES|password|postgresql://' $LAST_LOG"

  say 'B4 Repeated deployment'
  local before; before=$(cid_of verifier)
  make_bundle "$IT/new" "$NEW_SHA" "$((RUN + 2))" "$IT/images.env.new" "$IT/b-new2"
  ep "$IT/b-new2" deploy-new-2
  check 'B4 repeated deploy succeeded' test "$LAST_RC/$LAST_RESULT" = 0/succeeded
  check 'B4 application containers recreated, PostgreSQL kept' sh -c "test $(cid_of verifier) != $before && test $(cid_of postgres) = $pg_cid"
  ep "$IT/b-new1" replay-older
  check 'B4 replay of the older run refused (exit 65)' test "$LAST_RC" = 65
  if [[ ${SCOPE:-full} == core ]]; then
    check 'B4 production stand-in untouched (containers, volume, data, env file)' test "$(production_fingerprint)" = "$(cat "$IT/prod.before")"
    return 0
  fi

  say 'B5 Stale container with a root-only secret mount is reconciled on staging-start'
  stg stop >/dev/null 2>&1
  (source "$ENTRY" >/dev/null 2>&1; setup_context staging; compose_for "$(readlink -f "$STATE/current")"; "${COMPOSE[@]}" up --no-start --force-recreate --no-deps admission) >/dev/null 2>&1
  check 'B5 precondition: a stale admission container mounts the root-only original' sh -c "docker inspect --format '{{range .Mounts}}{{.Source}} {{end}}' $(cid_of admission) | grep -q '$PKI/runtime/admission.key'"
  ep 'v1 staging-start' staging-start
  check 'B5 staging-start succeeded and replaced the stale container' sh -c "test '$LAST_RC/$LAST_RESULT' = 0/succeeded && docker inspect --format '{{range .Mounts}}{{.Source}} {{end}}' $(cid_of admission) | grep -q '$STATE/compose-secrets/admission_tls_key'"

  say 'B6 TLS rotation (new admission key and certificate from the staging server CA) reaches the recreated containers'
  local t; t=$(mktemp -d)
  printf 'subjectAltName=DNS:admission.staging.internal\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n' > "$t/ext"
  openssl req -newkey rsa:3072 -noenc -keyout "$t/k" -out "$t/r" -subj /CN=admission.staging.internal 2>/dev/null
  openssl x509 -req -in "$t/r" -CA "$PKI/server-ca/ca.crt" -CAkey "$PKI/server-ca/ca.key" -CAserial "$PKI/server-ca/ca.srl" -out "$t/c" -days 30 -sha256 -extfile "$t/ext" 2>/dev/null
  install -o root -g root -m 0600 "$t/k" "$PKI/runtime/admission.key"; install -o root -g root -m 0644 "$t/c" "$PKI/runtime/admission.crt"
  local want; want=$(openssl x509 -in "$PKI/runtime/admission.crt" -outform DER | sha256sum | cut -d' ' -f1); rm -rf "$t"
  ep 'v1 staging-start' rotation
  local served; served=$(docker exec "$(cid_of admission)" node -e 'require("tls").connect(7443,"127.0.0.1",{rejectUnauthorized:false},function(){console.log(require("crypto").createHash("sha256").update(this.getPeerCertificate().raw).digest("hex"));this.end()})')
  check 'B6 staging-start after rotation succeeded (verifier mTLS readiness against the new certificate)' test "$LAST_RC/$LAST_RESULT" = 0/succeeded
  check 'B6 admission serves the rotated certificate' test "$served" = "$want"
  check 'B6 delivered key equals the rotated canonical key' cmp -s "$STATE/compose-secrets/admission_tls_key" "$PKI/runtime/admission.key"

  say 'B7 TLS path and permission changes'
  local old_cid; old_cid=$(cid_of admission)
  chmod 0644 "$PKI/runtime/admission.key"
  make_bundle "$IT/new" "$NEW_SHA" "$((RUN + 3))" "$IT/images.env.new" "$IT/b-new3"
  ep "$IT/b-new3" loosened-key
  check 'B7 a loosened canonical key is refused before any service changes (exit 78, not BLOCKED)' sh -c "test '$LAST_RC' = 78 && test ! -e $STATE/BLOCKED && grep -q 'ADMISSION_TLS_KEY_FILE is a private key' $LAST_LOG"
  check 'B7 running services were not touched by the refused deploy' sh -c "test $(cid_of admission) = $old_cid && test \"\$(docker inspect --format '{{.State.Status}}' $old_cid)\" = running"
  chmod 0600 "$PKI/runtime/admission.key"
  cp -p "$PKI/runtime/admission.crt" "$PKI/runtime/admission-moved.crt"
  sed -i "s#^ADMISSION_TLS_CERT_FILE=.*#ADMISSION_TLS_CERT_FILE=$PKI/runtime/admission-moved.crt#" /etc/porisrom/staging.env
  ep "$IT/b-new3" moved-cert-path
  check 'B7 deploy after a certificate path change succeeded' test "$LAST_RC/$LAST_RESULT" = 0/succeeded
  check 'B7 the delivered certificate follows the new path' cmp -s "$STATE/compose-secrets/admission_tls_cert" "$PKI/runtime/admission-moved.crt"
  sed -i "s#^ADMISSION_TLS_CERT_FILE=.*#ADMISSION_TLS_CERT_FILE=$PKI/runtime/admission.crt#" /etc/porisrom/staging.env; rm -f "$PKI/runtime/admission-moved.crt"

  say 'B8 Failed deployment (wrong admission database credential) -> diagnostics, BLOCKED, recovery, redeploy'
  cp -p /etc/porisrom/staging.env "$IT/staging.env.good"
  sed -i -E 's#^(ADMISSION_DATABASE_URL=postgresql://porisrom_admission_runtime:)[A-Za-z0-9]+@#\1wrongwrongwrongwrongwrongwrongwrong1@#' /etc/porisrom/staging.env
  make_bundle "$IT/new" "$NEW_SHA" "$((RUN + 4))" "$IT/images.env.new" "$IT/b-new4"
  ep "$IT/b-new4" bad-credential
  check 'B8 the failed deployment is blocked (previous release also cannot start with the bad credential)' sh -c "test '$LAST_RC' = 30 && test -f $STATE/BLOCKED"
  check 'B8 diagnostics name the exited container without printing its output' sh -c "grep -q 'diagnostics admission: status=exited exit=1' $LAST_LOG && ! grep -q 'startup failed' $LAST_LOG"
  check 'B8 admission output kept on the server names the failing startup step' sh -c "grep -rqs 'porisrom-admission: startup failed: database check' $STATE/logs/*-diagnostics/admission.log"
  cp -p "$IT/staging.env.good" /etc/porisrom/staging.env
  interactive "$(history_last .release_id)" "$ENTRY" staging recover-blocked >"$L/b8-recover.log" 2>&1 && ok 'B8 recover-blocked' || { bad 'B8 recover-blocked'; show "$L/b8-recover.log"; }
  ep "$IT/b-new4" redeploy-after-recovery
  check 'B8 redeploy after recovery succeeded' test "$LAST_RC/$LAST_RESULT" = 0/succeeded

  say 'B9 Container restart and host reboot'
  docker restart "$(cid_of admission)" "$(cid_of verifier)" "$(cid_of finalizer)" >/dev/null
  local i; for i in $(seq 1 30); do all_healthy && break; sleep 2; done
  check 'B9 restarted admission, verifier and finalizer become healthy again (mounts persist)' all_healthy
}

phase_b_after_reboot() {
  local _i; for _i in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 1; done
  check 'B9 after reboot staging stays stopped (on-demand, restart "no")' sh -c "test -z \"\$(docker ps -q --filter label=com.docker.compose.project=porisrom-staging)\""
  ep 'v1 staging-start' after-reboot
  check 'B9 staging-start after reboot succeeded' test "$LAST_RC/$LAST_RESULT" = 0/succeeded
  check 'B10 production stand-in untouched (containers, volume, data, env file)' test "$(production_fingerprint)" = "$(cat "$IT/prod.before")"
  check 'B10 staging data preserved across every phase' staging_data_intact
  check 'B10 adopted database identity unchanged' sh -c "source $ENTRY >/dev/null 2>&1; setup_context staging; compose_for \$(readlink -f $STATE/current); verify_volume_identity && verify_database_identity"
}

phase_c() {
  say 'C. Candidate code on an empty host: fresh installation with empty volumes'
  install_tooling "$IT/new"
  make_bundle "$IT/new" "$NEW_SHA" "$RUN" "$IT/images.env.new" "$IT/c-new"
  check 'C0 no staging volumes exist before initialization' sh -c 'test -z "$(docker volume ls -q --filter name=porisrom-staging)"'
  init_staging "$IT/new" "$IT/c-new" && ok 'C0 fresh staging initialized' || { bad 'C0 fresh initialization'; return 1; }
  ep "$IT/c-new" fresh-deploy
  check 'C1 first deployment on empty volumes succeeded' test "$LAST_RC/$LAST_RESULT" = 0/succeeded
  check 'C1 verifier healthy with a freshly created private-documents volume (no nested mountpoint needed)' sh -c "test \"\$(docker inspect --format '{{.State.Health.Status}}' $(cid_of verifier))\" = healthy"
  check 'C1 the private-documents volume was not modified by the deployment' sh -c 'test -z "$(docker run --rm -v porisrom-staging_production_private_documents:/v alpine:3.20 ls -A /v)"'
  make_bundle "$IT/new" "$NEW_SHA" "$((RUN + 1))" "$IT/images.env.new" "$IT/c-new2"
  ep "$IT/c-new2" fresh-repeat
  check 'C2 repeated deployment on the fresh installation succeeded' test "$LAST_RC/$LAST_RESULT" = 0/succeeded
  check 'C2 production stand-in untouched' test "$(production_fingerprint)" = "$(cat "$IT/prod.before")"
}

staging_data_intact() {
  [[ $(pg 'SELECT v FROM it_marker') == staging-data-must-survive ]] \
    && [[ $(docker run --rm -v porisrom-staging_production_public_assets:/v alpine:3.20 cat /v/it-marker.txt) == public-asset ]] \
    && [[ $(docker run --rm -v porisrom-staging_production_private_documents:/v alpine:3.20 cat /v/it-marker.txt) == private-doc ]]
}

summary() { printf '\nRESULT passed=%s failed=%s\n' "$PASSED" "$FAILED"; ((FAILED == 0)); }

case ${1:-} in
  prepare) prepare_host; write_production_env; write_staging_operator_env; production_standin; production_fingerprint > "$IT/prod.before"
           if [[ -n ${OLD_TAG:-} ]]; then publish_images "$OLD_TAG" "$IT/images.env.old"; fi; publish_images "$NEW_TAG" "$IT/images.env.new";;
  baseline-and-upgrade) phase_a || true; phase_b; summary;;
  core) phase_a || true; SCOPE=core phase_b; summary;;          # root cause + recovery + one deploy + one redeploy
  after-reboot) phase_b_after_reboot; summary;;
  ci-upgrade) phase_a_ci || true; phase_b; summary;;
  fresh) phase_c; summary;;
  *) echo "usage: $0 prepare|core|baseline-and-upgrade|ci-upgrade|after-reboot|fresh" >&2; exit 64;;
esac
