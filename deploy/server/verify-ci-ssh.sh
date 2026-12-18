#!/usr/bin/env bash
# Workstation-side SSH acceptance test for the restricted CI keys (Git Bash, Linux or macOS). It sends only the read-only
# `identify` request and deliberately malformed lines; it can never start a deployment, and it never prints a private key.
#
#   verify-ci-ssh.sh test      run every positive and negative check; writes <key dir>/.auth-tests-passed ONLY if all pass
#   verify-ci-ssh.sh cleanup   delete the two private keys, but only after `test` passed for these exact key files and both
#                              GitHub environment secrets exist (names only are read). Public keys are kept.
#
# Required environment (nothing is read from a file, nothing is guessed):
#   PORISROM_VPS_HOST       exactly the value of DEPLOY_SSH_HOST (the name pinned in known_hosts)
#   PORISROM_VPS_PORT       default 22
#   PORISROM_KNOWN_HOSTS    file holding the pinned host key line(s), i.e. the DEPLOY_SSH_KNOWN_HOSTS value
#   PORISROM_KEY_DIR        directory holding staging_ed25519 and production_ed25519
#   PORISROM_WANT_ENTRY     expected entrypoint SHA-256 (64 hex)      PORISROM_WANT_SMOKE   expected smoke script SHA-256
#   PORISROM_ADMIN_SSH      optional "user@host" for the existing administrative login (checks it still works)
set -Eeuo pipefail
set +o xtrace +o verbose
export LC_ALL=C

host=${PORISROM_VPS_HOST:?set PORISROM_VPS_HOST}
port=${PORISROM_VPS_PORT:-22}
kh=${PORISROM_KNOWN_HOSTS:?set PORISROM_KNOWN_HOSTS}
keydir=${PORISROM_KEY_DIR:?set PORISROM_KEY_DIR}
want_entry=${PORISROM_WANT_ENTRY:?set PORISROM_WANT_ENTRY}
want_smoke=${PORISROM_WANT_SMOKE:?set PORISROM_WANT_SMOKE}
admin=${PORISROM_ADMIN_SSH:-}
repo=luitstudio/porisrom
marker=$keydir/.auth-tests-passed
[[ $host =~ ^[A-Za-z0-9.-]{1,253}$ && $port =~ ^[0-9]{1,5}$ ]] || { echo 'host or port is malformed' >&2; exit 64; }
[[ $want_entry =~ ^[0-9a-f]{64}$ && $want_smoke =~ ^[0-9a-f]{64}$ ]] || { echo 'expected hashes must be 64 lowercase hex characters' >&2; exit 64; }

failures=0; checks=0
pass() { checks=$((checks + 1)); echo "PASS $1"; }
fail() { checks=$((checks + 1)); failures=$((failures + 1)); echo "FAIL $1"; }

# rssh <key> <user> <known_hosts> [extra ssh options...]: the same options as the deploy workflow's ssh wrapper.
# A remote command, when a test wants to try one, is passed in RCMD (it comes after the target, options before it).
rssh() {
  local key=$1 user=$2 known=$3; shift 3
  ssh -i "$key" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$known" \
    -o GlobalKnownHostsFile=/dev/null -o ConnectTimeout=20 -p "$port" "$@" "$user@$host" ${RCMD:+"$RCMD"}
}

run_tests() {
  local e other key user out rc line tmpd bogus
  [[ -f $kh ]] || { echo "known_hosts file $kh not found" >&2; exit 64; }
  tmpd=$(mktemp -d); trap 'rm -rf -- "$tmpd"' RETURN
  rm -f -- "$marker"
  for e in staging production; do
    [[ -f $keydir/${e}_ed25519 ]] || { echo "missing $keydir/${e}_ed25519" >&2; exit 64; }
  done
  for e in staging production; do
    key=$keydir/${e}_ed25519; user=porisrom-ci-$e
    other=production; [[ $e == production ]] && other=staging
    # Positive: identify is read-only; hashes must equal the reviewed files, and the key must select its own environment.
    set +e; out=$(printf 'v1 identify\n' | rssh "$key" "$user" "$kh" 2>&1); rc=$?; set -e
    if ((rc == 0)) && grep -qx "entrypoint_sha256=$want_entry" <<<"$out" && grep -qx "smoke_sha256=$want_smoke" <<<"$out" && grep -q "^environment=$e " <<<"$out"; then pass "$e: identify returns the reviewed hashes and environment=$e"; else fail "$e: identify (rc=$rc)"; fi
    # The caller cannot choose the environment: asking for the other one still yields this key's own.
    set +e; out=$(printf 'v1 identify\n' | RCMD="sudo -n /usr/local/sbin/porisrom-deploy-entrypoint $other" rssh "$key" "$user" "$kh" 2>&1); rc=$?; set -e
    if ((rc == 0)) && grep -q "^environment=$e " <<<"$out" && ! grep -q "^environment=$other " <<<"$out"; then pass "$e: a requested command is ignored, the forced environment stays $e"; else fail "$e: command override (rc=$rc)"; fi
    # Arbitrary command: must produce the entrypoint's refusal, never the command's output.
    set +e; out=$(RCMD=id rssh "$key" "$user" "$kh" </dev/null 2>&1); rc=$?; set -e
    if ((rc == 64)) && grep -q 'malformed request line' <<<"$out" && ! grep -q 'uid=' <<<"$out"; then pass "$e: 'id' is not executed"; else fail "$e: arbitrary command (rc=$rc)"; fi
    # Malformed or out-of-grammar lines are rejected before any lock, file or worker exists.
    for line in 'v1 adopt-record' 'v1 deploy sha=x' 'v1 status; id' 'v1 rollback x' "v1 identify $(printf 'a%.0s' $(seq 1 600))"; do
      set +e; out=$(printf '%s\n' "$line" | rssh "$key" "$user" "$kh" 2>&1); rc=$?; set -e
      if ((rc == 64)) && grep -q 'malformed request line' <<<"$out"; then pass "$e: rejected '${line:0:24}'"; else fail "$e: line '${line:0:24}' (rc=$rc)"; fi
    done
    set +e; out=$(rssh "$key" "$user" "$kh" -tt </dev/null 2>&1); rc=$?; set -e
    if grep -qi 'PTY allocation request failed' <<<"$out" || ((rc == 64)); then pass "$e: no pty"; else fail "$e: pty (rc=$rc)"; fi
    set +e; out=$(rssh "$key" "$user" "$kh" -o ExitOnForwardFailure=yes -R 0:127.0.0.1:22 </dev/null 2>&1); rc=$?; set -e
    if ((rc != 0)) && ! grep -q 'Allocated port' <<<"$out"; then pass "$e: remote port forwarding refused"; else fail "$e: forwarding (rc=$rc)"; fi
    # Wrong key for the account, and password authentication.
    set +e; out=$(printf 'v1 identify\n' | rssh "$keydir/${other}_ed25519" "$user" "$kh" 2>&1); rc=$?; set -e
    if ((rc == 255)) && grep -q 'Permission denied' <<<"$out"; then pass "$e: the $other key is refused for this user"; else fail "$e: cross-key (rc=$rc)"; fi
    set +e; out=$(rssh "$key" "$user" "$kh" -o PreferredAuthentications=password -o PubkeyAuthentication=no </dev/null 2>&1); rc=$?; set -e
    if ((rc == 255)) && grep -q 'Permission denied' <<<"$out"; then pass "$e: password authentication refused"; else fail "$e: password auth (rc=$rc)"; fi
  done
  # Host key pinning: an empty known_hosts and a wrong pinned key must both be refused.
  : >"$tmpd/empty"
  set +e; out=$(printf 'v1 identify\n' | rssh "$keydir/staging_ed25519" porisrom-ci-staging "$tmpd/empty" 2>&1); rc=$?; set -e
  if ((rc == 255)) && grep -q 'Host key verification failed' <<<"$out"; then pass 'unknown host key refused (StrictHostKeyChecking=yes)'; else fail "unknown host key (rc=$rc)"; fi
  ssh-keygen -q -t ed25519 -N '' -f "$tmpd/bogus"
  if [[ $port == 22 ]]; then bogus=$host; else bogus="[$host]:$port"; fi
  printf '%s %s\n' "$bogus" "$(cut -d' ' -f1,2 "$tmpd/bogus.pub")" >"$tmpd/wrong"
  set +e; out=$(printf 'v1 identify\n' | rssh "$keydir/staging_ed25519" porisrom-ci-staging "$tmpd/wrong" 2>&1); rc=$?; set -e
  if ((rc == 255)) && grep -qE 'Host key verification failed|HOST IDENTIFICATION HAS CHANGED' <<<"$out"; then pass 'a different pinned host key is refused'; else fail "wrong pinned host key (rc=$rc)"; fi
  if [[ -n $admin ]]; then
    set +e; out=$(ssh -o BatchMode=yes -o ConnectTimeout=20 -p "$port" "$admin" true 2>&1); rc=$?; set -e
    if ((rc == 0)); then pass 'the existing administrative login still works'; else fail "administrative login (rc=$rc)"; fi
  else
    echo 'NOTE PORISROM_ADMIN_SSH is not set: confirm from a separate terminal that your administrative login still works'
  fi
  echo "TESTS $((checks - failures))/$checks passed"
  if ((failures == 0)); then
    printf 'passed=%s\nstaging=%s\nproduction=%s\n' "$(date -u +%FT%TZ)" "$(ssh-keygen -l -f "$keydir/staging_ed25519.pub" -E sha256 | awk '{print $2}')" "$(ssh-keygen -l -f "$keydir/production_ed25519.pub" -E sha256 | awk '{print $2}')" >"$marker"
    echo "wrote $marker; the private keys may now be uploaded to GitHub and then removed with: cleanup"
  else
    echo 'NOT all checks passed: the private keys must be kept until they do' >&2
    return 1
  fi
}

run_cleanup() {
  local e
  [[ -f $marker ]] || { echo 'refusing to delete the keys: the SSH tests have not passed (run: test)' >&2; exit 1; }
  for e in staging production; do
    [[ $keydir/${e}_ed25519.pub -ot $marker ]] || { echo "the $e key changed after the tests passed; run test again" >&2; exit 1; }
    [[ $(ssh-keygen -l -f "$keydir/${e}_ed25519.pub" -E sha256 | awk '{print $2}') == "$(sed -n "s/^$e=//p" "$marker")" ]] || { echo "the $e key is not the one that was tested" >&2; exit 1; }
  done
  command -v gh >/dev/null || { echo 'gh is required to confirm the GitHub environment secrets exist' >&2; exit 1; }
  for e in staging production; do
    gh secret list --env "$e" --repo "$repo" --json name --jq '.[].name' | grep -qx DEPLOY_SSH_PRIVATE_KEY \
      || { echo "environment $e has no DEPLOY_SSH_PRIVATE_KEY secret yet: not deleting" >&2; exit 1; }
  done
  rm -f -- "$keydir/staging_ed25519" "$keydir/production_ed25519"
  echo 'private keys deleted (public keys and the test record are kept)'
}

case ${1:-} in
  test) run_tests;;
  cleanup) run_cleanup;;
  *) echo 'usage: verify-ci-ssh.sh test|cleanup' >&2; exit 64;;
esac
