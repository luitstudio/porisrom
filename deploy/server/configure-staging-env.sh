#!/usr/bin/env bash
# One consolidated, idempotent configuration of the STAGING environment on the VPS. Run as root after reading it. It is
# NOT applied by this repository and is not reachable over the CI SSH keys.
#
#   sudo configure-staging-env.sh configure [--dry-run]     add every missing staging setting, generate staging-only PKI
#   sudo configure-staging-env.sh check [--release-dir DIR] read-only validation (completeness, isolation, PKI, Compose)
#   sudo configure-staging-env.sh db-apply --release-dir DIR  set the four runtime role passwords and register the staging
#                                                           verifier in the STAGING database (after migrations + provisioner)
#   sudo configure-staging-env.sh normalize-secret-paths    point the seven *_FILE settings back at the canonical PKI files
#                                                           (only where the named file is byte-identical to the canonical one)
#
# Contract (all enforced below):
#   * Existing values in /etc/porisrom/staging.env are never changed or removed (the six OAuth/Cloudinary settings, any
#     credential you already set). Only absent keys, or keys whose value is empty or a template placeholder, are filled.
#     The previous file is kept once as staging.env.bak-<UTC time> (root, 0600) whenever something is added.
#   * Every secret is generated fresh from `openssl rand`; nothing is read from, copied from or derived from production.env.
#     production.env is opened read-only, only to compare names and values for isolation; it is never written.
#   * Values are never printed: output names keys and statuses only. Passwords/secrets never appear in an argument list.
#   * Writes only /etc/porisrom/staging.env (+ backup), /etc/porisrom/staging-pki and /opt/porisrom/staging-backups.
#     No Docker, database or Caddy action happens except in `db-apply`, which talks only to the staging project.
#   * It refuses while the server deployment lock is held or a staging operation is IN_PROGRESS.
set -Eeuo pipefail
set +o xtrace +o verbose
export MSYS_NO_PATHCONV=1 LC_ALL=C LANG=C
unset BASH_ENV ENV CDPATH IFS

log() { printf '%s\n' "$*"; }
die() { printf 'STOP: %s\n' "$*" >&2; exit "${2:-1}"; }

# Root runs against the real paths and can never be redirected. A non-root user (unit tests only) must name a sandbox root.
if ((EUID == 0)); then
  export PATH=/usr/sbin:/usr/bin:/sbin:/bin
  T=''; LIB=/usr/local/sbin/porisrom-deploy-entrypoint; OWN=(-o root -g root); EXPECT_OWNER=root
else
  T=${PORISROM_STAGING_TEST_ROOT:-}; [[ -n $T ]] || die 'must run as root' 77
  LIB=${PORISROM_STAGING_TEST_LIB:?}; OWN=(); EXPECT_OWNER=$(id -un)
fi
OPENSSL=$(command -v openssl) || die 'openssl is required'
ORIG_PATH=$PATH

readonly S_ETC=$T/etc/porisrom
readonly S_ENV=$S_ETC/staging.env
readonly S_PROD_ENV=$S_ETC/production.env
readonly S_PKI=$S_ETC/staging-pki
readonly S_CAND=$T/opt/porisrom/staging-backups/candidates
readonly S_LOCK=$T/var/lock/porisrom-deploy.lock
readonly S_STATE=$T/var/lib/porisrom/deployments/staging
# Logical paths as the Compose files and containers see them (identical to the physical ones on the real host).
readonly L_PKI=/etc/porisrom/staging-pki
readonly L_CAND=/opt/porisrom/staging-backups/candidates
readonly ORIGINS_APP=https://staging.porisrom.com ORIGINS_ADMIN=https://admin-staging.porisrom.com ORIGIN_API=https://api-staging.porisrom.com
readonly ADMISSION_NAME=admission.staging.internal
readonly ROLES='porisrom_backend_runtime:DATABASE_URL porisrom_admission_runtime:ADMISSION_DATABASE_URL porisrom_dispatcher_runtime:VERIFIER_DISPATCH_DATABASE_URL porisrom_finalizer_runtime:FINALIZER_DATABASE_URL'
# The six values the operator supplies (staging OAuth client and staging Cloudinary account). They cannot be generated.
readonly OPERATOR_KEYS='AUTH_GOOGLE_ID AUTH_GOOGLE_SECRET GOOGLE_CLIENT_ID CLOUDINARY_CLOUD_NAME CLOUDINARY_API_KEY CLOUDINARY_API_SECRET'
# Settings that are legitimately identical in both environments (flags, not credentials).
readonly SHARED_OK='AUTH_TRUST_HOST SOCKET_ADAPTER REALTIME_EXPECTED_INSTANCES KYC_LOCAL_FALLBACK_ENABLED TRUSTED_PROXY BACKUP_SCHEDULER_ENABLED POSTGRES_PORT'
# The in-project admission address. Compose defines no shared or external network, so the service name `admission` resolves
# only on each project's own default network (porisrom-staging_default vs porisrom-production_default); the verifier also
# pins the staging-only server name and CA. It is therefore the same, non-secret string in both environments. Exempted from
# the value comparison ONLY for this key and ONLY with exactly this value (enforced in check_env).
readonly ADMISSION_INTERNAL_ENDPOINT='https://admission:7443/v1/capture-verifications'
# The seven file settings and their ONLY accepted (canonical, root-only) files below $L_PKI/runtime. The deployment
# entrypoint delivers container-readable copies itself (porisrom-deploy-entrypoint prepare_secret_delivery), so
# staging.env never names a copy and the originals are never loosened.
readonly FILE_KEYS='ADMISSION_TLS_KEY_FILE:admission.key ADMISSION_TLS_CERT_FILE:admission.crt ADMISSION_TLS_CLIENT_CA_FILE:admission-client-ca.crt VERIFIER_TLS_KEY_FILE:verifier-client.key VERIFIER_TLS_CERT_FILE:verifier-client.crt VERIFIER_TLS_CA_FILE:verifier-server-ca.crt VERIFIER_SIGNING_KEY_FILE:verifier-signing.key'

# shellcheck source=/dev/null
source "$LIB"          # functions only (env_value, check_isolation, compose_for, setup_context); main runs only when executed
umask 077
((EUID == 0)) || PATH=$ORIG_PATH

mkd() { # <mode> <dir>...: create (if needed) and set the mode; ownership only as root
  local m=$1 d; shift
  for d in "$@"; do mkdir -p -- "$d"; chmod "$m" "$d"; if ((EUID == 0)); then chown root:root "$d"; fi; done
}
mode_ok() { # <path> <octal>: exact owner and mode (mode is not representable on every test platform)
  [[ $(stat -c %U "$1") == "$EXPECT_OWNER" ]] || return 1
  [[ -n ${PORISROM_STAGING_TEST_SKIP_MODES:-} && $EUID -ne 0 ]] || [[ $(stat -c %a "$1") == "$2" ]]
}
is_placeholder() { [[ -z $1 || $1 == *'<SUPPLY'* || $1 == *replace-with* || $1 == *CHANGEME* ]]; }
cur() { env_value "$S_ENV" "$1"; }                       # current value, may be empty
cur_prod() { [[ -f $S_PROD_ENV ]] && env_value "$S_PROD_ENV" "$1" || true; }
rand_hex() { "$OPENSSL" rand -hex "$1"; }
name_re='^[A-Z][A-Z0-9_]*$'

# ------------------------------------------------------------------ PKI (staging only; two private CAs, never mounted)

pki_ca() { # <dir> <common name>
  local d=$1 cn=$2
  mkd 700 "$d"
  [[ -e $d/ca.key || -e $d/ca.crt ]] && { [[ -f $d/ca.key && -f $d/ca.crt ]] || die "incomplete CA in $d: review and remove it by hand"; return 0; }
  local tmp; tmp=$(mktemp -d "$d/.gen.XXXXXX")
  if ! "$OPENSSL" req -x509 -newkey rsa:3072 -noenc -keyout "$tmp/k" -out "$tmp/c" -days 1825 -sha256 -subj "/CN=$cn" \
    -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' -addext 'keyUsage=critical,keyCertSign,cRLSign' 2>"$tmp/err"; then
    local why; why=$(tail -n 3 "$tmp/err" | tr '\n' ' '); rm -rf -- "$tmp"; die "openssl failed generating $cn: $why"
  fi
  chmod 0600 "$tmp/k"; chmod 0644 "$tmp/c"; mv -- "$tmp/k" "$d/ca.key"; mv -- "$tmp/c" "$d/ca.crt"; rm -rf -- "$tmp"; log "generated  $cn"
}

pki_leaf() { # <ca dir> <runtime dir> <name> <CN> <extension lines...>: key + certificate signed by the CA, skipped when present
  local ca=$1 rt=$2 name=$3 cn=$4; shift 4
  if [[ -e $rt/$name.key || -e $rt/$name.crt ]]; then
    [[ -f $rt/$name.key && -f $rt/$name.crt ]] || die "incomplete $name key/certificate in $rt: review and remove it by hand"; return 0
  fi
  local tmp; tmp=$(mktemp -d "$rt/.gen.XXXXXX")   # generated aside and moved into place, so a failure never leaves a half pair
  printf '%s\n' "$@" >"$tmp/ext"
  if ! "$OPENSSL" req -newkey rsa:3072 -noenc -keyout "$tmp/k" -out "$tmp/r" -subj "/CN=$cn" 2>"$tmp/err" \
    || ! "$OPENSSL" x509 -req -in "$tmp/r" -CA "$ca/ca.crt" -CAkey "$ca/ca.key" -CAcreateserial -CAserial "$ca/ca.srl" -out "$tmp/c" -days 825 -sha256 -extfile "$tmp/ext" 2>>"$tmp/err"; then
    local why; why=$(tail -n 3 "$tmp/err" | tr '\n' ' '); rm -rf -- "$tmp"; die "openssl failed generating $name: $why"
  fi
  chmod 0600 "$tmp/k"; chmod 0644 "$tmp/c"; mv -- "$tmp/k" "$rt/$name.key"; mv -- "$tmp/c" "$rt/$name.crt"; rm -rf -- "$tmp"
  log "generated  $name (certificate signed by the staging CA)"
}

generate_pki() {
  local rt=$S_PKI/runtime
  mkd 700 "$S_PKI" "$rt"
  pki_ca "$S_PKI/server-ca" 'Porisrom staging admission server CA'
  pki_ca "$S_PKI/client-ca" 'Porisrom staging verifier client CA'
  pki_leaf "$S_PKI/server-ca" "$rt" admission "$ADMISSION_NAME" "subjectAltName=DNS:$ADMISSION_NAME" 'basicConstraints=critical,CA:FALSE' \
    'keyUsage=critical,digitalSignature,keyEncipherment' 'extendedKeyUsage=serverAuth'
  pki_leaf "$S_PKI/client-ca" "$rt" verifier-client porisrom-staging-verifier 'basicConstraints=critical,CA:FALSE' \
    'keyUsage=critical,digitalSignature' 'extendedKeyUsage=clientAuth'
  # trust anchors handed to the services: admission trusts the CLIENT CA, the verifier trusts the SERVER CA
  [[ -f $rt/admission-client-ca.crt ]] || { install -m 0644 "$S_PKI/client-ca/ca.crt" "$rt/admission-client-ca.crt"; log 'generated  admission-client-ca.crt'; }
  [[ -f $rt/verifier-server-ca.crt ]] || { install -m 0644 "$S_PKI/server-ca/ca.crt" "$rt/verifier-server-ca.crt"; log 'generated  verifier-server-ca.crt'; }
  if [[ ! -e $rt/verifier-signing.key ]]; then
    "$OPENSSL" genpkey -algorithm ed25519 -out "$rt/verifier-signing.key" 2>/dev/null; chmod 0600 "$rt/verifier-signing.key"; log 'generated  verifier-signing.key (Ed25519)'
  fi
  [[ -f $rt/verifier-signing.pub.pem ]] || { "$OPENSSL" pkey -in "$rt/verifier-signing.key" -pubout -out "$rt/verifier-signing.pub.pem"; chmod 0644 "$rt/verifier-signing.pub.pem"; }
}

# Fingerprints exactly as PRODUCTION-DEPLOYMENT.md step 5 defines them.
signing_fingerprint() { "$OPENSSL" pkey -pubin -in "$S_PKI/runtime/verifier-signing.pub.pem" -pubout -outform DER | "$OPENSSL" dgst -sha256 -r | awk '{print $1}'; }
workload_fingerprint() { "$OPENSSL" x509 -in "$S_PKI/runtime/verifier-client.crt" -outform DER | "$OPENSSL" dgst -sha256 -r | awk '{print $1}'; }

# ------------------------------------------------------------------ configure

declare -A NEWV=()
NEW_ORDER=(); REPLACE=(); KEPT=()

effective() { if [[ -n ${NEWV[$1]+x} ]]; then printf '%s' "${NEWV[$1]}"; else cur "$1"; fi; }

want() { # <KEY> <command that prints the value...>: add only when absent/placeholder; the command is not run otherwise
  local key=$1; shift
  [[ $key =~ $name_re ]] || die "internal: bad key $key"
  local existing; existing=$(cur "$key")
  if ! is_placeholder "$existing"; then KEPT+=("$key"); return 0; fi
  if grep -q "^$key=" "$S_ENV"; then REPLACE+=("$key"); fi
  NEWV[$key]=$("$@"); NEW_ORDER+=("$key")
}
fixed() { printf '%s' "$1"; }
suffixed() { printf '%s-%s' "$1" "$(rand_hex 3)"; }

plan_values() {
  local pg_user pg_db pg_pw role key url
  want POSTGRES_USER fixed porisrom_staging_owner
  want POSTGRES_DB fixed porisrom_staging
  want POSTGRES_PASSWORD rand_hex 32
  pg_user=$(effective POSTGRES_USER); pg_db=$(effective POSTGRES_DB); pg_pw=$(effective POSTGRES_PASSWORD)
  want MIGRATION_DATABASE_URL fixed "postgresql://$pg_user:$pg_pw@postgres:5432/$pg_db"
  for url in $ROLES; do
    role=${url%%:*}; key=${url##*:}
    want "$key" fixed "postgresql://$role:$(rand_hex 32)@postgres:5432/$pg_db"
  done
  want JWT_ACCESS_SECRET rand_hex 48
  want JWT_REFRESH_SECRET rand_hex 48
  want AUTH_SECRET rand_hex 48
  want AUTH_TRUST_HOST fixed true
  want AUTH_URL fixed "$ORIGINS_APP"
  want FRONTEND_ORIGIN fixed "$ORIGINS_APP,$ORIGINS_ADMIN"
  want BACKEND_URL fixed "$ORIGIN_API"
  want BACKEND_PUBLIC_URL fixed "$ORIGIN_API"
  want NEXT_PUBLIC_BACKEND_URL fixed "$ORIGIN_API"
  want SOCKET_ADAPTER fixed postgres
  want SOCKET_CHANNEL_PREFIX suffixed porisrom-staging
  want REALTIME_EXPECTED_INSTANCES fixed 1
  want KYC_LOCAL_FALLBACK_ENABLED fixed false
  want TRUSTED_PROXY fixed disabled
  # Staging has no backup coordinator route: an unroutable documentation address (TEST-NET-1) is the only allowed peer.
  want BACKUP_COORDINATOR_TRUSTED_PROXY_IPS fixed 192.0.2.1
  want BACKUP_COORDINATOR_MTLS_PROXY_TOKEN rand_hex 32
  want BACKUP_SCHEDULER_ENABLED fixed false
  want PORISROM_BACKUP_CANDIDATE_ROOT fixed "$L_CAND"
  want ADMISSION_ENDPOINT fixed "$ADMISSION_INTERNAL_ENDPOINT"
  want ADMISSION_TLS_SERVER_NAME fixed "$ADMISSION_NAME"
  want ADMISSION_TLS_KEY_FILE fixed "$L_PKI/runtime/admission.key"
  want ADMISSION_TLS_CERT_FILE fixed "$L_PKI/runtime/admission.crt"
  want ADMISSION_TLS_CLIENT_CA_FILE fixed "$L_PKI/runtime/admission-client-ca.crt"
  want VERIFIER_TLS_KEY_FILE fixed "$L_PKI/runtime/verifier-client.key"
  want VERIFIER_TLS_CERT_FILE fixed "$L_PKI/runtime/verifier-client.crt"
  want VERIFIER_TLS_CA_FILE fixed "$L_PKI/runtime/verifier-server-ca.crt"
  want VERIFIER_SIGNING_KEY_FILE fixed "$L_PKI/runtime/verifier-signing.key"
  want VERIFIER_WORKER_ID suffixed staging-verifier
  want FINALIZER_WORKER_ID suffixed staging-finalizer
  want VERIFIER_PRINCIPAL_ID suffixed staging-verifier-principal
  want VERIFIER_CERTIFICATE_FINGERPRINT signing_fingerprint
  # GOOGLE_CLIENT_ID is the same staging client ID as AUTH_GOOGLE_ID when only one of the two was supplied.
  if is_placeholder "$(cur GOOGLE_CLIENT_ID)" && ! is_placeholder "$(cur AUTH_GOOGLE_ID)"; then want GOOGLE_CLIENT_ID cur AUTH_GOOGLE_ID; fi
}

write_env() {
  local stamp new bak key
  ((${#NEW_ORDER[@]})) || { log 'staging.env is already complete: nothing to add'; return 0; }
  stamp=$(date -u +%Y%m%dT%H%M%SZ); new=$(mktemp "$S_ETC/.staging.env.XXXXXX"); bak=$S_ENV.bak-$stamp
  cp -- "$S_ENV" "$bak"; chmod 600 "$bak"
  if ((${#REPLACE[@]})); then
    awk -v keys="$(IFS='|'; echo "${REPLACE[*]}")" 'BEGIN{n=split(keys,a,"|"); for(i=1;i<=n;i++) k[a[i]]=1} {i=index($0,"="); key=(i?substr($0,1,i-1):$0); if(!(key in k)) print}' "$S_ENV" >"$new"
  else cat -- "$S_ENV" >"$new"; fi
  [[ ! -s $new || $(tail -c1 "$new" | wc -l) -eq 1 ]] || printf '\n' >>"$new"
  printf '# --- added by configure-staging-env.sh %s (staging only; values are never logged) ---\n' "$stamp" >>"$new"
  for key in "${NEW_ORDER[@]}"; do printf '%s=%s\n' "$key" "${NEWV[$key]}" >>"$new"; done
  chmod 0600 "$new"; [[ ${#OWN[@]} -eq 0 ]] || chown root:root "$new"
  mv -f -- "$new" "$S_ENV"
  log "previous file kept as $bak (remove it once you have verified staging.env; it duplicates the original secrets)"
}

# ------------------------------------------------------------------ check (read-only)

PROBLEMS=()
bad() { PROBLEMS+=("$1"); }

check_pki() {
  local rt=$S_PKI/runtime f pub1 pub2 fp
  for f in "$S_PKI" "$S_PKI/server-ca" "$S_PKI/client-ca" "$rt"; do [[ -d $f ]] && mode_ok "$f" 700 || bad "$f must be a directory owned by $EXPECT_OWNER with mode 700"; done
  for f in server-ca/ca.key client-ca/ca.key runtime/admission.key runtime/verifier-client.key runtime/verifier-signing.key; do
    [[ -f $S_PKI/$f ]] && mode_ok "$S_PKI/$f" 600 || bad "$f must exist, owned by $EXPECT_OWNER, mode 600"
  done
  for f in server-ca/ca.crt client-ca/ca.crt runtime/admission.crt runtime/verifier-client.crt runtime/admission-client-ca.crt runtime/verifier-server-ca.crt runtime/verifier-signing.pub.pem; do
    [[ -f $S_PKI/$f ]] || bad "$f is missing"
  done
  ((${#PROBLEMS[@]})) && return 0
  for f in server-ca/ca.crt client-ca/ca.crt runtime/admission.crt runtime/verifier-client.crt; do
    "$OPENSSL" x509 -in "$S_PKI/$f" -noout -checkend 2592000 >/dev/null || bad "$f expires within 30 days or is unreadable"
  done
  "$OPENSSL" verify -CAfile "$S_PKI/server-ca/ca.crt" "$rt/admission.crt" >/dev/null 2>&1 || bad 'admission.crt does not verify against the staging server CA'
  "$OPENSSL" verify -CAfile "$S_PKI/client-ca/ca.crt" -purpose sslclient "$rt/verifier-client.crt" >/dev/null 2>&1 || bad 'verifier-client.crt does not verify against the staging client CA'
  "$OPENSSL" verify -CAfile "$S_PKI/client-ca/ca.crt" "$rt/admission.crt" >/dev/null 2>&1 && bad 'admission.crt must not chain to the client CA'
  cmp -s "$S_PKI/client-ca/ca.crt" "$rt/admission-client-ca.crt" || bad 'admission-client-ca.crt is not the staging client CA'
  cmp -s "$S_PKI/server-ca/ca.crt" "$rt/verifier-server-ca.crt" || bad 'verifier-server-ca.crt is not the staging server CA'
  for f in admission verifier-client; do
    pub1=$("$OPENSSL" pkey -in "$rt/$f.key" -pubout | "$OPENSSL" dgst -sha256 -r | awk '{print $1}')
    pub2=$("$OPENSSL" x509 -in "$rt/$f.crt" -pubkey -noout | "$OPENSSL" dgst -sha256 -r | awk '{print $1}')
    [[ $pub1 == "$pub2" ]] || bad "$f.key does not match $f.crt"
  done
  "$OPENSSL" x509 -in "$rt/admission.crt" -noout -ext subjectAltName 2>/dev/null | grep -q "DNS:$ADMISSION_NAME" || bad "admission.crt has no SAN DNS:$ADMISSION_NAME"
  "$OPENSSL" x509 -in "$rt/admission.crt" -noout -ext extendedKeyUsage 2>/dev/null | grep -q 'TLS Web Server Authentication' || bad 'admission.crt is not a server certificate'
  "$OPENSSL" x509 -in "$rt/verifier-client.crt" -noout -ext extendedKeyUsage 2>/dev/null | grep -q 'TLS Web Client Authentication' || bad 'verifier-client.crt is not a client certificate'
  [[ $("$OPENSSL" pkey -in "$rt/verifier-signing.key" -pubout 2>/dev/null | cmp - "$rt/verifier-signing.pub.pem" >/dev/null 2>&1; echo $?) == 0 ]] || bad 'verifier-signing.pub.pem does not match verifier-signing.key'
  fp=$(signing_fingerprint); [[ $(cur VERIFIER_CERTIFICATE_FINGERPRINT) == "$fp" ]] || bad 'VERIFIER_CERTIFICATE_FINGERPRINT is not the fingerprint of the current verifier signing key'
}

check_env() {
  local key v p
  [[ -f $S_ENV && ! -L $S_ENV ]] && mode_ok "$S_ENV" 600 || bad "$S_ENV must be a regular file owned by $EXPECT_OWNER, mode 600"
  [[ -f $S_PROD_ENV ]] || bad "$S_PROD_ENV is missing (isolation cannot be proven)"
  ((${#PROBLEMS[@]})) && return 0
  local required="POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB MIGRATION_DATABASE_URL DATABASE_URL ADMISSION_DATABASE_URL VERIFIER_DISPATCH_DATABASE_URL FINALIZER_DATABASE_URL JWT_ACCESS_SECRET JWT_REFRESH_SECRET AUTH_SECRET AUTH_URL FRONTEND_ORIGIN BACKEND_URL BACKEND_PUBLIC_URL NEXT_PUBLIC_BACKEND_URL SOCKET_CHANNEL_PREFIX BACKUP_COORDINATOR_TRUSTED_PROXY_IPS BACKUP_COORDINATOR_MTLS_PROXY_TOKEN PORISROM_BACKUP_CANDIDATE_ROOT ADMISSION_ENDPOINT ADMISSION_TLS_SERVER_NAME ADMISSION_TLS_KEY_FILE ADMISSION_TLS_CERT_FILE ADMISSION_TLS_CLIENT_CA_FILE VERIFIER_TLS_KEY_FILE VERIFIER_TLS_CERT_FILE VERIFIER_TLS_CA_FILE VERIFIER_SIGNING_KEY_FILE VERIFIER_WORKER_ID FINALIZER_WORKER_ID VERIFIER_PRINCIPAL_ID VERIFIER_CERTIFICATE_FINGERPRINT $OPERATOR_KEYS"
  for key in $required; do is_placeholder "$(cur "$key")" && bad "$key is missing, empty or still a template placeholder"; done
  for key in AUTH_URL BACKEND_URL BACKEND_PUBLIC_URL NEXT_PUBLIC_BACKEND_URL; do
    case $key in AUTH_URL) p=$ORIGINS_APP;; *) p=$ORIGIN_API;; esac
    [[ $(cur "$key") == "$p" ]] || bad "$key is not the staging origin $p"
  done
  [[ $(cur FRONTEND_ORIGIN) == "$ORIGINS_APP,$ORIGINS_ADMIN" ]] || bad "FRONTEND_ORIGIN is not $ORIGINS_APP,$ORIGINS_ADMIN"
  [[ $(cur ADMISSION_ENDPOINT) == "$ADMISSION_INTERNAL_ENDPOINT" ]] || bad "ADMISSION_ENDPOINT is not the in-project service address $ADMISSION_INTERNAL_ENDPOINT"
  [[ $(cur ADMISSION_TLS_SERVER_NAME) == "$ADMISSION_NAME" ]] || bad "ADMISSION_TLS_SERVER_NAME is not the staging-only name $ADMISSION_NAME"
  [[ $(cur PORISROM_BACKUP_CANDIDATE_ROOT) == "$L_CAND" ]] || bad "PORISROM_BACKUP_CANDIDATE_ROOT is not $L_CAND"
  [[ $(cur TRUSTED_PROXY) == disabled || -z $(cur TRUSTED_PROXY) ]] || bad 'TRUSTED_PROXY must stay disabled until the staging topology is verified'
  local fk
  for fk in $FILE_KEYS; do
    [[ $(cur "${fk%%:*}") == "$L_PKI/runtime/${fk#*:}" ]] || bad "${fk%%:*} must name the canonical $L_PKI/runtime/${fk#*:} (the deployment delivers container-readable copies itself; run normalize-secret-paths)"
  done
  # database URLs: right host and database, right role, distinct passwords, owner URL consistent with POSTGRES_*
  local db user pw url role seen=' '
  db=$(cur POSTGRES_DB); user=$(cur POSTGRES_USER); pw=$(cur POSTGRES_PASSWORD)
  [[ $(cur MIGRATION_DATABASE_URL) == "postgresql://$user:$pw@postgres:5432/$db" ]] || bad 'MIGRATION_DATABASE_URL does not match POSTGRES_USER / POSTGRES_PASSWORD / POSTGRES_DB'
  seen+="$pw "
  for url in $ROLES; do
    role=${url%%:*}; key=${url##*:}; v=$(cur "$key")
    if [[ $v =~ ^postgresql://([A-Za-z0-9_]+):([A-Za-z0-9]+)@postgres:5432/([A-Za-z0-9_]+)$ ]]; then
      [[ ${BASH_REMATCH[1]} == "$role" && ${BASH_REMATCH[3]} == "$db" ]] || bad "$key must use role $role on database $db"
      [[ $seen != *" ${BASH_REMATCH[2]} "* ]] || bad "$key reuses another database password"
      seen+="${BASH_REMATCH[2]} "
    else bad "$key is not postgresql://<role>:<password>@postgres:5432/<database>"; fi
  done
  # distinct secrets inside staging
  local sec=' '
  for key in JWT_ACCESS_SECRET JWT_REFRESH_SECRET AUTH_SECRET BACKUP_COORDINATOR_MTLS_PROXY_TOKEN; do
    v=$(cur "$key"); [[ $sec != *" $v "* ]] || bad "$key equals another staging secret"; sec+="$v "
  done
  # isolation from production: the entrypoint's own check (names only), then a value-level comparison under ANY key
  if [[ -f $S_PROD_ENV ]]; then
    local out; out=$(check_isolation "$S_PROD_ENV" "$S_ENV" 2>&1) || while IFS= read -r p; do bad "isolation: $p"; done <<<"$out"
    declare -A prodhash=()
    while IFS= read -r key; do
      v=$(cur_prod "$key"); [[ ${#v} -ge 12 ]] && prodhash[$(printf '%s' "$v" | sha256sum | cut -d' ' -f1)]=$key
    done < <(grep -oE '^[A-Z][A-Z0-9_]*=' "$S_PROD_ENV" | tr -d '=' | sort -u)
    while IFS= read -r key; do
      [[ " $SHARED_OK " == *" $key "* ]] && continue
      v=$(cur "$key"); [[ ${#v} -ge 12 ]] || continue
      [[ $key == ADMISSION_ENDPOINT && $v == "$ADMISSION_INTERNAL_ENDPOINT" ]] && continue
      [[ -z ${prodhash[$(printf '%s' "$v" | sha256sum | cut -d' ' -f1)]+x} ]] || bad "staging $key holds a value that production.env also uses (production secret reuse)"
    done < <(grep -oE '^[A-Z][A-Z0-9_]*=' "$S_ENV" | tr -d '=' | sort -u)
  fi
  [[ -d $S_CAND ]] && [[ $(stat -c %U "$S_CAND") == "$EXPECT_OWNER" ]] || bad "$L_CAND must exist and be owned by root"
  if ((EUID == 0)); then [[ $(stat -c '%u:%g %a' "$S_CAND") == '0:1000 750' ]] || bad "$L_CAND must be root:1000 mode 750 (the verifier group)"; fi
}

check_compose() { # <release dir>: the authoritative completeness test (every :? variable of the real Compose files)
  local rel=$1
  [[ -d $rel && -f $rel/compose.production.yml && -f $rel/release.images.env ]] || { bad "--release-dir $rel is not an extracted release"; return 0; }
  setup_context staging; compose_for "$rel"
  "${COMPOSE[@]}" config --quiet >/dev/null 2>"${TMPERR:?}" || bad "docker compose config rejects the staging configuration: $(sed -n 's/.*required variable \([A-Z_]*\).*/\1/p' "$TMPERR" | sort -u | tr '\n' ' ')"
}

cmd_check() {
  local rel=''
  while (($#)); do case $1 in --release-dir) rel=${2:-}; shift 2;; *) die "unknown option $1" 64;; esac; done
  TMPERR=$(mktemp); trap 'rm -f -- "$TMPERR"' EXIT
  check_env; check_pki
  [[ -z $rel ]] || check_compose "$rel"
  if ((${#PROBLEMS[@]})); then printf 'FAIL %s\n' "${PROBLEMS[@]}" >&2; die "${#PROBLEMS[@]} problem(s); check itself changes nothing (configure keeps what it already wrote; rerunning reuses it)" 1; fi
  log "CHECK OK: staging.env is complete, isolated from production, and the staging PKI is consistent${rel:+; Compose accepts it for $rel}"
}

# ------------------------------------------------------------------ db-apply (staging project only)

sql_literal() { [[ $1 =~ ^[A-Za-z0-9_.:/@-]*$ ]] || die 'a value is not SQL-literal safe'; printf "'%s'" "$1"; }

build_db_sql() {
  local url role key v pem principal cfp wfp
  principal=$(cur VERIFIER_PRINCIPAL_ID); cfp=$(cur VERIFIER_CERTIFICATE_FINGERPRINT); wfp=$(workload_fingerprint)
  [[ $cfp =~ ^[0-9a-f]{64}$ && $wfp =~ ^[0-9a-f]{64}$ && $principal =~ ^[A-Za-z0-9-]+$ ]] || die 'verifier identity values are malformed'
  pem=$(<"$S_PKI/runtime/verifier-signing.pub.pem")
  printf 'BEGIN;\n'
  for url in $ROLES; do
    role=${url%%:*}; key=${url##*:}; v=$(cur "$key"); v=${v#postgresql://"$role":}; v=${v%%@*}
    [[ $v =~ ^[A-Za-z0-9]{32,}$ ]] || die "$key does not hold a usable password"
    printf 'ALTER ROLE %s PASSWORD %s;\n' "$role" "$(sql_literal "$v")"
  done
  printf 'INSERT INTO "BackupVerifierPrincipal" (id,name) VALUES (%s,%s) ON CONFLICT DO NOTHING;\n' "$(sql_literal "$principal")" "'Porisrom staging verifier'"
  printf 'INSERT INTO "BackupVerifierCertificate" (id,"principalId",fingerprint,purpose,"signingPublicKeyPem") VALUES (%s,%s,%s,%s,$pem$%s$pem$) ON CONFLICT DO NOTHING;\n' \
    "$(sql_literal "$principal-signing")" "$(sql_literal "$principal")" "$(sql_literal "$cfp")" "'artifact_verifier'" "$pem"
  printf 'INSERT INTO "BackupVerifierWorkloadIdentity" (fingerprint,"principalId",purpose) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING;\n' \
    "$(sql_literal "$wfp")" "$(sql_literal "$principal")" "'artifact_verifier'"
  printf 'COMMIT;\n'
}

cmd_db_apply() {
  local rel='' principal cfp wfp psql='psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
  while (($#)); do case $1 in --release-dir) rel=${2:-}; shift 2;; *) die "unknown option $1" 64;; esac; done
  ((EUID == 0)) || die 'db-apply talks to Docker and must run as root on the VPS' 77
  [[ -n $rel && -d $rel && $rel == /opt/porisrom/releases/staging/* ]] || die '--release-dir must be an extracted /opt/porisrom/releases/staging/<release>'
  cmd_check
  setup_context staging; compose_for "$rel"
  [[ $PROJECT == porisrom-staging && ${COMPOSE[*]} == *"--project-name porisrom-staging "* && ${COMPOSE[*]} == *"$S_ENV"* ]] || die 'refusing: not the staging project'
  [[ $(docker volume inspect --format '{{index .Labels "com.docker.compose.project"}}' "$PG_VOLUME") == porisrom-staging ]] || die "volume $PG_VOLUME is not owned by project porisrom-staging"
  [[ -n $("${COMPOSE[@]}" ps -q postgres) ]] || die 'the staging postgres container is not running (start it as in RUNBOOK.md step 4 first)'
  [[ $("${COMPOSE[@]}" exec -T postgres sh -lc "$psql -Atc \"SELECT current_database()\"") == "$(cur POSTGRES_DB)" ]] || die 'the connected database is not the staging database'
  [[ $("${COMPOSE[@]}" exec -T postgres sh -lc "$psql -Atc \"SELECT count(*) FROM _prisma_migrations\"") -ge 1 ]] || die 'migrations are not applied yet (RUNBOOK.md step 4)'
  [[ $("${COMPOSE[@]}" exec -T postgres sh -lc "$psql -Atc \"SELECT count(*) FROM pg_roles WHERE rolcanlogin AND rolname IN ('porisrom_backend_runtime','porisrom_admission_runtime','porisrom_dispatcher_runtime','porisrom_finalizer_runtime')\"") == 4 ]] \
    || die 'the four runtime roles are not LOGIN-enabled yet: run deploy/backup-admission-role-provision.sql first (RUNBOOK.md step 4)'
  build_db_sql | "${COMPOSE[@]}" exec -T postgres sh -lc "$psql"
  principal=$(cur VERIFIER_PRINCIPAL_ID); cfp=$(cur VERIFIER_CERTIFICATE_FINGERPRINT); wfp=$(workload_fingerprint)
  [[ $("${COMPOSE[@]}" exec -T postgres sh -lc "$psql -Atc \"SELECT (SELECT count(*) FROM \\\"BackupVerifierCertificate\\\" WHERE \\\"principalId\\\"='$principal' AND fingerprint='$cfp' AND status='active' AND \\\"signingPublicKeyPem\\\" IS NOT NULL) || '|' || (SELECT count(*) FROM \\\"BackupVerifierWorkloadIdentity\\\" WHERE \\\"principalId\\\"='$principal' AND fingerprint='$wfp' AND active)\"") == '1|1' ]] \
    || die 'the staging verifier registration does not match the generated PKI (an earlier, different registration exists): review it, nothing was overwritten'
  log 'db-apply OK: four runtime role passwords set from staging.env; staging verifier principal, signing key and workload identity registered'
}

# ------------------------------------------------------------------ configure

remaining_prerequisites() {
  cat <<'EOF'

Remaining prerequisites that cannot be automated:
  1. Google Cloud console, STAGING OAuth client: authorized redirect URI https://staging.porisrom.com/api/auth/callback/google
     and authorized origin https://staging.porisrom.com (and nothing from production).
  2. Live Caddy: the staging site blocks in deploy/caddy/Caddyfile.proposed are a proposal; adding them to the running
     Caddyfile is a separate, approved change (this script never touches Caddy).
  3. RUNBOOK.md "First staging deployment" steps 1, 3, 4 (bundle, verified release, PostgreSQL + schema + role provisioner +
     seed), then `db-apply` below, then step 5 (adopt-record) and the workflow staging deploy.
  4. The staging Cloudinary account must contain what the application expects (folders/presets); verify with the first upload.
EOF
}

cmd_configure() {
  local dry=0 key
  while (($#)); do case $1 in --dry-run) dry=1; shift;; *) die "unknown option $1" 64;; esac; done
  [[ -f $S_ENV && ! -L $S_ENV ]] || die "$S_ENV must already exist (it holds your six OAuth and Cloudinary settings); this script never creates it"
  mode_ok "$S_ENV" 600 || die "$S_ENV must be owned by $EXPECT_OWNER with mode 600"
  [[ -f $S_PROD_ENV ]] || die "$S_PROD_ENV not found: isolation could not be proven"
  [[ $S_ENV != "$S_PROD_ENV" ]] || die 'internal: staging.env resolves to production.env'
  mkdir -p -- "$(dirname "$S_LOCK")"; exec 9>"$S_LOCK"
  if command -v flock >/dev/null; then flock -n 9 || die 'the server deployment lock is held: a deployment or staging operation is running' 75; fi
  [[ ! -e $S_STATE/IN_PROGRESS ]] || die "a staging operation did not finish ($S_STATE/IN_PROGRESS); review it first" 75
  if ((dry)); then log 'DRY RUN: nothing will be written'; else
    mkd 750 "$(dirname "$S_CAND")" "$S_CAND"; if ((EUID == 0)); then chown root:1000 "$S_CAND"; fi
    generate_pki
  fi
  if ((dry)) && [[ ! -f $S_PKI/runtime/verifier-signing.pub.pem ]]; then signing_fingerprint() { printf '%s' '(computed after the PKI is generated)'; }; fi
  plan_values
  for key in "${KEPT[@]}"; do printf 'kept       %s\n' "$key"; done
  for key in "${NEW_ORDER[@]}"; do printf 'add        %s\n' "$key"; done
  ((${#REPLACE[@]} == 0)) || printf 'replaces   empty/placeholder: %s\n' "${REPLACE[*]}"
  if ((dry)); then log 'DRY RUN complete'; return 0; fi
  write_env
  local missing=()
  for key in $OPERATOR_KEYS; do is_placeholder "$(cur "$key")" && missing+=("$key"); done
  if ((${#missing[@]})); then printf 'MISSING (operator-supplied, never generated): %s\n' "${missing[*]}"; fi
  cmd_check || { remaining_prerequisites; return 1; }
  remaining_prerequisites
}

# ------------------------------------------------------------------ normalize-secret-paths

# Points the seven file settings back at their canonical files when an earlier manual workaround redirected them to
# copies. A value is rewritten ONLY when the file it names is byte-identical to the canonical file (so no key, certificate
# or trust anchor can change through this command); anything else stops for review. Idempotent; keeps a backup.
cmd_normalize_secret_paths() {
  local fk key file want v target stale=()
  (($# == 0)) || die 'normalize-secret-paths takes no options' 64
  [[ -f $S_ENV && ! -L $S_ENV ]] && mode_ok "$S_ENV" 600 || die "$S_ENV must be a regular file owned by $EXPECT_OWNER with mode 600"
  mkdir -p -- "$(dirname "$S_LOCK")"; exec 9>"$S_LOCK"
  if command -v flock >/dev/null; then flock -n 9 || die 'the server deployment lock is held: a deployment or staging operation is running' 75; fi
  [[ ! -e $S_STATE/IN_PROGRESS ]] || die "a staging operation did not finish ($S_STATE/IN_PROGRESS); review it first" 75
  for fk in $FILE_KEYS; do
    key=${fk%%:*}; file=${fk#*:}; want="$L_PKI/runtime/$file"; v=$(cur "$key")
    [[ $v == "$want" ]] && { printf 'kept       %s\n' "$key"; continue; }
    [[ -f $S_PKI/runtime/$file && ! -L $S_PKI/runtime/$file ]] || die "$key: the canonical $want does not exist; nothing changed"
    [[ $v == /* && $v != *..* ]] || die "$key does not hold an absolute path; review staging.env by hand; nothing changed"
    target=$T$v
    [[ -f $target && ! -L $target ]] && cmp -s -- "$target" "$S_PKI/runtime/$file" \
      || die "$key names $v, which is not byte-identical to the canonical $want; review by hand (a rotation must replace the canonical file); nothing changed"
    REPLACE+=("$key"); NEWV[$key]=$want; NEW_ORDER+=("$key"); stale+=("$v")
    printf 'normalize  %s -> canonical %s (identical content)\n' "$key" "$want"
  done
  write_env
  cmd_check
  ((${#stale[@]} == 0)) || printf 'no longer referenced (remove after a successful deployment; they are key copies): %s\n' "${stale[*]}"
}

main() {
  (($# >= 1)) || die 'usage: configure-staging-env.sh configure [--dry-run] | check [--release-dir DIR] | db-apply --release-dir DIR | normalize-secret-paths' 64
  local c=$1; shift
  case $c in configure) cmd_configure "$@";; check) cmd_check "$@";; db-apply) cmd_db_apply "$@";; normalize-secret-paths) cmd_normalize_secret_paths "$@";; *) die "unknown command '$c'" 64;; esac
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then main "$@"; fi
