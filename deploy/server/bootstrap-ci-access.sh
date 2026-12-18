#!/usr/bin/env bash
# One-time operator bootstrap of the restricted CI access to the deployment entrypoint. Run on the VPS, as root, after
# reading it: it is NOT applied by this repository and NOT reachable over the CI SSH keys (sudoers never lists it).
#
#   sudo bootstrap-ci-access.sh install-entrypoint <entrypoint-file> <smoke-file> <sha256 of entrypoint> <sha256 of smoke>
#   sudo bootstrap-ci-access.sh create-users
#   sudo bootstrap-ci-access.sh install-key <staging|production> <public-key-file> <SHA256:fingerprint>
#   sudo bootstrap-ci-access.sh install-sudoers <staging|production>
#   sudo bootstrap-ci-access.sh status                       read-only report
#   sudo bootstrap-ci-access.sh rollback                     remove CI keys, sudoers rules and users (fail closed)
#   sudo bootstrap-ci-access.sh rollback-code                remove the installed entrypoint and smoke script (fail closed)
#
# Every command stops at the first failed check (set -e; there is no "continue anyway"). It never touches the existing
# administrative account, its authorized_keys, /etc/sudoers, sshd_config, Docker, /etc/porisrom, /opt/porisrom contents,
# production containers, volumes, databases or backups, and never adds an account to the docker group.
set -Eeuo pipefail
set +o xtrace +o verbose
umask 022
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C LANG=C
unset BASH_ENV ENV CDPATH IFS

readonly ENTRYPOINT=/usr/local/sbin/porisrom-deploy-entrypoint
readonly SMOKE_DIR=/usr/local/lib/porisrom
readonly SMOKE=$SMOKE_DIR/porisrom-smoke.sh
readonly STATE_ROOT=/var/lib/porisrom/deployments
readonly RELEASE_ROOT=/opt/porisrom/releases
readonly LOCK_FILE=/var/lock/porisrom-deploy.lock
readonly CI_ROOT=/var/lib/porisrom-ci
readonly SUDOERS_DIR=/etc/sudoers.d
readonly ADMIN_AUTHORIZED_KEYS=/home/deploy/.ssh/authorized_keys
readonly ENVIRONMENTS='staging production'
readonly SSH_ED25519_RE='^ssh-ed25519 (AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43}) ([A-Za-z0-9._@:+-]{1,64})$'

log() { printf '[bootstrap-ci] %s\n' "$*"; }
die() { printf '[bootstrap-ci] STOP: %s\n' "$*" >&2; exit "${2:-1}"; }

valid_env() { [[ $1 == staging || $1 == production ]]; }
ci_user() { printf 'porisrom-ci-%s' "$1"; }
file_sha256() { sha256sum -- "$1" | cut -d' ' -f1; }

# ------------------------------------------------------------------ pure checks (unit-tested)

# validate_pubkey_file <file> <SHA256:fingerprint> [admin authorized_keys]: one plain ED25519 public key and nothing else
# (no options such as command= or from=, no second line, no private key material), whose fingerprint is the one the
# operator recorded when generating it, and which is not the existing administrative key. Sets PUBKEY_LINE and PUBKEY_BLOB.
validate_pubkey_file() {
  local file=$1 want_fp=$2 admin=${3:-} lines=() fp
  PUBKEY_LINE=''; PUBKEY_BLOB=''; PUBKEY_PROBLEM=''
  [[ -f $file && ! -L $file ]] || { PUBKEY_PROBLEM="public key file $file is not a regular file"; return 1; }
  (($(stat -c %s "$file") <= 512)) || { PUBKEY_PROBLEM='public key file is too large'; return 1; }
  [[ $want_fp =~ ^SHA256:[A-Za-z0-9+/]{43}$ ]] || { PUBKEY_PROBLEM='expected fingerprint must look like SHA256:<43 base64 characters>'; return 1; }
  mapfile -t lines <"$file"
  ((${#lines[@]} == 1)) || { PUBKEY_PROBLEM='public key file must contain exactly one line'; return 1; }
  [[ ${lines[0]} =~ $SSH_ED25519_RE ]] || { PUBKEY_PROBLEM='not a plain "ssh-ed25519 <key> <comment>" line (options, other key types and extra fields are refused)'; return 1; }
  PUBKEY_LINE=${lines[0]}; PUBKEY_BLOB=${BASH_REMATCH[1]}
  fp=$(ssh-keygen -l -f "$file" -E sha256 2>/dev/null | awk '{print $2 " " $NF}') || { PUBKEY_PROBLEM='ssh-keygen cannot parse the key'; return 1; }
  [[ $fp == "$want_fp (ED25519)" ]] || { PUBKEY_PROBLEM="fingerprint mismatch: the file does not hold the key whose fingerprint you recorded (got ${fp% *})"; return 1; }
  if [[ -n $admin && -f $admin ]] && grep -qF -- "$PUBKEY_BLOB" "$admin"; then PUBKEY_PROBLEM='this is the administrative key; CI needs its own separate key'; return 1; fi
  return 0
}

# worker_processes: pids of running entrypoint processes (front half or detached worker), excluding this script.
worker_processes() { pgrep -f '(^|/)porisrom-deploy-entrypoint( |$)' 2>/dev/null | grep -vx "$$" || true; }

# busy_reasons <state root> <lock file>: one line per reason the deployment machinery may be in use; empty means idle.
busy_reasons() {
  local root=$1 lock=$2 d u pids
  for d in "$root"/*; do
    [[ -d $d ]] || continue
    if [[ -e $d/IN_PROGRESS ]]; then echo "$d/IN_PROGRESS exists (an operation did not finish; review it first)"; fi
  done
  pids=$(worker_processes)
  if [[ -n $pids ]]; then echo "deployment entrypoint process(es) running: $(echo "$pids" | tr '\n' ' ')"; fi
  if [[ -e $lock ]] && ! (flock -n 9) 9<"$lock"; then echo "the server deployment lock $lock is held"; fi
  for u in "${@:3}"; do
    if getent passwd "$u" >/dev/null 2>&1 && pgrep -u "$u" >/dev/null 2>&1; then echo "user $u has live processes (an SSH session may be mid-request)"; fi
  done
}

require_idle() { # <context>
  local reasons
  reasons=$(busy_reasons "$STATE_ROOT" "$LOCK_FILE" "$(ci_user staging)" "$(ci_user production)")
  [[ -z $reasons ]] || { printf '%s\n' "$reasons" >&2; die "$1 refused while the deployment machinery is active. Nothing was changed." 75; }
}

# state_evidence <state root>: names recorded state that an installed entrypoint is still responsible for.
state_evidence() {
  local root=$1 d f
  for d in "$root"/*; do
    [[ -d $d ]] || continue
    for f in initialized identity history.jsonl current BLOCKED; do [[ -e $d/$f || -L $d/$f ]] && echo "$d/$f"; done
  done
  return 0
}

require_root() { [[ $EUID -eq 0 ]] || die 'must run as root' 77; }

secure_regular() { # <file> : root-owned regular file, not writable by group or others
  [[ -f $1 && ! -L $1 ]] || die "$1 is not a regular file"
  [[ $(stat -c %u "$1") -eq 0 ]] || die "$1 is not owned by root"
  (( (8#$(stat -c %a "$1") & 8#022) == 0 )) || die "$1 is writable by group or others"
}

# ------------------------------------------------------------------ commands

cmd_install_entrypoint() {
  (($# == 4)) || die 'usage: install-entrypoint <entrypoint-file> <smoke-file> <sha256> <sha256>' 64
  local entry=$1 smoke=$2 want_e=$3 want_s=$4 tmp
  [[ $want_e =~ ^[0-9a-f]{64}$ && $want_s =~ ^[0-9a-f]{64}$ ]] || die 'expected hashes must be 64 lowercase hex characters' 64
  secure_regular "$entry"; secure_regular "$smoke"
  [[ $(file_sha256 "$entry") == "$want_e" ]] || die "$entry does not match the expected SHA-256"
  [[ $(file_sha256 "$smoke") == "$want_s" ]] || die "$smoke does not match the expected SHA-256"
  if [[ -e $ENTRYPOINT || -e $SMOKE ]]; then
    require_idle 'replacing the installed entrypoint'
    log "replacing existing files (old entrypoint $( [[ -f $ENTRYPOINT ]] && file_sha256 "$ENTRYPOINT" || echo none ))"
  fi
  install -d -o root -g root -m 0755 "$SMOKE_DIR"
  tmp=$(mktemp "$(dirname "$ENTRYPOINT")/.entrypoint.XXXXXX"); install -o root -g root -m 0755 "$entry" "$tmp"; mv -f -- "$tmp" "$ENTRYPOINT"
  tmp=$(mktemp "$SMOKE_DIR/.smoke.XXXXXX"); install -o root -g root -m 0755 "$smoke" "$tmp"; mv -f -- "$tmp" "$SMOKE"
  install -d -o root -g root -m 0750 "$STATE_ROOT/production" "$STATE_ROOT/staging" "$RELEASE_ROOT/production" "$RELEASE_ROOT/staging"
  [[ $(stat -c '%U:%G %a' "$ENTRYPOINT") == 'root:root 755' && $(stat -c '%U:%G %a' "$SMOKE") == 'root:root 755' ]] || die 'installed files have unexpected ownership or mode'
  [[ $(stat -c '%U:%G %a' "$(dirname "$ENTRYPOINT")") == 'root:root 755' ]] || die "$(dirname "$ENTRYPOINT") must be root:root 755"
  [[ $(file_sha256 "$ENTRYPOINT") == "$want_e" && $(file_sha256 "$SMOKE") == "$want_s" ]] || die 'installed files do not match the expected SHA-256'
  log "installed $ENTRYPOINT and $SMOKE (root:root 0755, hashes verified)"
}

cmd_create_users() {
  (($# == 0)) || die 'usage: create-users' 64
  local e u groups
  install -d -o root -g root -m 0755 "$CI_ROOT"
  for e in $ENVIRONMENTS; do
    u=$(ci_user "$e")
    if getent passwd "$u" >/dev/null; then
      [[ $(getent passwd "$u" | cut -d: -f6,7) == "$CI_ROOT/$e:/bin/bash" ]] || die "user $u exists with an unexpected home or shell; review it"
      log "user $u already exists with the expected home and shell"
    else
      useradd --system --no-create-home --home-dir "$CI_ROOT/$e" --shell /bin/bash --comment "Porisrom CI $e (forced command only)" "$u"
      usermod -p '*' "$u"
    fi
    groups=$(id -nG "$u")
    [[ $groups == "$u" ]] || die "user $u must belong to no group but its own (found: $groups); never docker or sudo"
    install -d -o root -g root -m 0755 "$CI_ROOT/$e" "$CI_ROOT/$e/.ssh"
  done
  log 'users ready: no password, no supplementary groups, root-owned home and .ssh'
}

cmd_install_key() {
  (($# == 3)) || die 'usage: install-key <staging|production> <public-key-file> <SHA256:fingerprint>' 64
  local e=$1 pub=$2 fp=$3 dir other target tmp
  valid_env "$e" || die 'environment must be staging or production' 64
  [[ $(stat -c %u "$pub" 2>/dev/null || echo x) == 0 ]] || die "$pub must be a root-owned copy (stage it under a root-only directory)"
  dir=$CI_ROOT/$e/.ssh; target=$dir/authorized_keys
  getent passwd "$(ci_user "$e")" >/dev/null && [[ -d $dir ]] || die 'run create-users first'
  [[ -x /usr/bin/env && -x /usr/bin/sudo && -x $ENTRYPOINT ]] || die '/usr/bin/env, /usr/bin/sudo and the installed entrypoint must exist'
  validate_pubkey_file "$pub" "$fp" "$ADMIN_AUTHORIZED_KEYS" || die "$PUBKEY_PROBLEM"
  for other in $ENVIRONMENTS; do
    [[ $other != "$e" && -f $CI_ROOT/$other/.ssh/authorized_keys ]] && grep -qF -- "$PUBKEY_BLOB" "$CI_ROOT/$other/.ssh/authorized_keys" && die "this key is already installed for $other; staging and production need different keys"
  done
  tmp=$(mktemp "$dir/.authorized_keys.XXXXXX")
  # restrict: no pty, no port/agent/X11 forwarding, no ~/.ssh/rc. env -i: nothing the SSH client sent reaches sudo.
  printf 'restrict,command="/usr/bin/env -i /usr/bin/sudo -n %s %s" %s\n' "$ENTRYPOINT" "$e" "$PUBKEY_LINE" >"$tmp"
  chown root:root "$tmp"; chmod 0644 "$tmp"
  [[ $(ssh-keygen -l -f "$tmp" -E sha256 | awk '{print $2}') == "$fp" ]] || { rm -f -- "$tmp"; die 'installed line does not carry the expected key'; }
  [[ $(wc -l <"$tmp") -eq 1 ]] || { rm -f -- "$tmp"; die 'authorized_keys must contain exactly one line'; }
  mv -f -- "$tmp" "$target"
  log "installed $target for $(ci_user "$e") (fingerprint $fp, forced environment: $e)"
}

cmd_install_sudoers() {
  (($# == 1)) || die 'usage: install-sudoers <staging|production>' 64
  local e=$1 u work dest
  valid_env "$e" || die 'environment must be staging or production' 64
  u=$(ci_user "$e"); dest=$SUDOERS_DIR/porisrom-ci-$e
  getent passwd "$u" >/dev/null || die "user $u does not exist; run create-users first"
  [[ -x $ENTRYPOINT ]] || die "$ENTRYPOINT is not installed"
  work=$(mktemp -d)
  printf '%s ALL=(root) NOPASSWD: %s %s\n' "$u" "$ENTRYPOINT" "$e" >"$work/rule"
  visudo -c -f "$work/rule" >/dev/null || { rm -rf -- "$work"; die 'the sudoers rule failed validation; nothing installed'; }
  install -o root -g root -m 0440 "$work/rule" "$dest"; rm -rf -- "$work"
  if ! visudo -c >/dev/null; then rm -f -- "$dest"; die 'the complete sudoers configuration is invalid with the new rule; rule removed again'; fi
  log "installed $dest: $(cat "$dest")"
}

cmd_status() {
  local e u f
  printf 'entrypoint: %s\nsmoke: %s\n' "$( [[ -f $ENTRYPOINT ]] && stat -c '%U:%G %a' "$ENTRYPOINT" && file_sha256 "$ENTRYPOINT" || echo missing)" "$( [[ -f $SMOKE ]] && stat -c '%U:%G %a' "$SMOKE" && file_sha256 "$SMOKE" || echo missing)"
  for e in $ENVIRONMENTS; do
    u=$(ci_user "$e")
    printf '%s: user=%s groups=[%s] authorized_keys=%s sudoers=%s\n' "$e" "$(getent passwd "$u" >/dev/null && echo yes || echo no)" "$(id -nG "$u" 2>/dev/null || true)" \
      "$( f=$CI_ROOT/$e/.ssh/authorized_keys; [[ -f $f ]] && stat -c '%U:%G %a' "$f" || echo none)" "$( f=$SUDOERS_DIR/porisrom-ci-$e; [[ -f $f ]] && stat -c '%U:%G %a' "$f" || echo none)"
  done
  busy_reasons "$STATE_ROOT" "$LOCK_FILE" "$(ci_user staging)" "$(ci_user production)" | sed 's/^/busy: /' || true
}

cmd_rollback() {
  (($# == 0)) || die 'usage: rollback' 64
  local e u
  require_idle 'rollback'
  # Revoke access first (stops new requests), then re-check: a request that slipped in leaves users in place for review.
  for e in $ENVIRONMENTS; do rm -f -- "$CI_ROOT/$e/.ssh/authorized_keys"; done
  require_idle 'removing users after access was revoked (keys are already removed; users and sudoers kept)'
  for e in $ENVIRONMENTS; do
    u=$(ci_user "$e")
    rm -f -- "$SUDOERS_DIR/porisrom-ci-$e"
    if getent passwd "$u" >/dev/null; then userdel "$u"; fi
  done
  visudo -c >/dev/null || die 'sudoers does not validate after removal; inspect /etc/sudoers.d immediately'
  [[ $CI_ROOT == /var/lib/porisrom-ci ]] && rm -rf -- "$CI_ROOT"
  log 'CI keys, sudoers rules and users removed. The administrative account, environment files, release trees, backups and all deployment state were not touched.'
}

cmd_rollback_code() {
  (($# == 0)) || die 'usage: rollback-code' 64
  local evidence
  require_idle 'removing the entrypoint'
  evidence=$(state_evidence "$STATE_ROOT")
  [[ -z $evidence ]] || { printf '%s\n' "$evidence" >&2; die 'recorded deployment state exists; the entrypoint stays installed. Review it by hand.' 78; }
  rm -f -- "$ENTRYPOINT" "$SMOKE"
  log 'removed the installed entrypoint and smoke script (no deployment state existed)'
}

main() {
  (($# >= 1)) || die 'usage: bootstrap-ci-access.sh <command> ...' 64
  local c=$1; shift
  require_root
  case $c in
    install-entrypoint) cmd_install_entrypoint "$@";;
    create-users) cmd_create_users "$@";;
    install-key) cmd_install_key "$@";;
    install-sudoers) cmd_install_sudoers "$@";;
    status) cmd_status;;
    rollback) cmd_rollback "$@";;
    rollback-code) cmd_rollback_code "$@";;
    *) die "unknown command '$c'" 64;;
  esac
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then main "$@"; fi
