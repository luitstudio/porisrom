# Restricted SSH deployment access, GitHub settings and VPS bootstrap

**Nothing in this document has been applied.** It specifies what an operator must configure, with approval, before the first deployment. Status of every control is in the matrix at the top of `RUNBOOK.md`.

## Design

```
GitHub runner --ssh (pinned host key, per-environment key)--> porisrom-ci-<environment>@VPS
   ~porisrom-ci-<environment>/.ssh/authorized_keys (root-owned), one line:
     restrict,command="/usr/bin/env -i /usr/bin/sudo -n /usr/local/sbin/porisrom-deploy-entrypoint <environment>" ssh-ed25519 AAAA… comment
   /etc/sudoers.d/porisrom-ci-<environment>: that exact command line only (no wildcard, no other command)
   entrypoint (root-owned, reviewed, hash-checked by the workflow): reads ONE request line, validates it against a strict
   grammar, fixes HOME/DOCKER_CONFIG/PATH/locale itself, then drives Docker Compose as root
```

- **Two dedicated Linux users**, `porisrom-ci-staging` and `porisrom-ci-production`: no password (`usermod -p '*'`), no supplementary groups (never `docker`, `sudo` or `adm`), a root-owned home under `/var/lib/porisrom-ci/<environment>` and a root-owned `.ssh`. They have `/bin/bash` only because sshd runs a forced command through the user's shell; the `restrict` key cannot start anything else.
- **The existing `deploy` administrative account is not touched**: its key, its `authorized_keys`, its password-protected sudo and `sshd_config` stay exactly as they are. Bootstrap and rollback never edit them.
- **Why not forced-command keys on `deploy`.** `deploy` has a shell, a full sudo and (globally) TTY and forwarding enabled, so a bypass of one key option would land in an administrative account, and one sudoers entry would have to allow both environments. `SECURITY-REVIEW.md` residual risk 2 already requires keeping CI keys away from an interactive shell. Dedicated users give per-environment sudoers (the staging user *cannot* run the production command even if its key were misconfigured), distinct audit names in `auth.log`, and a rollback that is just "delete two users and two files".
- **`env -i`** in the forced command removes everything the SSH client sent (`AcceptEnv LANG LC_*`, `SSH_ORIGINAL_COMMAND`, …) before `sudo`; the entrypoint additionally resets `PATH`, `HOME`, `DOCKER_CONFIG`, `LC_ALL`/`LANG` and unsets `DOCKER_*`, `COMPOSE_*`, `GH_*`, proxy and `BASH_ENV` variables.
- The caller supplies only: a verb, a 40-hex commit, 64-hex hashes, numeric run ids, an optional backup-set id and two booleans. Nothing is used as a path or shell text; the release directory name is generated on the server.
- The bundle (stdin, max 1 MiB, SHA-256 pinned in the request) may contain only seven allowlisted file names, regular files only.
- Mutating requests run in a detached root worker; `IN_PROGRESS` and `BLOCKED` markers stop further requests until an operator acts.
- **Credentials as root sees them.** The entrypoint pulls with the root registry login at `/root/.docker/config.json` (must be `root` mode `600` and hold a `ghcr.io` login, checked before attestation) and gives `gh attestation verify` the optional read-only token from `/etc/porisrom/attestation.gh-token` (`root` mode `600`, one token, only in the child's environment: never in a command line, a log or a trace; gh errors are redacted before logging). Both are checked by `require_registry_credential` / `read_attest_token`; neither is printed.

Before every deployment the workflow runs `identify` and refuses to continue unless the installed entrypoint and smoke script hashes equal the files in the dispatched commit (server drift detection). **Any commit that changes `deploy/server/porisrom-deploy-entrypoint` or `porisrom-smoke.sh` therefore needs the install step below repeated first.**

## Bootstrap procedure (operator, in order)

`WS` = your workstation in **Git Bash** (not PowerShell: `>` re-encodes). `VPS` = an SSH session as the existing administrative `deploy` user. Keep a second administrative session open for the whole procedure and test every step from a fresh terminal. Every block that must not continue after an error is a `bash -euo pipefail` script (or a repository script that sets `set -Eeuo pipefail`): a failed check ends it. Do **not** paste `false`-style checks into an interactive shell, they do not stop anything.

Take the expected hashes from "Reviewed hashes" in `RUNBOOK.md` for the commit you deploy from (a test keeps that table equal to the files).

### 0. Read-only preflight (VPS)

```bash
bash -euo pipefail <<'EOS'
lsb_release -ds; sudo --version | head -1
command -v sudo env gh jq flock curl ss tar ssh-keygen visudo
ls -l /usr/bin/gh
/usr/bin/gh --version | head -1
sudo docker --version; sudo docker compose version                      # Compose >= 2.24 (compose.vps-staging.yml uses !override)
free -m; df -h /var/lib/docker /opt
sudo ls -l /usr/local/sbin /usr/local/lib/porisrom /etc/sudoers.d /etc/porisrom /var/lib/porisrom 2>&1 || true
sudo docker compose ls
sudo docker volume inspect --format '{{.Name}} created={{.CreatedAt}} project={{index .Labels "com.docker.compose.project"}}' porisrom-production_production_postgres_18
sudo docker ps --format '{{.Names}}\t{{.Label "com.docker.compose.project"}}\t{{.Ports}}'
getent passwd porisrom-ci-staging porisrom-ci-production || echo "CI users do not exist yet (expected)"
getent group docker || true
sudo sshd -T | grep -Ei '^(allowusers|allowgroups|denyusers|denygroups|usepam|passwordauthentication|pubkeyauthentication|strictmodes|acceptenv|permituserenvironment|authorizedkeysfile|authorizedkeyscommand|hostkey|port) '
EOS
```

Stop and decide if: the production volume or project name differs from `porisrom-production` / `porisrom-production_production_postgres_18` (the entrypoint refuses to adopt it); `/usr/bin/gh` is missing; `AllowUsers`/`AllowGroups` is set and will not admit `porisrom-ci-*` (changing it is an sshd change that needs separate approval and is not part of this procedure); `deploy` is a member of `docker`.

### 1. Fetch the reviewed files and hash them (WS)

```bash
bash -euo pipefail <<'EOS'
SHA=<the 40-hex commit you deploy from>
REPO=/d/porishrom/porisrom                # your checkout
OUT=$HOME/porisrom-bootstrap; mkdir -p "$OUT"; cd "$OUT"
for f in porisrom-deploy-entrypoint porisrom-smoke.sh bootstrap-ci-access.sh verify-ci-ssh.sh; do git -C "$REPO" show "$SHA:deploy/server/$f" > "$f"; done
sha256sum porisrom-deploy-entrypoint porisrom-smoke.sh bootstrap-ci-access.sh verify-ci-ssh.sh | tee SHA256SUMS
if grep -q $'\r' porisrom-deploy-entrypoint porisrom-smoke.sh bootstrap-ci-access.sh verify-ci-ssh.sh; then echo "CRLF found: stop"; exit 1; fi
EOS
```

Compare the first two hashes with the "Reviewed hashes" in `RUNBOOK.md`. Read `porisrom-deploy-entrypoint` and `bootstrap-ci-access.sh` before installing them: they run as root.

### 2. Stage in a root-only directory, verify as root, install (VPS)

```bash
# from the WS (replace host/port):  scp -P "$PORT" "$HOME"/porisrom-bootstrap/{porisrom-deploy-entrypoint,porisrom-smoke.sh,bootstrap-ci-access.sh} deploy@"$VPS":/home/deploy/
WANT_ENTRY=<entrypoint sha256> WANT_SMOKE=<smoke sha256> WANT_BOOT=<bootstrap-ci-access.sh sha256>
sudo env WANT_ENTRY="$WANT_ENTRY" WANT_SMOKE="$WANT_SMOKE" WANT_BOOT="$WANT_BOOT" SRC=/home/deploy bash -euo pipefail <<'EOS'
install -d -o root -g root -m 0700 /root/porisrom-bootstrap
for f in porisrom-deploy-entrypoint porisrom-smoke.sh bootstrap-ci-access.sh; do install -o root -g root -m 0600 "$SRC/$f" "/root/porisrom-bootstrap/$f"; done
printf '%s  /root/porisrom-bootstrap/porisrom-deploy-entrypoint\n%s  /root/porisrom-bootstrap/porisrom-smoke.sh\n%s  /root/porisrom-bootstrap/bootstrap-ci-access.sh\n' \
  "$WANT_ENTRY" "$WANT_SMOKE" "$WANT_BOOT" | sha256sum --check --strict -
bash /root/porisrom-bootstrap/bootstrap-ci-access.sh install-entrypoint /root/porisrom-bootstrap/porisrom-deploy-entrypoint /root/porisrom-bootstrap/porisrom-smoke.sh "$WANT_ENTRY" "$WANT_SMOKE"
rm -f "$SRC/porisrom-deploy-entrypoint" "$SRC/porisrom-smoke.sh" "$SRC/bootstrap-ci-access.sh"
EOS
```

The staging copy is made root-owned first and verified *after* it is root-owned, so nothing can change between the hash check and the install. `install-entrypoint` refuses unless both files are root-owned and not group/world-writable, matches the expected hashes, replaces an existing install only while no worker, `IN_PROGRESS` marker or lock is active, creates the state/release directories (`root:root 0750`), and re-verifies owner, mode and hash of the installed result. Then, read-only:

```bash
printf 'v1 identify\n' | sudo /usr/local/sbin/porisrom-deploy-entrypoint production        # entrypoint_sha256=… smoke_sha256=… initialized=no
sudo bash /root/porisrom-bootstrap/bootstrap-ci-access.sh status
```

### 3. Create the dedicated users (VPS)

```bash
sudo bash /root/porisrom-bootstrap/bootstrap-ci-access.sh create-users
```

Refuses if a user already exists with another home or shell, and refuses if either user has any group beyond its own.

### 4. Generate two separate keys (WS; never committed, never pasted into a chat)

```bash
bash -euo pipefail <<'EOS'
umask 077; mkdir -p "$HOME/.porisrom-keys"; cd "$HOME/.porisrom-keys"
ssh-keygen -t ed25519 -a 64 -N '' -C "porisrom-ci-staging-$(date +%Y%m%d)"    -f staging_ed25519
ssh-keygen -t ed25519 -a 64 -N '' -C "porisrom-ci-production-$(date +%Y%m%d)" -f production_ed25519
ssh-keygen -l -f staging_ed25519.pub -E sha256; ssh-keygen -l -f production_ed25519.pub -E sha256
EOS
# write both SHA256:… fingerprints down; scp the two .pub files (public halves only) to deploy@VPS:/home/deploy/
```

An empty passphrase is required because the runner uses `BatchMode`. **Do not delete the private keys yet** (step 11).

### 5. Install the restricted keys (VPS)

```bash
sudo env SRC=/home/deploy FP_STAGING='SHA256:<staging fingerprint>' FP_PRODUCTION='SHA256:<production fingerprint>' bash -euo pipefail <<'EOS'
B=/root/porisrom-bootstrap/bootstrap-ci-access.sh
install -o root -g root -m 0600 "$SRC/staging_ed25519.pub"    /root/porisrom-bootstrap/staging_ed25519.pub
install -o root -g root -m 0600 "$SRC/production_ed25519.pub" /root/porisrom-bootstrap/production_ed25519.pub
bash "$B" install-key staging    /root/porisrom-bootstrap/staging_ed25519.pub    "$FP_STAGING"
bash "$B" install-key production /root/porisrom-bootstrap/production_ed25519.pub "$FP_PRODUCTION"
rm -f "$SRC/staging_ed25519.pub" "$SRC/production_ed25519.pub"
EOS
```

`install-key` validates before it writes anything: a regular, root-owned file with exactly one `ssh-ed25519 <key> <comment>` line (options such as `command=`/`from=`, other key types, private key material, extra fields, CRLF and a second key are all refused), whose SHA-256 fingerprint equals the one you recorded in step 4, that is not the administrative key in `/home/deploy/.ssh/authorized_keys`, and not the key already installed for the other environment. It then writes one of these two lines (with your key) to a temporary file

```
restrict,command="/usr/bin/env -i /usr/bin/sudo -n /usr/local/sbin/porisrom-deploy-entrypoint staging" ssh-ed25519 AAAA� porisrom-ci-staging-<date>
restrict,command="/usr/bin/env -i /usr/bin/sudo -n /usr/local/sbin/porisrom-deploy-entrypoint production" ssh-ed25519 AAAA� porisrom-ci-production-<date>
```

in the root-owned `.ssh` in the root-owned `.ssh`, re-checks the fingerprint, and moves it into place (root-owned, `0644`).

### 6. Install and validate the sudoers rules (VPS)

```bash
sudo bash /root/porisrom-bootstrap/bootstrap-ci-access.sh install-sudoers staging
sudo bash /root/porisrom-bootstrap/bootstrap-ci-access.sh install-sudoers production
sudo -l -U porisrom-ci-staging; sudo -l -U porisrom-ci-production
```

Each rule is first validated with `visudo -c -f` in a private directory, installed `root:root 0440`, and the complete configuration is validated again; an invalid result removes the rule again and stops. Resulting files:

```
/etc/sudoers.d/porisrom-ci-staging:     porisrom-ci-staging ALL=(root) NOPASSWD: /usr/local/sbin/porisrom-deploy-entrypoint staging
/etc/sudoers.d/porisrom-ci-production:  porisrom-ci-production ALL=(root) NOPASSWD: /usr/local/sbin/porisrom-deploy-entrypoint production
```

Arguments listed in a sudoers command match exactly, so neither user can add `adopt-record` or `--worker`. Keep an administrative `sudo -i` session open while doing this step.

### 7. sshd acceptance check (VPS, read-only)

```bash
for u in porisrom-ci-staging porisrom-ci-production; do
  sudo sshd -T -C "user=$u,host=$VPS,addr=203.0.113.9" | grep -Ei '^(allowusers|allowgroups|denyusers|denygroups|permittty|allowtcpforwarding|x11forwarding|authorizedkeysfile|authenticationmethods|forcecommand)' || true
done
```

`restrict` already disables PTY and all forwarding per key; no `sshd_config` change is required. If `AllowUsers`/`AllowGroups` blocks the new users, stop (see step 0). An optional `Match User` drop-in would be an sshd change and needs separate approval.

### 8. Pin the host key (VPS, then WS)

```bash
bash -euo pipefail <<'EOS'
HOSTSPEC=<exactly DEPLOY_SSH_HOST, or [host]:port when the port is not 22>
sudo ssh-keygen -l -f /etc/ssh/ssh_host_ed25519_key.pub -E sha256
read -r KT KB _ < /etc/ssh/ssh_host_ed25519_key.pub
[ "$KT" = ssh-ed25519 ]
printf '%s %s %s\n' "$HOSTSPEC" "$KT" "$KB" | tee "$HOME/known_hosts.pinned"
ssh-keygen -l -f "$HOME/known_hosts.pinned" -E sha256        # must show the same fingerprint as the line above
EOS
```

Cross-check that SHA256 fingerprint against two independent sources before trusting it: the Hostinger web console (same `ssh-keygen -l`), and your workstation's existing `known_hosts` from earlier administrative logins (`ssh-keygen -F "$VPS" -l`). Do not use `ssh-keyscan` over the internet. Copy the single line to the WS as `~/.porisrom-keys/known_hosts.pinned`; it is the `DEPLOY_SSH_KNOWN_HOSTS` value (no wildcards: the workflow refuses them).

### 9. Authentication tests that cannot trigger a deployment (WS)

```bash
export PORISROM_VPS_HOST=<DEPLOY_SSH_HOST> PORISROM_VPS_PORT=22
export PORISROM_KNOWN_HOSTS="$HOME/.porisrom-keys/known_hosts.pinned" PORISROM_KEY_DIR="$HOME/.porisrom-keys"
export PORISROM_WANT_ENTRY=<entrypoint sha256> PORISROM_WANT_SMOKE=<smoke sha256> PORISROM_ADMIN_SSH=deploy@<host>
bash "$HOME/porisrom-bootstrap/verify-ci-ssh.sh" test       # copy verify-ci-ssh.sh from deploy/server/ of the same commit
```

It sends only `identify` and malformed lines, never a valid mutating verb. It checks, for both users: `identify` returns the reviewed hashes and `environment=<own>`; a requested command (`…entrypoint <other environment>` or `id`) is ignored; out-of-grammar lines are rejected with exit 64; no PTY; remote port forwarding refused; the other environment's key is refused; password authentication refused. Globally: an unknown and a wrong pinned host key are both refused (`StrictHostKeyChecking=yes`), and the administrative login still works. **Only if every check passes** it writes `.auth-tests-passed` in the key directory.

In addition, on the VPS (read-only, nothing executes):

```bash
sudo -u porisrom-ci-staging sudo -n /usr/bin/id                                                           # must be refused
sudo -u porisrom-ci-staging sudo -n /usr/local/sbin/porisrom-deploy-entrypoint production                  # must be refused
sudo -u porisrom-ci-staging sudo -n /usr/local/sbin/porisrom-deploy-entrypoint staging adopt-record        # must be refused (extra argument)
id -nG porisrom-ci-staging porisrom-ci-production; getent group docker                                     # no docker/sudo/adm
namei -l /var/lib/porisrom-ci/staging/.ssh/authorized_keys                                                 # every component root-owned, none group/world-writable
```

### 10. Root credentials are reachable by the entrypoint (VPS, read-only)

The commands print names and statuses, never values. The entrypoint fixes `HOME=/root` itself, so no `sudo` environment check is needed.

```bash
sudo bash -euo pipefail <<'EOS'
test -f /root/.docker/config.json
stat -c '%U:%G %a %n' /root/.docker/config.json                                         # root:root 600
jq -r '(.auths // {} | keys[]), "credsStore=" + (.credsStore // "none"), ((.credHelpers // {}) | keys[])' /root/.docker/config.json   # ghcr.io listed
stat -c '%U:%G %a %s bytes %n' /etc/porisrom /etc/porisrom/attestation.gh-token          # /etc/porisrom root 700; token root:root 600, size > 0
/usr/bin/gh --version | head -1
/usr/bin/gh attestation verify --help | grep -oE -- '--(repo|signer-workflow|cert-oidc-issuer|predicate-type|source-digest|deny-self-hosted-runners|format)' | sort -u   # all seven
GH_PROMPT_DISABLED=1 GH_TOKEN="$(cat /etc/porisrom/attestation.gh-token)" /usr/bin/gh api rate_limit --jq .rate.limit   # 5000 = authenticated (never echo the token)
curl -sS -o /dev/null -w '%{http_code}\n' https://tuf-repo-cdn.sigstore.dev/root.json  # 200: Sigstore trusted root reachable
EOS
getent group docker                                                                       # no deploy, no porisrom-ci-*
```

The entrypoint itself exports `HOME=/root` and `DOCKER_CONFIG=/root/.docker` and checks the credential before verifying attestations, so a different `sudo` environment cannot redirect either. Once a Publish images run exists for the commit, run one real verification by hand as the final readiness gate (read-only):

```bash
sudo bash -euo pipefail <<'EOS'
export PATH=/usr/sbin:/usr/bin:/sbin:/bin HOME=/root DOCKER_CONFIG=/root/.docker GH_PROMPT_DISABLED=1
GH_TOKEN="$(cat /etc/porisrom/attestation.gh-token)" /usr/bin/gh attestation verify "oci://<one ref from that run's release.images.env>" --repo luitstudio/porisrom \
  --signer-workflow luitstudio/porisrom/.github/workflows/publish-images.yml --cert-oidc-issuer https://token.actions.githubusercontent.com \
  --predicate-type https://slsa.dev/provenance/v1 --source-digest <40-hex commit> --deny-self-hosted-runners --format json >/dev/null
echo ATTESTATION_OK
EOS
```

### 11. GitHub configuration, then delete the private keys (WS)

Set these at **environment** level (the `gate` job has no environment and receives none of them):

| Environment | Type | Name | Value |
|---|---|---|---|
| `staging` | Secret | `DEPLOY_SSH_PRIVATE_KEY` | the contents of `staging_ed25519` |
| `staging` | Variable | `DEPLOY_SSH_HOST` | the VPS host (matches `^[A-Za-z0-9.-]{1,253}$`) |
| `staging` | Variable | `DEPLOY_SSH_PORT` | `22` (numeric) |
| `staging` | Variable | `DEPLOY_SSH_USER` | `porisrom-ci-staging` |
| `staging` | Variable | `DEPLOY_SSH_KNOWN_HOSTS` | the single pinned line from step 8 (a **variable**: the workflow reads `vars.DEPLOY_SSH_KNOWN_HOSTS`) |
| `production` | Secret | `DEPLOY_SSH_PRIVATE_KEY` | the contents of `production_ed25519` |
| `production` | Variables | the same four names | same host, port and known_hosts; `DEPLOY_SSH_USER=porisrom-ci-production` |
| `staging-signoff` | none | | required reviewers only, no secrets |
| `ghcr-publish` | per `docs/ci/GHCR-ACTIVATION.md` | | |

```bash
cd "$HOME/.porisrom-keys"
gh secret set DEPLOY_SSH_PRIVATE_KEY --env staging    --repo luitstudio/porisrom < staging_ed25519
gh secret set DEPLOY_SSH_PRIVATE_KEY --env production --repo luitstudio/porisrom < production_ed25519
bash "$HOME/porisrom-bootstrap/verify-ci-ssh.sh" cleanup
```

`cleanup` refuses to delete anything unless `.auth-tests-passed` exists, is newer than both public keys, records the fingerprints of exactly these key files, and both environments list a `DEPLOY_SSH_PRIVATE_KEY` secret (names only are read). It keeps the public keys and the test record.

Other GitHub settings (UI, not YAML):

| Where | Setting |
|---|---|
| Environments → `staging` | Deployment branches `main`, `feature/porisrom-v4`. One required reviewer who is not the dispatcher. |
| Environments → `staging-signoff` | Required reviewers (a person other than the dispatcher), **Prevent self-review**. |
| Environments → `production` | At least two required reviewers, **Prevent self-review**, administrator bypass off. Deployment branches `main` and `release/*` only (the workflow enforces the same). |
| Repository → Actions | Default `GITHUB_TOKEN` permissions read-only; fork PR workflows require approval. |
| Branch protection (`main`) | Required status check `CI result`. |

No registry credential, VPS password or database secret is stored in GitHub.

## Bootstrap rollback (the administrative SSH access is never touched)

Run from the administrative session. Both commands refuse, **changing nothing**, while any `IN_PROGRESS` marker exists, an entrypoint front half or detached worker process is running, the server deployment lock is held, or a CI user still has processes:

```bash
sudo bash /root/porisrom-bootstrap/bootstrap-ci-access.sh status           # shows "busy:" lines when something is active
sudo bash /root/porisrom-bootstrap/bootstrap-ci-access.sh rollback         # removes both authorized_keys, both sudoers rules, both users, /var/lib/porisrom-ci
sudo bash /root/porisrom-bootstrap/bootstrap-ci-access.sh rollback-code    # removes the installed entrypoint and smoke script, only if no deployment state exists
```

`rollback` revokes the keys first, re-checks that the machine is idle, and only then removes the sudoers rules and users (if a request slipped in, users are kept for review and the keys are already gone). `rollback-code` additionally refuses while any `initialized`, `identity`, `history.jsonl`, `current` or `BLOCKED` entry exists under `/var/lib/porisrom/deployments/`. Neither command touches `deploy`, `/etc/porisrom`, `/opt/porisrom`, `/var/lib/porisrom` state, Docker, backups or production containers. On GitHub delete the two secrets (`gh secret delete DEPLOY_SSH_PRIVATE_KEY --env <environment> --repo luitstudio/porisrom`) and the four variables per environment, and delete the keys in `~/.porisrom-keys`. Finish by confirming that `ssh deploy@<host>` and `sudo -v` still work from a fresh terminal.

If an invalid sudoers file ever lands (the scripts prevent it), fix it from the open administrative `sudo -i` session: `rm /etc/sudoers.d/porisrom-ci-*; visudo -c`.

## VPS checklist (read-only inspection first)

Before applying anything, inspect and record (no changes): `sudo docker ps`, `sudo docker compose ls`, `sudo docker volume ls`, which process owns ports 3000/3001/3100/4000 and what 3100 is, the current Caddyfile and `caddy version`, `sudo ls -l /etc/porisrom/`, `/opt/porisrom/` contents and the current project directory used by the running stack, whether the running production stack was built from a checkout, free disk (`df -h /var/lib/docker /opt`), `age` and `flock` presence, `sudo sshd -T | grep -E 'passwordauthentication|permitrootlogin|allowusers'`, the pending reboot reason, and the state of the backup timers. Environment files: `/etc/porisrom/production.env` (existing) and `/etc/porisrom/staging.env` (new, see the first staging deployment in `RUNBOOK.md`), root-owned, mode 600. Include `/var/lib/porisrom/deployments/` and `/opt/porisrom/releases/production/` in an independent backup.

Required tools on the server: bash 5, coreutils, `flock`, `tar`, `curl`, `ss`, `jq` (checks only), Docker 29 with Compose ≥ 2.24, `gh` at `/usr/bin/gh`. Node.js is **not** required on the server.
