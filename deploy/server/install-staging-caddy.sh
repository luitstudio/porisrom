#!/usr/bin/env bash
# Adds the three Porisrom STAGING sites to the live host Caddy as ONE new file in /etc/caddy/conf.d/, picked up by the
# existing `import /etc/caddy/conf.d/*.caddy` line. Run as root.
#
#   install-staging-caddy.sh install <porisrom-staging-sites.caddy> <operator-ip[,operator-ip...]>
#   install-staging-caddy.sh status
#   install-staging-caddy.sh rollback
#
# The main Caddyfile, backup-coordinator.caddy, public-domains.caddy and staging.caddy are never written.
# install proves, before anything goes live, that: the main Caddyfile imports conf.d/*.caddy and conf.d holds the three
# existing files; the current config validates; no staging hostname is already served; a candidate (current config plus
# the new file, built outside conf.d) validates; and the candidate serves exactly the current hostnames plus the three
# staging ones. Reload is graceful (systemctl reload caddy); a failed validation or reload removes the new file again.
# rollback removes only the newly installed file, then validates and reloads.
set -Eeuo pipefail
set +o xtrace +o verbose
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
umask 022

readonly CADDY_DIR=/etc/caddy
readonly MAIN=$CADDY_DIR/Caddyfile
readonly CONF_D=$CADDY_DIR/conf.d
readonly GLOB_IMPORT="import $CONF_D/*.caddy"
readonly SITE=$CONF_D/porisrom-staging-sites.caddy
readonly STAGING_HOSTS='staging.porisrom.com api-staging.porisrom.com admin-staging.porisrom.com'
readonly EXISTING_FILES='backup-coordinator.caddy public-domains.caddy staging.caddy'

log() { printf '%s\n' "$*"; }
die() { printf 'STOP: %s\n' "$*" >&2; exit "${2:-1}"; }

CADDY=''
preflight() {
  ((EUID == 0)) || die 'run as root' 77
  CADDY=$(command -v caddy) || die 'caddy binary not found on the host (this installer supports the host Caddy service only)'
  systemctl is-active --quiet caddy || die 'the caddy systemd service is not active'
  [[ -f $MAIN && ! -L $MAIN ]] || die "$MAIN is not a regular file"
  grep -Eq "^[[:space:]]*import[[:space:]]+/etc/caddy/conf\\.d/\\*\\.caddy[[:space:]]*$" "$MAIN" || die "$MAIN has no '$GLOB_IMPORT' line: not the expected live layout"
  local f
  for f in $EXISTING_FILES; do [[ -f $CONF_D/$f ]] || die "$CONF_D/$f is missing: not the expected live layout"; done
}

validate() { "$CADDY" validate --adapter caddyfile --config "$1" >/dev/null 2>"$TMP/validate.err" || { sed -n '1,20p' "$TMP/validate.err" >&2; return 1; }; }
hosts_of() { "$CADDY" adapt --adapter caddyfile --config "$1" 2>/dev/null | grep -oE '"[A-Za-z0-9*.-]+\.[A-Za-z]{2,}"' | tr -d '"' | tr 'A-Z' 'a-z' | sort -u; }
reload() { systemctl reload caddy; }

valid_ips() { # comma-separated operator addresses; single hosts or narrow ranges only
  local list=$1 ip out=()
  [[ -n $list ]] || return 1
  IFS=',' read -r -a parts <<<"$list"
  for ip in "${parts[@]}"; do
    if [[ $ip =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}(/(2[4-9]|3[0-2]))?$ ]]; then
      local o; IFS=./ read -r -a o <<<"$ip"; ((o[0] <= 255 && o[1] <= 255 && o[2] <= 255 && o[3] <= 255)) || return 1
      [[ ${ip%%/*} != 0.0.0.0 && ${ip%%.*} != 127 ]] || return 1
    elif [[ $ip =~ ^[0-9A-Fa-f:]{2,39}(/(4[8-9]|[5-9][0-9]|1[0-2][0-9]))?$ && $ip == *:*:* ]]; then
      [[ ${ip%%/*} != :: && ${ip%%/*} != ::1 ]] || return 1
    else return 1; fi
    out+=("$ip")
  done
  RENDERED_IPS="${out[*]}"
}

cmd_install() {
  local template=${1:-} ips=${2:-} h cand_site cand_main staged
  [[ -f $template ]] || die 'usage: install <porisrom-staging-sites.caddy> <operator-ip[,operator-ip...]>' 64
  valid_ips "$ips" || die 'operator addresses must be public IPv4 (optionally /24-/32) or IPv6 (optionally /48-/128), comma-separated' 64
  preflight
  [[ ! -e $SITE ]] || die "$SITE already exists: run '$0 status', then '$0 rollback' before reinstalling"
  grep -q '__OPERATOR_IPS__' "$template" || die 'template has no __OPERATOR_IPS__ marker: wrong file'

  validate "$MAIN" || die 'the CURRENT live configuration does not validate; fix that first, nothing was changed'
  hosts_of "$MAIN" >"$TMP/before"
  [[ -s $TMP/before ]] || die 'could not read the current hostnames'
  for h in $STAGING_HOSTS; do
    ! grep -qxF "$h" "$TMP/before" || die "$h is already served by the live configuration (check conf.d/staging.caddy); nothing was changed"
  done

  sed "s|__OPERATOR_IPS__|$RENDERED_IPS|" "$template" >"$TMP/site"
  ! grep -q '__OPERATOR_IPS__' "$TMP/site" || die 'internal: placeholder left in rendered site file'

  # Candidate = live main Caddyfile + an import of the rendered file, both OUTSIDE conf.d (the glob never sees them) and in
  # /etc/caddy so relative paths resolve exactly as for the live file. Removed on exit whatever happens.
  cand_site=$CADDY_DIR/.porisrom-staging-sites.candidate
  cand_main=$CADDY_DIR/.Caddyfile.porisrom-candidate
  CLEAN+=("$cand_site" "$cand_main")
  install -m 0644 "$TMP/site" "$cand_site"
  { cat -- "$MAIN"; printf '\nimport %s\n' "$cand_site"; } >"$cand_main"
  validate "$cand_main" || die 'the candidate configuration does not validate; nothing was changed'
  hosts_of "$cand_main" >"$TMP/after"
  { cat "$TMP/before"; printf '%s\n' $STAGING_HOSTS; } | sort -u >"$TMP/expected"
  if ! cmp -s "$TMP/expected" "$TMP/after"; then
    diff "$TMP/expected" "$TMP/after" >&2 || true
    die 'the candidate would change the set of served hostnames beyond the three staging names; nothing was changed'
  fi

  # Go live: stage under a name the *.caddy glob does not match, then rename atomically into place.
  staged=$CONF_D/.porisrom-staging-sites.caddy.new
  CLEAN+=("$staged")
  install -m 0644 -o root -g root "$TMP/site" "$staged"
  mv -f -- "$staged" "$SITE"
  if ! validate "$MAIN" || ! reload; then
    rm -f -- "$SITE"; reload || true
    die "validation or reload failed; $SITE was removed and the previous configuration reloaded"
  fi
  log "installed: $SITE (imported by the existing '$GLOB_IMPORT'); no other file was changed"
  cmd_status
}

cmd_status() {
  local h code
  log "site file: $([[ -f $SITE ]] && sha256sum "$SITE" | cut -d' ' -f1 || echo absent)"
  log "caddy service: $(systemctl is-active caddy || true)"
  # Through the edge, from this host (loopback is allowed). 502 is expected while the on-demand staging stack is stopped;
  # 000 can mean the certificate is still being issued: retry after a minute.
  for h in $STAGING_HOSTS app.porisrom.com api.porisrom.com admin.porisrom.com; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 --resolve "$h:443:127.0.0.1" "https://$h/" || true)
    log "  https://$h/ -> ${code:-000}"
  done
}

cmd_rollback() {
  preflight
  [[ -f $SITE ]] || { log "$SITE is not installed: nothing to roll back"; return 0; }
  mv -f -- "$SITE" "$TMP/removed.caddy"
  if ! validate "$MAIN"; then
    mv -f -- "$TMP/removed.caddy" "$SITE"
    die 'configuration without the staging file does not validate (unexpected); the file was put back, inspect by hand'
  fi
  reload
  log "rolled back: $SITE removed, caddy reloaded; no other file was changed"
}

main() {
  TMP=$(mktemp -d); CLEAN=()
  trap 'rm -f -- "${CLEAN[@]}"; rm -rf -- "$TMP"' EXIT
  local c=${1:-}; shift || true
  case $c in install) cmd_install "$@";; status) cmd_status;; rollback) cmd_rollback;; *) die 'usage: install <site file> <ips> | status | rollback' 64;; esac
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then main "$@"; fi
